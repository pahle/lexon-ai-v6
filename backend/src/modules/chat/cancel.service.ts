import type {
  AiRunRepository,
  AiStepRepository,
  RunActorFactsRepository,
  TenantDatabase,
  TerminalStreamReference,
} from '../../infrastructure/db/index.js';
import type { RunStreams } from '../../infrastructure/queue/index.js';
import type { RunActor } from '../identity-access/index.js';
import type { RunAuthorizationService } from '../identity-access/index.js';
import { AttemptService } from '../usage/index.js';
import { cancelRunWithin } from './run-cancellation.js';
import type { RunTerminalHook } from './step-coordinator.js';

export interface CancelSignalPublisher {
  publish(runId: string): Promise<void>;
}

export class CancelService {
  /** Generic terminal extension point, injected by composition. It runs in the
   * same transaction as the cancellation transition; the service remains free
   * of feature-specific branches. */
  terminalHook: RunTerminalHook | undefined;

  constructor(
    private readonly database: TenantDatabase,
    private readonly runs: AiRunRepository,
    private readonly steps: AiStepRepository,
    private readonly facts: RunActorFactsRepository,
    private readonly authorization: RunAuthorizationService,
    private readonly streams?: RunStreams,
    private readonly signals?: CancelSignalPublisher,
    private readonly usage = new AttemptService(),
  ) {}

  async cancel(actor: RunActor, runId: string): Promise<void> {
    this.authorization.assertLiveActor(actor);
    let terminalReference: TerminalStreamReference | undefined;
    let shouldSignal = false;
    const descendantSignals = new Set<string>();
    await this.database.withTenant(
      { orgId: actor.orgId, userId: actor.userId },
      async (tx) => {
        const cancelled = await cancelRunWithin(
          tx,
          {
            runs: this.runs,
            steps: this.steps,
            facts: this.facts,
            authorization: this.authorization,
            usage: this.usage,
          },
          { orgId: actor.orgId, userId: actor.userId, runId },
        );
        shouldSignal = cancelled.shouldSignal;
        terminalReference = cancelled.terminalReference;
        if (cancelled.cancelledRun && this.terminalHook)
          await this.terminalHook(tx, cancelled.cancelledRun, {
            deferCancelSignal: (childRunId) => {
              descendantSignals.add(childRunId);
            },
          });
      },
    );
    if (shouldSignal) await this.signals?.publish(runId).catch(() => undefined);
    for (const childRunId of descendantSignals)
      await this.signals?.publish(childRunId).catch(() => undefined);
    if (terminalReference)
      await this.streams?.finish(terminalReference, {
        version: 1,
        runId,
        type: 'finish',
      });
  }
}
