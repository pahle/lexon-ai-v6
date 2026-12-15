import { randomUUID } from 'node:crypto';
import { DelegateSubagentToolInputSchema } from '@lexon/contracts';
import {
  AiOperationRepository,
  AiRunRepository,
  requireSession,
  type RunActorFacts,
  type RunRecord,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import type { RunTerminalHook, StartRunInput } from '../chat/index.js';
import type { TenantDatabase } from '../../infrastructure/db/index.js';
import type { RunStreams } from '../../infrastructure/queue/index.js';
import { AuditService } from '../audit/index.js';
import { OrgQuotaExceededError } from '../usage/index.js';
import { resolveSubagentDocumentVersions } from './delegate-subagent-tool.js';
import { persistMessageSubagentActivity } from './subagent-activity-persistence.js';

const audit = new AuditService();
const operations = new AiOperationRepository();
const runs = new AiRunRepository();

export interface SubagentTerminalContinuation {
  enqueueWithin(
    tx: TenantSession,
    runId: string,
  ): Promise<'enqueued' | 'already pending' | 'terminal'>;
}

export interface SubagentTerminalOrchestration {
  startWithin(
    tx: TenantSession,
    actor: RunActor,
    input: StartRunInput,
  ): Promise<{ runId: string }>;
  facts: {
    read(
      tx: TenantSession,
      input: { orgId: string; userId: string; runId: string },
    ): Promise<RunActorFacts | null>;
  };
  authorization: {
    workerActorScope(
      tx: TenantSession,
      facts: RunActorFacts,
    ): {
      run<T>(work: (actor: RunActor) => Promise<T>): Promise<T>;
    };
  };
  cancelWithin(
    tx: TenantSession,
    input: { orgId: string; userId: string; runId: string },
  ): Promise<{
    state: 'terminal' | 'cancelling' | 'cancelled';
    shouldSignal: boolean;
    cancelledRun?: RunRecord;
  }>;
  database?: TenantDatabase;
  streams?: RunStreams;
}

function cappedCodePoints(value: string, maximum: number): string {
  const points = [...value];
  return points.length <= maximum
    ? value
    : `${points.slice(0, maximum).join('')}…`;
}

function delegationOutcome(
  status: string,
  output: string,
  errorCode: string | null,
) {
  if (status === 'completed') return 'completed' as const;
  if (status === 'cancelled') return 'cancelled' as const;
  if (
    output.trim() &&
    (errorCode === 'AI_ITERATION_LIMIT' ||
      errorCode === 'AI_BUDGET_EXCEEDED' ||
      errorCode === 'AI_OUTPUT_LIMIT')
  )
    return 'incomplete' as const;
  return 'failed' as const;
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function terminalActivity(status: string) {
  if (status === 'completed') return 'Completed' as const;
  if (status === 'incomplete') return 'Stopped at its limit' as const;
  if (status === 'cancelled') return 'Stopped' as const;
  return "Couldn't finish" as const;
}

async function publishTerminalSubagentFrame(
  tx: TenantSession,
  orchestration: SubagentTerminalOrchestration,
  input: {
    orgId: string;
    childRunId?: string;
    model?: string;
    parentRunId: string;
    delegationId: string;
    operationId: string;
    title: string;
    effort: 'quick' | 'standard' | 'deep';
    status: 'completed' | 'incomplete' | 'failed' | 'cancelled';
    stepCount: number;
  },
): Promise<void> {
  if (!orchestration.database || !orchestration.streams) return;
  try {
    const { client } = requireSession(tx);
    const lineage = await client.query<{
      initiating_user_id: string;
      status:
        'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
      run_version: number;
      step_id: string;
      sequence: number;
      expected_version: number;
      fence: number;
    }>(
      `SELECT parent.initiating_user_id,parent.status,parent.run_version,
              step.id AS step_id,step.sequence,step.expected_version,step.fence
       FROM app.ai_runs parent
       JOIN LATERAL (
         SELECT s.id,s.sequence,s.expected_version,s.fence
         FROM app.ai_steps s
         WHERE s.org_id=parent.org_id AND s.run_id=parent.id
           AND s.state IN ('committed','awaiting_approval')
         ORDER BY s.sequence DESC LIMIT 1
       ) step ON true
       WHERE parent.org_id=$1 AND parent.id=$2`,
      [input.orgId, input.parentRunId],
    );
    const parent = lineage.rows[0];
    if (!parent) return;
    await orchestration.streams.publishCommitted(
      {
        runId: input.parentRunId,
        orgId: input.orgId,
        userId: parent.initiating_user_id,
        stepId: parent.step_id,
        sequence: parent.sequence,
        expectedVersion: parent.expected_version,
        fence: parent.fence,
        committedRunVersion: parent.run_version,
        committedStatus: parent.status,
      },
      [
        {
          version: 1,
          runId: input.parentRunId,
          type: 'data-subagent',
          id: input.delegationId,
          data: {
            v: 1,
            delegationId: input.delegationId,
            operationId: input.operationId,
            ...(input.childRunId ? { childRunId: input.childRunId } : {}),
            parentRunId: input.parentRunId,
            title: input.title,
            effort: input.effort,
            ...(input.model ? { model: input.model } : {}),
            status: input.status,
            activity: terminalActivity(input.status),
            stepCount: input.stepCount,
            outcomeSummary: null,
          },
        },
      ],
    );
  } catch {
    // Live projection is best-effort; canonical PostgreSQL state is authoritative.
  }
}

/** Durable child-terminal projection admitted through the generic
 * StepCoordinator terminal hook. The handler is idempotent because delegation
 * rows are terminal once and the parent continuation lane is exactly-once. */
export function createDelegateSubagentTerminalHook(
  continuation: SubagentTerminalContinuation,
  orchestration: SubagentTerminalOrchestration,
): RunTerminalHook {
  const hook: RunTerminalHook = async (tx, terminalRun, effects) => {
    const { client } = requireSession(tx);
    if (terminalRun.depth === 0) {
      if (!['failed', 'cancelled'].includes(terminalRun.status)) {
        await persistMessageSubagentActivity(tx, terminalRun);
        return;
      }
      const active = await client.query<{ child_run_id: string }>(
        `SELECT child_run_id
         FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND status='running'
           AND child_run_id IS NOT NULL
         ORDER BY created_at,delegation_id
         FOR UPDATE`,
        [terminalRun.orgId, terminalRun.id],
      );
      for (const row of active.rows) {
        const child = await runs.lockForLifecycle(tx, row.child_run_id);
        if (
          !child ||
          ['completed', 'failed', 'cancelled', 'cancelling'].includes(
            child.status,
          )
        )
          continue;
        const cancelled = await orchestration.cancelWithin(tx, {
          orgId: terminalRun.orgId,
          userId: terminalRun.initiatingUserId,
          runId: child.id,
        });
        if (cancelled.state === 'cancelling' && cancelled.shouldSignal)
          effects?.deferCancelSignal(child.id);
        if (cancelled.cancelledRun)
          await hook(tx, cancelled.cancelledRun, effects);
      }
      const queued = await client.query<{
        delegation_id: string;
        parent_operation_id: string;
        title: string;
        effort: string;
      }>(
        `SELECT delegation_id,parent_operation_id,title,effort
         FROM app.ai_delegations
         WHERE org_id=$1 AND parent_run_id=$2 AND status='queued'
         ORDER BY created_at,delegation_id
         FOR UPDATE`,
        [terminalRun.orgId, terminalRun.id],
      );
      for (const row of queued.rows) {
        if (
          !(await operations.complete(tx, row.parent_operation_id, {
            status: 'failed',
            result: {
              status: 'cancelled',
              title: row.title,
              effort: row.effort,
              stepCount: 0,
              durationMs: 0,
            },
          }))
        )
          throw new Error('Subagent queued cancellation receipt failed');
        const updated = await client.query(
          `UPDATE app.ai_delegations
           SET status='cancelled',completed_at=clock_timestamp()
           WHERE org_id=$1 AND delegation_id=$2 AND status='queued'`,
          [terminalRun.orgId, row.delegation_id],
        );
        if (updated.rowCount !== 1)
          throw new Error('Subagent queued cancellation failed');
        await publishTerminalSubagentFrame(tx, orchestration, {
          orgId: terminalRun.orgId,
          parentRunId: terminalRun.id,
          delegationId: row.delegation_id,
          operationId: row.parent_operation_id,
          title: row.title,
          effort: row.effort as 'quick' | 'standard' | 'deep',
          status: 'cancelled',
          stepCount: 0,
        });
      }
      await persistMessageSubagentActivity(tx, terminalRun);
      return;
    }
    if (terminalRun.depth !== 1) return;
    const found = await client.query<{
      delegation_id: string;
      parent_run_id: string;
      parent_operation_id: string;
      title: string;
      effort: string;
      status: string;
    }>(
      `SELECT delegation_id,parent_run_id,parent_operation_id,title,effort,status
       FROM app.ai_delegations
       WHERE org_id=$1 AND child_run_id=$2
       FOR UPDATE`,
      [terminalRun.orgId, terminalRun.id],
    );
    const delegation = found.rows[0];
    if (!delegation) return;
    if (delegation.status !== 'running' && delegation.status !== 'queued')
      return;
    // Serialize terminal orchestration for one parent before counting running
    // rows or admitting queued children. The continuation lane reuses the same
    // row lock, so duplicate terminal wakeups cannot double-enqueue.
    await client.query(
      'SELECT id FROM app.ai_runs WHERE org_id=$1 AND id=$2 FOR UPDATE',
      [terminalRun.orgId, delegation.parent_run_id],
    );

    const stepRows = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM app.ai_steps
       WHERE org_id=$1 AND run_id=$2 AND state='committed'`,
      [terminalRun.orgId, terminalRun.id],
    );
    const stepCount = Number(stepRows.rows[0]?.count ?? '0');
    const end = terminalRun.completedAt ?? new Date();
    const durationMs = Math.max(
      0,
      end.getTime() - terminalRun.createdAt.getTime(),
    );
    const output = terminalRun.finalOutput ?? terminalRun.partialOutput ?? '';
    const outcome = delegationOutcome(
      terminalRun.status,
      output,
      terminalRun.errorCode,
    );
    const nonce = randomUUID();
    const body = cappedCodePoints(
      output.trim() || 'No brief was produced.',
      10_000,
    );
    const brief = `BEGIN SUBAGENT BRIEF ${nonce}\n${body}\nEND SUBAGENT BRIEF ${nonce}`;
    const result = {
      status: outcome,
      title: delegation.title,
      effort: delegation.effort,
      brief,
      stepCount,
      durationMs,
      ...(terminalRun.errorCode ? { errorCode: terminalRun.errorCode } : {}),
    };
    const operationStatus =
      outcome === 'completed' || outcome === 'incomplete'
        ? ('succeeded' as const)
        : ('failed' as const);
    if (
      !(await operations.complete(tx, delegation.parent_operation_id, {
        status: operationStatus,
        result,
      }))
    )
      throw new Error('Subagent parent operation completion failed');
    const updated = await client.query(
      `UPDATE app.ai_delegations
       SET status=$3,step_count=$4,duration_ms=$5,completed_at=clock_timestamp()
       WHERE org_id=$1 AND delegation_id=$2 AND status IN ('queued','running')`,
      [
        terminalRun.orgId,
        delegation.delegation_id,
        outcome,
        stepCount,
        durationMs,
      ],
    );
    if (updated.rowCount !== 1)
      throw new Error('Subagent delegation completion failed');

    const parent = await runs.find(tx, delegation.parent_run_id);
    if (parent && ['completed', 'failed', 'cancelled'].includes(parent.status))
      await persistMessageSubagentActivity(tx, parent);
    await audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type: 'subagent.delegation_finished.v1',
      occurredAt: new Date().toISOString(),
      outcome:
        outcome === 'completed' || outcome === 'incomplete'
          ? 'success'
          : 'failure',
      orgId: terminalRun.orgId,
      actorUserId: parent?.initiatingUserId ?? terminalRun.initiatingUserId,
      metadata: {
        parentRunId: delegation.parent_run_id,
        childRunId: terminalRun.id,
        delegationId: delegation.delegation_id,
        outcome,
        stepCount,
        durationMs,
        ...(terminalRun.errorCode ? { errorCode: terminalRun.errorCode } : {}),
      },
    });
    await publishTerminalSubagentFrame(tx, orchestration, {
      orgId: terminalRun.orgId,
      childRunId: terminalRun.id,
      model: terminalRun.modelId,
      parentRunId: delegation.parent_run_id,
      delegationId: delegation.delegation_id,
      operationId: delegation.parent_operation_id,
      title: delegation.title,
      effort: delegation.effort as 'quick' | 'standard' | 'deep',
      status: outcome,
      stepCount,
    });
    if (parent?.status === 'running') {
      for (;;) {
        const runningRows = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM app.ai_delegations
           WHERE org_id=$1 AND parent_run_id=$2 AND status='running'`,
          [terminalRun.orgId, delegation.parent_run_id],
        );
        if (Number(runningRows.rows[0]?.count ?? '0') >= 4) break;
        const queued = await client.query<{
          delegation_id: string;
          parent_operation_id: string;
          budget_snapshot: Record<string, unknown>;
          args: unknown;
        }>(
          `SELECT d.delegation_id,d.parent_operation_id,d.budget_snapshot,o.args
           FROM app.ai_delegations d
           JOIN app.ai_operations o
             ON o.org_id=d.org_id AND o.run_id=d.parent_run_id
            AND o.id=d.parent_operation_id
           WHERE d.org_id=$1 AND d.parent_run_id=$2 AND d.status='queued'
           ORDER BY d.created_at,d.delegation_id
           LIMIT 1
           FOR UPDATE OF d`,
          [terminalRun.orgId, delegation.parent_run_id],
        );
        const next = queued.rows[0];
        if (!next) break;
        const args = DelegateSubagentToolInputSchema.parse(next.args);
        const snapshot = next.budget_snapshot;
        const reasoningEffort = snapshot.reasoningEffort;
        const capabilities = Array.isArray(snapshot.capabilities)
          ? snapshot.capabilities.filter(
              (capability): capability is string =>
                typeof capability === 'string',
            )
          : [];
        if (
          !positiveInteger(snapshot.maxIterations) ||
          !positiveInteger(snapshot.webSearchBudget) ||
          !positiveInteger(snapshot.webReadBudget) ||
          (reasoningEffort !== 'low' &&
            reasoningEffort !== 'medium' &&
            reasoningEffort !== 'high' &&
            reasoningEffort !== 'max')
        )
          throw new Error('Subagent queued budget snapshot invalid');
        const versions = await resolveSubagentDocumentVersions(
          tx,
          args.documentIds,
        );
        if (versions === null) {
          if (
            !(await operations.complete(tx, next.parent_operation_id, {
              status: 'failed',
              result: {
                refused: 'subagent_scope',
                message: 'One or more selected documents is unavailable.',
              },
            }))
          )
            throw new Error('Subagent queued refusal receipt failed');
          const refused = await client.query(
            `UPDATE app.ai_delegations
             SET status='refused',completed_at=clock_timestamp()
             WHERE org_id=$1 AND delegation_id=$2 AND status='queued'`,
            [terminalRun.orgId, next.delegation_id],
          );
          if (refused.rowCount !== 1)
            throw new Error('Subagent queued refusal failed');
          await audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            type: 'subagent.delegation_refused.v1',
            occurredAt: new Date().toISOString(),
            outcome: 'refused',
            orgId: terminalRun.orgId,
            actorUserId: parent.initiatingUserId,
            metadata: {
              parentRunId: delegation.parent_run_id,
              operationId: next.parent_operation_id,
              delegationId: next.delegation_id,
              reason: 'scope',
            },
          });
          continue;
        }
        const facts = await orchestration.facts.read(tx, {
          orgId: terminalRun.orgId,
          userId: parent.initiatingUserId,
          runId: parent.id,
        });
        if (!facts) throw new Error('Subagent parent provenance unavailable');
        const deadlineAt =
          typeof snapshot.deadlineAt === 'string'
            ? snapshot.deadlineAt
            : positiveInteger(snapshot.wallClockMs)
              ? new Date(
                  Date.now() + (snapshot.wallClockMs as number),
                ).toISOString()
              : null;
        if (deadlineAt === null)
          throw new Error('Subagent queued budget snapshot invalid');
        let child: { runId: string };
        try {
          child = await orchestration.authorization
            .workerActorScope(tx, facts)
            .run((actor) =>
              orchestration.startWithin(tx, actor, {
                profileId: 'subagent',
                prompt: args.task,
                effort: reasoningEffort,
                resourceIds: [],
                documentVersionIds: versions,
                hierarchy: {
                  parentRunId: parent.id,
                  rootRunId: parent.id,
                  depth: 1,
                },
                capabilityLimit: capabilities,
                maxIterations: snapshot.maxIterations as number,
                deadlineAt,
                webResearchBudget: {
                  searches: snapshot.webSearchBudget as number,
                  reads: snapshot.webReadBudget as number,
                },
              }),
            );
        } catch (error) {
          if (!(error instanceof OrgQuotaExceededError)) throw error;
          if (
            !(await operations.complete(tx, next.parent_operation_id, {
              status: 'failed',
              result: {
                refused: 'subagent_quota',
                message: 'The organization monthly credit limit was reached.',
              },
            }))
          )
            throw new Error('Subagent quota refusal receipt failed', {
              cause: error,
            });
          const refused = await client.query(
            `UPDATE app.ai_delegations
             SET status='refused',completed_at=clock_timestamp()
             WHERE org_id=$1 AND delegation_id=$2 AND status='queued'`,
            [terminalRun.orgId, next.delegation_id],
          );
          if (refused.rowCount !== 1)
            throw new Error('Subagent quota refusal failed', { cause: error });
          await audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            type: 'subagent.delegation_refused.v1',
            occurredAt: new Date().toISOString(),
            outcome: 'refused',
            orgId: terminalRun.orgId,
            actorUserId: parent.initiatingUserId,
            metadata: {
              parentRunId: delegation.parent_run_id,
              operationId: next.parent_operation_id,
              delegationId: next.delegation_id,
              reason: 'quota',
            },
          });
          continue;
        }
        const started = await client.query(
          `UPDATE app.ai_delegations
           SET status='running',child_run_id=$3,started_at=clock_timestamp()
           WHERE org_id=$1 AND delegation_id=$2 AND status='queued'`,
          [terminalRun.orgId, next.delegation_id, child.runId],
        );
        if (started.rowCount !== 1)
          throw new Error('Subagent queued start failed');
        const childRun = await runs.find(tx, child.runId);
        if (!childRun) throw new Error('Subagent child run missing');
        await audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          type: 'subagent.delegation_started.v1',
          occurredAt: new Date().toISOString(),
          outcome: 'success',
          orgId: terminalRun.orgId,
          actorUserId: parent.initiatingUserId,
          metadata: {
            parentRunId: delegation.parent_run_id,
            childRunId: child.runId,
            delegationId: next.delegation_id,
            effort: args.effort,
            depth: 1,
            model: childRun.modelId,
            scoped: versions.length > 0,
            documentCount: versions.length,
          },
        });
      }
    }
    const active = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM app.ai_delegations
       WHERE org_id=$1 AND parent_run_id=$2 AND status IN ('queued','running')`,
      [terminalRun.orgId, delegation.parent_run_id],
    );
    if (
      Number(active.rows[0]?.count ?? '0') === 0 &&
      parent?.status === 'running'
    )
      await continuation.enqueueWithin(tx, delegation.parent_run_id);
  };
  return hook;
}
