import { DelegateSubagentToolInputSchema } from '@lexon/contracts';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { RunRecord } from '../../infrastructure/db/index.js';

function cappedCodePoints(value: string, maximum: number): string {
  const points = [...value];
  return points.length <= maximum ? value : points.slice(0, maximum).join('');
}

export interface SubagentActivityOperation {
  readonly toolName: string;
  readonly status: string;
  readonly resultStatus: string | null;
  readonly hasBeforeNeighbor: boolean;
  readonly hasAfterNeighbor: boolean;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

export function deriveSubagentActivitySummary(
  operations: readonly SubagentActivityOperation[],
  brief: string,
): string | null {
  let searchedDocuments = false;
  let searchedWeb = false;
  let chunks = 0;
  let pages = 0;
  for (const operation of operations) {
    if (operation.status !== 'succeeded') continue;
    if (operation.toolName === 'search_documents') searchedDocuments = true;
    else if (
      operation.toolName === 'read_chunk' &&
      operation.resultStatus === 'ok'
    ) {
      chunks +=
        1 +
        (operation.hasBeforeNeighbor ? 1 : 0) +
        (operation.hasAfterNeighbor ? 1 : 0);
    } else if (operation.toolName === 'web_search') searchedWeb = true;
    else if (operation.toolName === 'read_webpage') {
      if (operation.resultStatus === 'ok') pages += 1;
    }
  }
  const segments: string[] = [];
  if (searchedDocuments) segments.push('searched documents');
  if (chunks > 0) segments.push(`read ${plural(chunks, 'chunk')}`);
  if (searchedWeb) segments.push('searched the web');
  if (pages > 0) segments.push(`read ${plural(pages, 'page')}`);
  if (brief.trim()) segments.push('wrote the brief');
  if (segments.length === 0) return null;
  const sentence = segments.join(', ');
  const summary = sentence.charAt(0).toUpperCase() + sentence.slice(1);
  return summary.length <= 500 ? summary : null;
}

function activityLabel(status: string): string | null {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'incomplete':
      return 'Stopped at its limit';
    case 'failed':
    case 'refused':
      return "Couldn't finish";
    case 'cancelled':
      return 'Stopped';
    default:
      return null;
  }
}

/** Persists the canonical terminal delegation projection for one completed
 * parent answer. The parent terminal hook is exactly-once; rows are therefore
 * plain inserts inside the same transaction as the assistant run terminal
 * state, mirroring the other message activity tables. */
export async function persistMessageSubagentActivity(
  tx: TenantSession,
  parentRun: RunRecord,
): Promise<void> {
  const { client, ctx } = requireSession(tx);
  const message = await client.query<{ id: string }>(
    `SELECT id FROM app.chat_messages
     WHERE org_id=$1 AND run_id=$2 AND role='assistant' LIMIT 1`,
    [ctx.orgId, parentRun.id],
  );
  const messageId = message.rows[0]?.id;
  if (!messageId) return;
  const rows = await client.query<{
    delegation_id: string;
    parent_operation_id: string;
    child_run_id: string | null;
    title: string;
    effort: string;
    status: string;
    document_ids: unknown;
    step_count: number;
    duration_ms: number | null;
    args: unknown;
    child_model: string | null;
    child_final: string | null;
    child_partial: string | null;
  }>(
    `SELECT d.delegation_id,d.parent_operation_id,d.child_run_id,d.title,d.effort,
            d.status,d.document_ids,d.step_count,d.duration_ms,o.args,
            child.model_id AS child_model,child.final_output AS child_final,
            child.partial_output AS child_partial
     FROM app.ai_delegations d
     JOIN app.ai_operations o
       ON o.org_id=d.org_id AND o.run_id=d.parent_run_id AND o.id=d.parent_operation_id
     LEFT JOIN app.ai_runs child
       ON child.org_id=d.org_id AND child.id=d.child_run_id
     WHERE d.org_id=$1 AND d.parent_run_id=$2
       AND NOT EXISTS (
         SELECT 1 FROM app.message_subagent_activity existing
         WHERE existing.org_id=d.org_id
           AND existing.delegation_id=d.delegation_id
       )
     ORDER BY d.created_at,d.delegation_id`,
    [ctx.orgId, parentRun.id],
  );
  if (rows.rows.length === 0) return;
  const childRunIds = [
    ...new Set(
      rows.rows
        .map((row) => row.child_run_id)
        .filter((runId): runId is string => runId !== null),
    ),
  ];
  const operationsByRun = new Map<string, SubagentActivityOperation[]>();
  if (childRunIds.length > 0) {
    const operationRows = await client.query<{
      run_id: string;
      tool_name: string;
      status: string;
      result_status: string | null;
      has_before_neighbor: boolean;
      has_after_neighbor: boolean;
    }>(
      `SELECT run_id,tool_name,status,result->>'status' AS result_status,
              COALESCE((result->'neighbors') ? 'before',false) AS has_before_neighbor,
              COALESCE((result->'neighbors') ? 'after',false) AS has_after_neighbor
       FROM app.ai_operations
       WHERE org_id=$1 AND run_id=ANY($2::uuid[])
       ORDER BY created_at,id`,
      [ctx.orgId, childRunIds],
    );
    for (const operation of operationRows.rows) {
      const list = operationsByRun.get(operation.run_id) ?? [];
      list.push({
        toolName: operation.tool_name,
        status: operation.status,
        resultStatus: operation.result_status,
        hasBeforeNeighbor: operation.has_before_neighbor,
        hasAfterNeighbor: operation.has_after_neighbor,
      });
      operationsByRun.set(operation.run_id, list);
    }
  }
  const existing = await client.query<{ next: number | null }>(
    `SELECT COALESCE(max(activity_seq),0)+1 AS next
     FROM app.message_subagent_activity
     WHERE org_id=$1 AND message_id=$2`,
    [ctx.orgId, messageId],
  );
  let activitySeq = existing.rows[0]?.next ?? 1;
  for (const row of rows.rows) {
    if (row.status === 'queued' || row.status === 'running') continue;
    const parsed = DelegateSubagentToolInputSchema.safeParse(row.args);
    if (!parsed.success) throw new Error('Subagent operation args invalid');
    const brief = cappedCodePoints(
      row.child_final ?? row.child_partial ?? '',
      12_000,
    );
    const inserted = await client.query(
      `INSERT INTO app.message_subagent_activity(
         org_id,message_id,activity_seq,delegation_id,operation_id,child_run_id,
         title,effort,model,status,step_count,duration_ms,task,activity,brief,document_ids
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16::jsonb)`,
      [
        ctx.orgId,
        messageId,
        activitySeq,
        row.delegation_id,
        row.parent_operation_id,
        row.child_run_id,
        row.title,
        row.effort,
        row.child_model,
        row.status,
        row.step_count,
        row.duration_ms,
        parsed.data.task,
        JSON.stringify({
          v: 1,
          label: activityLabel(row.status),
          outcomeSummary: null,
          activitySummary: deriveSubagentActivitySummary(
            row.child_run_id
              ? (operationsByRun.get(row.child_run_id) ?? [])
              : [],
            brief,
          ),
        }),
        brief,
        row.document_ids === null ? null : JSON.stringify(row.document_ids),
      ],
    );
    if (inserted.rowCount !== 1)
      throw new Error('Subagent message activity persistence failed');
    activitySeq += 1;
  }
}
