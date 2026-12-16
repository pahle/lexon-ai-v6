import type { RunStreamEvent } from '@lexon/contracts';
import type {
  CommittedStreamReference,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { requireSession } from '../../infrastructure/db/index.js';
import type { RunStreams } from '../../infrastructure/queue/index.js';

function activityFor(events: readonly RunStreamEvent[], stepCount: number) {
  const toolNames = new Set(
    events.flatMap((event) =>
      (event.type === 'tool-input-available' ||
        event.type === 'tool-input-start') &&
      'toolName' in event
        ? [event.toolName]
        : [],
    ),
  );
  if (
    events.some((event) => event.type === 'data-search-activity') ||
    toolNames.has('search_documents')
  )
    return 'Searching documents…' as const;
  if (toolNames.has('read_chunk')) return 'Reading documents…' as const;
  if (
    events.some((event) => event.type === 'data-web-search') ||
    toolNames.has('web_search')
  )
    return 'Searching the web…' as const;
  if (
    events.some((event) => event.type === 'data-web-read') ||
    toolNames.has('read_webpage')
  )
    return 'Reading a page…' as const;
  return stepCount <= 1 ? ('Starting' as const) : null;
}

function statusActivity(status: string) {
  if (status === 'running') return 'Starting' as const;
  if (status === 'completed') return 'Completed' as const;
  if (status === 'incomplete') return 'Stopped at its limit' as const;
  if (status === 'cancelled') return 'Stopped' as const;
  if (status === 'failed' || status === 'refused')
    return "Couldn't finish" as const;
  return null;
}

/** Decorates the execution stream lane with the K1-safe parent projection.
 * Child frames still go only to the child stream; this wrapper derives a
 * bounded metadata-only frame from committed lifecycle batches and publishes
 * it through the parent's already-committed lineage. */
export function projectSubagentRunStreams(
  database: TenantDatabase,
  inner: RunStreams,
): RunStreams {
  const project = async (
    claim: CommittedStreamReference,
    events: readonly RunStreamEvent[],
  ) => {
    try {
      const projection = await database.withTenant(
        { orgId: claim.orgId, userId: claim.userId },
        async (tx) => {
          const { client } = requireSession(tx);
          const found = await client.query<{
            delegation_id: string;
            parent_operation_id: string;
            parent_run_id: string;
            title: string;
            effort: 'quick' | 'standard' | 'deep';
            child_model: string;
            child_status: 'queued' | 'running';
            next_sequence: number;
            initiating_user_id: string;
            parent_status:
              | 'running'
              | 'awaiting_approval'
              | 'completed'
              | 'failed'
              | 'cancelled';
            parent_version: number;
            step_id: string;
            sequence: number;
            expected_version: number;
            fence: number;
          }>(
            `SELECT d.delegation_id,d.parent_operation_id,d.parent_run_id,d.title,d.effort,
                    child.model_id AS child_model,child.status AS child_status,child.next_sequence,
                    parent.initiating_user_id,parent.status AS parent_status,parent.run_version AS parent_version,
                    step.id AS step_id,step.sequence,step.expected_version,step.fence
             FROM app.ai_delegations d
             JOIN app.ai_runs child ON child.org_id=d.org_id AND child.id=d.child_run_id
             JOIN app.ai_runs parent ON parent.org_id=d.org_id AND parent.id=d.parent_run_id
             JOIN LATERAL (
               SELECT s.id,s.sequence,s.expected_version,s.fence
               FROM app.ai_steps s
               WHERE s.org_id=parent.org_id AND s.run_id=parent.id
                 AND s.state IN ('committed','awaiting_approval')
               ORDER BY s.sequence DESC LIMIT 1
             ) step ON true
             WHERE d.org_id=$1 AND d.child_run_id=$2 AND d.status='running'`,
            [claim.orgId, claim.runId],
          );
          return found.rows[0];
        },
      );
      if (!projection) {
        const operationIds = [
          ...new Set(
            events.flatMap((event) =>
              'operationId' in event && typeof event.operationId === 'string'
                ? [event.operationId]
                : [],
            ),
          ),
        ];
        if (operationIds.length === 0) return;
        const delegations = await database.withTenant(
          { orgId: claim.orgId, userId: claim.userId },
          async (tx) => {
            const { client } = requireSession(tx);
            const found = await client.query<{
              delegation_id: string;
              parent_operation_id: string;
              child_run_id: string | null;
              title: string;
              effort: 'quick' | 'standard' | 'deep';
              status:
                | 'queued'
                | 'running'
                | 'completed'
                | 'incomplete'
                | 'failed'
                | 'cancelled'
                | 'refused';
              step_count: number;
              model: string | null;
            }>(
              `SELECT d.delegation_id,d.parent_operation_id,d.child_run_id,d.title,
                      d.effort,d.status,d.step_count,child.model_id AS model
               FROM app.ai_delegations d
               LEFT JOIN app.ai_runs child
                 ON child.org_id=d.org_id AND child.id=d.child_run_id
               WHERE d.org_id=$1 AND d.parent_run_id=$2
                 AND d.parent_operation_id=ANY($3::uuid[])
               ORDER BY d.created_at,d.delegation_id`,
              [claim.orgId, claim.runId, operationIds],
            );
            return found.rows;
          },
        );
        for (const delegation of delegations) {
          await inner.publishCommitted(claim, [
            {
              version: 1,
              runId: claim.runId,
              type: 'data-subagent',
              id: delegation.delegation_id,
              data: {
                v: 1,
                delegationId: delegation.delegation_id,
                operationId: delegation.parent_operation_id,
                ...(delegation.child_run_id
                  ? { childRunId: delegation.child_run_id }
                  : {}),
                parentRunId: claim.runId,
                title: delegation.title,
                effort: delegation.effort,
                ...(delegation.model ? { model: delegation.model } : {}),
                status: delegation.status,
                activity: statusActivity(delegation.status),
                stepCount: delegation.step_count,
                outcomeSummary: null,
              },
            },
          ]);
        }
        return;
      }
      const stepCount = Math.max(0, projection.next_sequence - 1);
      await inner.publishCommitted(
        {
          runId: projection.parent_run_id,
          orgId: claim.orgId,
          userId: projection.initiating_user_id,
          stepId: projection.step_id,
          sequence: projection.sequence,
          expectedVersion: projection.expected_version,
          fence: projection.fence,
          committedRunVersion: projection.parent_version,
          committedStatus: projection.parent_status,
        },
        [
          {
            version: 1,
            runId: projection.parent_run_id,
            type: 'data-subagent',
            id: projection.delegation_id,
            data: {
              v: 1,
              delegationId: projection.delegation_id,
              operationId: projection.parent_operation_id,
              childRunId: claim.runId,
              parentRunId: projection.parent_run_id,
              title: projection.title,
              effort: projection.effort,
              model: projection.child_model,
              status: projection.child_status,
              activity: activityFor(events, stepCount),
              stepCount,
              outcomeSummary: null,
            },
          },
        ],
      );
    } catch {
      // The live projection is explicitly best-effort; PostgreSQL is canonical.
    }
  };
  const wrapped = {
    publicationDeadlineMs: inner.publicationDeadlineMs,
    publish: inner.publish.bind(inner),
    publishWithCursor: inner.publishWithCursor.bind(inner),
    finish: inner.finish.bind(inner),
    publishCommitted: async (
      claim: CommittedStreamReference,
      events: readonly RunStreamEvent[],
    ) => {
      const result = await inner.publishCommitted(claim, events);
      await project(claim, events);
      return result;
    },
    recover: inner.recover.bind(inner),
    removeKeys: inner.removeKeys.bind(inner),
    close: inner.close.bind(inner),
    removeRuns: inner.removeRuns.bind(inner),
  };
  return wrapped as RunStreams;
}
