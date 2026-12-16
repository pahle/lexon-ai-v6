import { randomUUID } from 'node:crypto';
import {
  AiStepRepository,
  OutboxRepository,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { isRouting } from './run-routing.js';
import { stepJobId } from './step-job-id.js';

/**
 * Generic external-resume lane for durable asynchronous read batches. The
 * caller must already hold the parent's tenant transaction; the row lock makes
 * duplicate child-terminal wakeups idempotent across workers.
 */
export class RunContinuationService {
  constructor(
    private readonly steps = new AiStepRepository(),
    private readonly outbox = new OutboxRepository(),
  ) {}

  async enqueueWithin(
    tx: TenantSession,
    runId: string,
  ): Promise<'enqueued' | 'already pending' | 'terminal'> {
    const { client, ctx } = requireSession(tx);
    const locked = await client.query<{
      status: string;
      run_version: number;
      next_sequence: number;
      resolved_config: unknown;
    }>(
      `SELECT status,run_version,next_sequence,resolved_config
       FROM app.ai_runs WHERE org_id=$1 AND id=$2 FOR UPDATE`,
      [ctx.orgId, runId],
    );
    const run = locked.rows[0];
    if (!run || run.status !== 'running') return 'terminal';
    const sequence = run.next_sequence;
    const existing = await client.query(
      'SELECT 1 FROM app.ai_steps WHERE org_id=$1 AND run_id=$2 AND sequence=$3',
      [ctx.orgId, runId, sequence],
    );
    if (existing.rowCount !== 0) return 'already pending';
    await this.steps.insertInitial(tx, {
      id: randomUUID(),
      runId,
      sequence,
      expectedVersion: run.run_version,
    });
    const jobId = stepJobId(runId, sequence);
    await this.outbox.append(
      tx,
      {
        type: 'run.advance.v1',
        ctx,
        payload: {
          runId,
          sequence,
          expectedVersion: run.run_version,
        },
      },
      {
        id: jobId,
        ...(isRouting(run.resolved_config)
          ? {
              queue: run.resolved_config.queue,
              priority: run.resolved_config.priority,
            }
          : {}),
      },
    );
    return 'enqueued';
  }
}
