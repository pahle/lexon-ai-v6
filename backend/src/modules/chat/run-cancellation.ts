import { randomUUID } from 'node:crypto';
import {
  AiRunRepository,
  AiStepRepository,
  RunActorFactsRepository,
  type RunRecord,
  type StepClaim,
  type TenantSession,
  type TerminalStreamReference,
} from '../../infrastructure/db/index.js';
import type { RunAuthorizationService } from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import { AttemptService } from '../usage/index.js';

export interface RunCancellationWithinResult {
  readonly state: 'terminal' | 'cancelling' | 'cancelled';
  readonly shouldSignal: boolean;
  readonly terminalReference?: TerminalStreamReference;
  readonly cancelledRun?: RunRecord;
}

/** Canonical transaction-local cancellation lane. Callers own the tenant
 * transaction and any post-commit signal/stream side effects. Authorization is
 * recomputed from durable run facts here; passing a user id is not authority. */
export async function cancelRunWithin(
  tx: TenantSession,
  dependencies: {
    readonly runs: AiRunRepository;
    readonly steps: AiStepRepository;
    readonly facts: RunActorFactsRepository;
    readonly authorization: RunAuthorizationService;
    readonly usage?: AttemptService;
  },
  input: {
    readonly orgId: string;
    readonly userId: string;
    readonly runId: string;
  },
): Promise<RunCancellationWithinResult> {
  const usage = dependencies.usage ?? new AttemptService();
  const audit = new AuditService();
  await dependencies.steps.lockTenantClaimGuard(tx);
  const run = await dependencies.runs.lockForLifecycle(tx, input.runId);
  if (!run || run.initiatingUserId !== input.userId)
    throw new Error('AI run cancellation refused');
  const facts = await dependencies.facts.read(tx, {
    orgId: input.orgId,
    userId: input.userId,
    runId: input.runId,
  });
  const policy = facts
    ? await dependencies.authorization.authorize(
        tx,
        facts,
        { profileId: run.profileId, capabilities: [] },
        'cancel',
      )
    : null;
  if (!policy?.allowed) throw new Error('AI run cancellation refused');
  if (['completed', 'failed', 'cancelled'].includes(run.status))
    return { state: 'terminal', shouldSignal: false };

  const current = await dependencies.steps.lockCurrent(tx, {
    runId: run.id,
    sequence: run.nextSequence,
  });
  let version = run.runVersion;
  let nextSequence: number | undefined;
  if (run.status !== 'cancelling') {
    if (
      !(await dependencies.runs.transition(tx, {
        runId: input.runId,
        expectedVersion: version,
        from: run.status,
        to: 'cancelling',
      }))
    )
      throw new Error('AI run cancellation refused');
    version++;
  }
  const partial = await dependencies.runs.latestCheckpointText(
    tx,
    run.id,
    run.nextSequence,
  );
  if (current?.state === 'claimed') {
    const expiredClaim: StepClaim = {
      runId: run.id,
      orgId: input.orgId,
      userId: input.userId,
      stepId: current.id,
      sequence: current.sequence,
      expectedVersion: current.expectedVersion,
      fence: current.fence,
      leaseUntil: current.leaseUntil ?? new Date(0),
    };
    const recovered = await dependencies.steps.commitExpiredCancellation(
      tx,
      expiredClaim,
      partial,
    );
    if (!recovered.changed) return { state: 'cancelling', shouldSignal: true };
    for (const attemptId of recovered.unknownAttemptIds)
      await usage.markUnknown(tx, attemptId);
    nextSequence = run.nextSequence + 1;
  }
  if (
    !(await dependencies.runs.transition(tx, {
      runId: input.runId,
      expectedVersion: version,
      from: 'cancelling',
      to: 'cancelled',
      ...(nextSequence === undefined ? {} : { nextSequence }),
      outputAppend: partial,
    }))
  )
    throw new Error('AI run cancellation refused');
  const provider =
    run.resolvedConfig && typeof run.resolvedConfig === 'object'
      ? (run.resolvedConfig as Record<string, unknown>).provider
      : undefined;
  if (typeof provider !== 'string')
    throw new Error('AI run cancellation refused');
  await audit.append(tx, {
    version: 1,
    eventId: randomUUID(),
    type: 'chat.run_finished.v1',
    occurredAt: new Date().toISOString(),
    outcome: 'failure',
    orgId: input.orgId,
    actorUserId: input.userId,
    metadata: {
      runId: input.runId,
      model: run.modelId,
      provider,
      status: 'cancelled',
    },
  });
  const terminalReference = await dependencies.runs.terminalStreamReference(
    tx,
    input.runId,
  );
  const cancelledRun = await dependencies.runs.find(tx, input.runId);
  return {
    state: 'cancelled',
    shouldSignal: true,
    ...(terminalReference ? { terminalReference } : {}),
    ...(cancelledRun ? { cancelledRun } : {}),
  };
}
