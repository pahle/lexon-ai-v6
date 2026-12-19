import { z } from 'zod';
import { ChatSnapshotSchema, type OperationStatus } from '@lexon/contracts';
import { buildAuthorizationPredicate } from './authorization-predicate.js';
import { requireSession, type TenantSession } from './tenant-session.js';
import type {
  AiRunStatus,
  RunInsert,
  RunRecord,
  TerminalStreamReference,
} from './ai-records.js';
import { AiStepRepository } from './ai-step.repository.js';

const idSchema = z.uuid();
const errorCodes = new Set([
  'AI_BUDGET_EXCEEDED',
  'AI_ATTEMPT_LIMIT',
  'AI_ITERATION_LIMIT',
  'AI_ACCESS_REVOKED',
  'AI_MODEL_FORBIDDEN',
  'AI_PROVIDER_UNAVAILABLE',
  'AI_PROVIDER_AUTH',
  'AI_INVALID_TOOL',
  'AI_TOOL_TIMEOUT',
  'AI_TOOL_OUTCOME_UNKNOWN',
  'AI_CAPACITY_EXCEEDED',
  'AI_OUTPUT_LIMIT',
  'AI_INTERNAL',
]);
const transitions: Readonly<Record<AiRunStatus, readonly AiRunStatus[]>> = {
  queued: ['running', 'completed', 'cancelling', 'failed', 'cancelled'],
  running: [
    'running',
    'awaiting_approval',
    'completed',
    'failed',
    'cancelling',
  ],
  awaiting_approval: ['running', 'completed', 'failed', 'cancelling'],
  completed: [],
  failed: [],
  cancelling: ['cancelled', 'failed'],
  cancelled: [],
};

interface RunRow {
  id: string;
  org_id: string;
  initiating_user_id: string;
  initiating_session_id: string | null;
  initiating_mfa_verified_at: Date | null;
  profile_id: string;
  profile_version: number;
  resolved_config: unknown;
  model_id: string;
  input_text: string;
  status: AiRunStatus;
  run_version: number;
  next_sequence: number;
  model_iterations: number;
  input_budget_tokens: string | number;
  output_budget_tokens: string | number;
  partial_output: string;
  reasoning_summary: string | null;
  reasoning_duration_ms: number | null;
  stream_generation: number | string;
  stream_snapshot_generation: number | string;
  stream_event_id: string | null;
  stream_attempt_id: string | null;
  stream_revision: number;
  stream_resumable: boolean;
  final_output: string | null;
  error_code: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
  parent_run_id: string | null;
  root_run_id: string | null;
  depth: number;
}

function mapRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    orgId: row.org_id,
    initiatingUserId: row.initiating_user_id,
    initiatingSessionId: row.initiating_session_id,
    initiatingMfaVerifiedAt: row.initiating_mfa_verified_at,
    profileId: row.profile_id,
    profileVersion: row.profile_version,
    resolvedConfig: row.resolved_config,
    modelId: row.model_id,
    inputText: row.input_text,
    status: row.status,
    runVersion: row.run_version,
    nextSequence: row.next_sequence,
    modelIterations: row.model_iterations,
    inputBudgetTokens: Number(row.input_budget_tokens),
    outputBudgetTokens: Number(row.output_budget_tokens),
    partialOutput: row.partial_output,
    reasoningSummary: row.reasoning_summary,
    reasoningDurationMs: row.reasoning_duration_ms,
    streamGeneration: Number(row.stream_generation),
    streamSnapshotGeneration: Number(row.stream_snapshot_generation),
    streamEventId: row.stream_event_id,
    streamAttemptId: row.stream_attempt_id,
    streamRevision: row.stream_revision,
    streamResumable: row.stream_resumable,
    finalOutput: row.final_output,
    errorCode: row.error_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    parentRunId: row.parent_run_id,
    rootRunId: row.root_run_id,
    depth: row.depth === 1 ? 1 : 0,
  };
}

function assertInput(tx: TenantSession, input: RunInsert): void {
  const { ctx } = requireSession(tx);
  if (
    !idSchema.safeParse(input.id).success ||
    !idSchema.safeParse(input.orgId).success ||
    !idSchema.safeParse(input.initiatingUserId).success ||
    (input.initiatingSessionId != null &&
      !idSchema.safeParse(input.initiatingSessionId).success) ||
    (input.initiatingMfaVerifiedAt != null &&
      (!Number.isFinite(input.initiatingMfaVerifiedAt.getTime()) ||
        input.initiatingSessionId == null)) ||
    input.orgId !== ctx.orgId ||
    input.initiatingUserId !== ctx.userId ||
    (input.depth !== undefined && input.depth !== 0 && input.depth !== 1) ||
    ((input.depth ?? 0) === 0 &&
      (input.parentRunId != null || input.rootRunId != null)) ||
    ((input.depth ?? 0) === 1 &&
      (!input.parentRunId ||
        !input.rootRunId ||
        input.parentRunId !== input.rootRunId ||
        input.parentRunId === input.id ||
        !idSchema.safeParse(input.parentRunId).success ||
        !idSchema.safeParse(input.rootRunId).success)) ||
    !Number.isSafeInteger(input.profileVersion) ||
    input.profileVersion < 1 ||
    !Number.isSafeInteger(input.inputBudgetTokens) ||
    input.inputBudgetTokens < 1 ||
    !Number.isSafeInteger(input.outputBudgetTokens) ||
    input.outputBudgetTokens < 1 ||
    Buffer.byteLength(input.profileId, 'utf8') < 1 ||
    Buffer.byteLength(input.profileId, 'utf8') > 128 ||
    Buffer.byteLength(input.modelId, 'utf8') < 1 ||
    Buffer.byteLength(input.modelId, 'utf8') > 256 ||
    Buffer.byteLength(input.inputText, 'utf8') > 262144
  )
    throw new Error('Invalid AI run');
  let json: string;
  try {
    json = JSON.stringify(input.resolvedConfig);
  } catch {
    throw new Error('Invalid AI run');
  }
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > 65536)
    throw new Error('Invalid AI run');
}

export class AiRunRepository {
  private readonly steps = new AiStepRepository();
  /** §5 row 10: the existence probe any stream/decision gate uses — ChatRead
   * scope, so project members and share recipients answer true, denied or
   * non-members false. */
  async existsForAccessibleChat(
    tx: TenantSession,
    runId: string,
    userId: string,
  ): Promise<boolean> {
    if (
      !idSchema.safeParse(runId).success ||
      !idSchema.safeParse(userId).success
    )
      return false;
    const { client, ctx } = requireSession(tx);
    if (ctx.userId !== userId) return false;
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId,
      excludeDeleted: true,
    });
    const result = await client.query(
      `SELECT 1 FROM app.ai_runs r
       JOIN app.chat_runs cr ON cr.org_id=r.org_id AND cr.run_id=r.id
         AND cr.kind='answer'
       JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
       WHERE r.org_id=$1 AND r.id=$2 AND ${scope.where('c', '$1', '$3')}
       LIMIT 1`,
      [scope.orgId, runId, scope.userId],
    );
    return result.rowCount === 1;
  }

  async authorizedChatSnapshot(
    tx: TenantSession,
    runId: string,
    userId: string,
  ) {
    if (
      !idSchema.safeParse(runId).success ||
      !idSchema.safeParse(userId).success
    )
      return null;
    const { client, ctx } = requireSession(tx);
    if (ctx.userId !== userId) return null;
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId,
      excludeDeleted: true,
    });
    const result = await client.query<{
      id: string;
      status: string;
      partial_output: string;
      final_output: string | null;
      checkpoint_text: string | null;
      reasoning_summary: string | null;
      reasoning_duration_ms: number | null;
      stream_generation: number | string;
      stream_snapshot_generation: number | string;
      stream_event_id: string | null;
      stream_attempt_id: string | null;
      stream_revision: number;
      stream_resumable: boolean;
      error_code: string | null;
      resolved_config: unknown;
      chat_title: string;
      owner_user_id: string;
      operations: {
        operationId: string;
        kind: string;
        status: string;
        approvalRequired: boolean;
        snapshotHash: string;
        expiresAt: string | null;
        decidedAt: string | null;
        toolName: string;
        input?: unknown;
        display?: unknown;
        output?: unknown;
      }[];
    }>(
      `SELECT r.id,r.status,r.partial_output,r.final_output,
         cp.text AS checkpoint_text,
         r.reasoning_summary,r.reasoning_duration_ms,r.stream_generation,
         r.stream_snapshot_generation,r.stream_event_id,r.stream_attempt_id,
         r.stream_revision,r.stream_resumable,r.error_code,r.resolved_config,
         c.title AS chat_title,
         c.owner_user_id,
         COALESCE((
           SELECT jsonb_agg(
             jsonb_build_object(
               'operationId',o.id,
               'kind',o.kind,
               'status',CASE WHEN o.status='succeeded' THEN 'completed' ELSE o.status END,
               'approvalRequired',o.approval_required,
               'snapshotHash',o.snapshot_hash,
               'expiresAt',to_char(o.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
               'decidedAt',to_char(o.decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
               'toolName',o.tool_name,
               'input',o.args,
               'output',o.result
             ) || CASE WHEN o.tool_name='rename_chat'
               THEN jsonb_build_object('display',jsonb_build_object('currentTitle',c.title))
               ELSE '{}'::jsonb END
             ORDER BY s.sequence,o.call_occurrence)
           FROM app.ai_operations o
           JOIN app.ai_steps s ON s.org_id=o.org_id AND s.run_id=o.run_id AND s.id=o.step_id
           WHERE o.org_id=r.org_id AND o.run_id=r.id
             AND s.state IN ('committed','awaiting_approval')
          AND o.tool_name<>'wait_for_documents'
         ),'[]'::jsonb) AS operations
       FROM app.ai_runs r
       JOIN app.chat_runs cr ON cr.org_id=r.org_id AND cr.run_id=r.id AND cr.kind='answer'
       JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
       LEFT JOIN app.ai_steps current_step
         ON current_step.org_id=r.org_id AND current_step.run_id=r.id
        AND current_step.sequence=r.next_sequence AND current_step.state='claimed'
       LEFT JOIN app.ai_checkpoints cp
         ON cp.org_id=current_step.org_id AND cp.run_id=current_step.run_id
        AND cp.step_id=current_step.id AND cp.fence=current_step.fence
        AND cp.attempt_id=r.stream_attempt_id
       LEFT JOIN app.ai_attempts active_attempt
         ON active_attempt.org_id=cp.org_id AND active_attempt.run_id=cp.run_id
        AND active_attempt.id=cp.attempt_id AND active_attempt.active=true
       WHERE r.org_id=$1 AND r.id=$2 AND ${scope.where('c', '$1', '$3')}
         AND (cp.id IS NULL OR active_attempt.id IS NOT NULL)
       LIMIT 1`,
      [scope.orgId, runId, scope.userId],
    );
    const row = result.rows[0];
    if (!row) return null;
    // F6 §5 row 14: project members/share recipients pass the chat-read
    // scope but are never owners — operation payloads stay server-side for
    // them, exactly the fields stripReaderPayloads drops on the chat detail.
    const readerView = row.owner_user_id !== userId;
    const operations = readerView
      ? row.operations.map((operation) => {
          const core = { ...operation };
          delete core.input;
          delete core.display;
          delete core.output;
          return core;
        })
      : row.operations;
    const config = row.resolved_config;
    const profileSnapshot =
      typeof config === 'object' &&
      config !== null &&
      'profileSnapshot' in config
        ? config.profileSnapshot
        : undefined;
    const maxIterations =
      typeof profileSnapshot === 'object' &&
      profileSnapshot !== null &&
      'maxIterations' in profileSnapshot
        ? profileSnapshot.maxIterations
        : undefined;
    const maxToolProposals =
      typeof profileSnapshot === 'object' &&
      profileSnapshot !== null &&
      'maxToolProposalsPerGeneration' in profileSnapshot
        ? profileSnapshot.maxToolProposalsPerGeneration
        : undefined;
    const operationLimit = Number(maxIterations) * Number(maxToolProposals);
    if (
      !Number.isSafeInteger(maxIterations) ||
      Number(maxIterations) < 1 ||
      !Number.isSafeInteger(maxToolProposals) ||
      Number(maxToolProposals) < 1 ||
      !Number.isSafeInteger(operationLimit) ||
      operationLimit < 1 ||
      operations.length > operationLimit
    )
      throw new Error('Invalid committed chat operation snapshot bound');
    const attemptId = row.stream_attempt_id;
    const text =
      row.final_output ?? `${row.partial_output}${row.checkpoint_text ?? ''}`;
    const parts = [];
    if (text)
      parts.push({ type: 'text' as const, id: attemptId ?? row.id, text });
    if (row.reasoning_summary)
      parts.push({
        type: 'reasoning' as const,
        id: attemptId ?? row.id,
        text: row.reasoning_summary,
      });
    const citationRows = await client.query<{
      message_id: string;
      citation_seq: number;
      document_version_id: string;
      chunk_index: number;
      quote: string;
      char_offset: number;
      status: 'verified' | 'unverified';
      tier: 1 | 2 | 3 | 4 | null;
      ocr_low_confidence: boolean;
      anchor: Record<string, unknown> | null;
      document_id: string | null;
      project_id: string | null;
      document_title: string | null;
    }>(
      `SELECT mc.message_id,mc.citation_seq,mc.document_version_id,mc.chunk_index,
        mc.quote,mc.char_offset,mc.status,mc.tier,mc.ocr_low_confidence,mc.anchor,
        mc.document_id,mc.project_id,mc.document_title
       FROM app.message_citations mc
       JOIN app.chat_messages m ON m.org_id=mc.org_id AND m.id=mc.message_id
       WHERE mc.org_id=$1 AND m.run_id=$2
       ORDER BY mc.citation_seq`,
      [scope.orgId, runId],
    );
    for (const citation of citationRows.rows) {
      const citationId = `${citation.message_id}:${citation.citation_seq}`;
      parts.push({
        type: 'data-citation' as const,
        id: citationId,
        data: {
          citationId,
          chunkRef: {
            documentVersionId: citation.document_version_id,
            chunkIndex: citation.chunk_index,
          },
          quote: citation.quote,
          status: citation.status,
          tier: citation.tier,
          ocrLowConfidence: citation.ocr_low_confidence,
          anchor: citation.anchor,
          position: citation.char_offset,
          ...(citation.document_id && citation.document_title
            ? {
                document: {
                  documentId: citation.document_id,
                  projectId: citation.project_id,
                  title: citation.document_title,
                },
              }
            : {}),
        },
      });
    }
    const documentWaitRows = await client.query<{
      id: string;
      args: Record<string, unknown>;
      result: Record<string, unknown> | null;
    }>(
      `SELECT id,args,result FROM app.ai_operations
       WHERE org_id=$1 AND run_id=$2 AND tool_name='wait_for_documents'
       ORDER BY created_at,id`,
      [scope.orgId, runId],
    );
    for (const wait of documentWaitRows.rows) {
      parts.unshift({
        type: 'data-document-wait' as const,
        id: wait.id,
        data:
          wait.result ??
          (['completed', 'failed', 'cancelled'].includes(row.status)
            ? { ...wait.args, state: 'error', errorKind: 'interrupted' }
            : wait.args),
      });
    }
    const activityRows = await client.query<{
      operation_id: string;
      scope_label:
        | 'all_accessible'
        | 'matter'
        | 'personal_library'
        | 'firm_library'
        | 'document';
      match_count: number;
      coverage: Record<string, unknown> | null;
      arm_stats: Record<string, number>;
      error_category: 'invalid_input' | 'timeout' | 'unavailable' | null;
      query_text: string | null;
      interpretation: Record<string, unknown> | null;
    }>(
      `SELECT msa.operation_id,msa.scope_label,msa.match_count,msa.coverage,
        msa.arm_stats,msa.error_category,msa.query_text,msa.interpretation
       FROM app.message_search_activity msa
       JOIN app.chat_messages m ON m.org_id=msa.org_id AND m.id=msa.message_id
       WHERE msa.org_id=$1 AND m.run_id=$2
       ORDER BY msa.activity_seq`,
      [scope.orgId, runId],
    );
    for (const activity of activityRows.rows) {
      parts.push({
        type: 'data-search-activity' as const,
        id: activity.operation_id,
        data: {
          operationId: activity.operation_id,
          scopeLabel: activity.scope_label,
          matchCount: activity.match_count,
          coverage: activity.coverage,
          armStats: activity.arm_stats,
          errorCategory: activity.error_category,
          queryText: activity.query_text,
          interpretation: activity.interpretation,
        },
      });
    }
    const webActivityRows = await client.query<{
      operation_id: string;
      kind: 'web_search' | 'web_read';
      payload: Record<string, unknown>;
    }>(
      `SELECT mwa.operation_id,mwa.kind,mwa.payload
       FROM app.message_web_activity mwa
       JOIN app.chat_messages m ON m.org_id=mwa.org_id AND m.id=mwa.message_id
       WHERE mwa.org_id=$1 AND m.run_id=$2
       ORDER BY mwa.activity_seq`,
      [scope.orgId, runId],
    );
    for (const activity of webActivityRows.rows) {
      parts.push({
        type:
          activity.kind === 'web_search'
            ? ('data-web-search' as const)
            : ('data-web-read' as const),
        id: activity.operation_id,
        data: {
          operationId: activity.operation_id,
          ...activity.payload,
        },
      });
    }
    const workflowRows = await client.query<{
      workflow_id: string;
      workflow_title: string;
      workflow_scope: 'built_in' | 'organization' | 'personal';
      source: 'attached' | 'tool';
      operation_id: string | null;
    }>(
      `SELECT mwa.workflow_id,mwa.workflow_title,mwa.workflow_scope,mwa.source,mwa.operation_id
       FROM app.message_workflow_applications mwa
       JOIN app.chat_messages m ON m.org_id=mwa.org_id AND m.id=mwa.message_id
       WHERE mwa.org_id=$1 AND m.run_id=$2
       ORDER BY mwa.created_at,mwa.workflow_id`,
      [scope.orgId, runId],
    );
    for (const [index, applied] of workflowRows.rows.entries()) {
      parts.push({
        type: 'data-workflow-applied' as const,
        id: applied.operation_id ?? `workflow-applied-${index}`,
        data: {
          workflowId: applied.workflow_id,
          title: applied.workflow_title,
          scope: applied.workflow_scope,
          source: applied.source,
          operationId: applied.operation_id,
        },
      });
    }
    const subagentRows = await client.query<{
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
      activity: string | null;
    }>(
      `SELECT d.delegation_id,d.parent_operation_id,d.child_run_id,d.title,d.effort,
              d.status,
              CASE
                WHEN d.status='running' AND child.next_sequence IS NOT NULL
                  THEN GREATEST(d.step_count,child.next_sequence-1)
                ELSE d.step_count
              END AS step_count,
              child.model_id AS model,
              CASE d.status
                WHEN 'running' THEN CASE
                  WHEN activity_tools.has_document_search THEN 'Searching documents…'
                  WHEN activity_tools.has_document_read THEN 'Reading documents…'
                  WHEN activity_tools.has_web_search THEN 'Searching the web…'
                  WHEN activity_tools.has_web_read THEN 'Reading a page…'
                  WHEN child.next_sequence IS NOT NULL AND child.next_sequence<=2 THEN 'Starting'
                  ELSE NULL
                END
                WHEN 'completed' THEN 'Completed'
                WHEN 'incomplete' THEN 'Stopped at its limit'
                WHEN 'failed' THEN 'Couldn''t finish'
                WHEN 'refused' THEN 'Couldn''t finish'
                WHEN 'cancelled' THEN 'Stopped'
                ELSE NULL
              END AS activity
       FROM app.ai_delegations d
       LEFT JOIN app.ai_runs child
         ON child.org_id=d.org_id AND child.id=d.child_run_id
       LEFT JOIN LATERAL (
         SELECT
           bool_or(operation.tool_name='search_documents') AS has_document_search,
           bool_or(operation.tool_name='read_chunk') AS has_document_read,
           bool_or(operation.tool_name='web_search') AS has_web_search,
           bool_or(operation.tool_name='read_webpage') AS has_web_read
         FROM app.ai_operations operation
         JOIN app.ai_steps operation_step
           ON operation_step.org_id=operation.org_id
          AND operation_step.run_id=operation.run_id
          AND operation_step.id=operation.step_id
         WHERE operation.org_id=d.org_id AND operation.run_id=d.child_run_id
           AND operation_step.sequence=(
             SELECT max(latest_step.sequence)
             FROM app.ai_operations latest_operation
             JOIN app.ai_steps latest_step
               ON latest_step.org_id=latest_operation.org_id
              AND latest_step.run_id=latest_operation.run_id
              AND latest_step.id=latest_operation.step_id
             WHERE latest_operation.org_id=d.org_id
               AND latest_operation.run_id=d.child_run_id
           )
       ) activity_tools ON d.status='running'
       WHERE d.org_id=$1 AND d.parent_run_id=$2
       ORDER BY d.created_at,d.delegation_id`,
      [scope.orgId, runId],
    );
    for (const subagent of subagentRows.rows) {
      parts.push({
        type: 'data-subagent' as const,
        id: subagent.delegation_id,
        data: {
          v: 1 as const,
          delegationId: subagent.delegation_id,
          operationId: subagent.parent_operation_id,
          ...(subagent.child_run_id
            ? { childRunId: subagent.child_run_id }
            : {}),
          parentRunId: row.id,
          title: subagent.title,
          effort: subagent.effort,
          ...(subagent.model ? { model: subagent.model } : {}),
          status: subagent.status,
          activity: subagent.activity,
          stepCount: subagent.step_count,
          outcomeSummary: null,
        },
      });
    }
    // Ops replay as tool parts in stored order so the client rebuilds the
    // rows identically to the live stream (§9); outcome is the wire status.
    for (const operation of operations) {
      const input =
        operation.input !== null &&
        typeof operation.input === 'object' &&
        !Array.isArray(operation.input)
          ? (operation.input as Record<string, unknown>)
          : undefined;
      parts.push({
        type: 'tool' as const,
        id: operation.operationId,
        toolCallId: operation.operationId,
        toolName: operation.toolName,
        operationId: operation.operationId,
        ...(input === undefined ? {} : { input }),
        ...(operation.output === undefined || operation.output === null
          ? {}
          : { output: operation.output }),
        outcome: operation.status as OperationStatus,
      });
    }
    const snapshot = ChatSnapshotSchema.parse({
      runId: row.id,
      messageId: row.id,
      attemptId,
      generation:
        Number(row.stream_snapshot_generation) > 0
          ? Number(row.stream_snapshot_generation)
          : null,
      revision: row.stream_revision,
      eventId: row.stream_resumable ? row.stream_event_id : null,
      parts,
      operations,
      status: row.status,
      errorCode: row.error_code,
      reasoningDurationMs: row.reasoning_duration_ms,
    });
    return {
      snapshot,
      streamGeneration: Number(row.stream_generation),
      resumable: row.stream_resumable,
      readerView,
    };
  }

  async streamRegistryState(
    tx: TenantSession,
    runId: string,
    userId: string,
  ): Promise<
    | { readonly state: 'active' }
    | { readonly state: 'missing' }
    | {
        readonly state: 'terminal';
        readonly claim: TerminalStreamReference;
      }
  > {
    if (
      !idSchema.safeParse(runId).success ||
      !idSchema.safeParse(userId).success
    )
      return { state: 'missing' };
    const { client, ctx } = requireSession(tx);
    if (ctx.userId !== userId) return { state: 'missing' };
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: ctx.orgId,
      userId,
      excludeDeleted: true,
    });
    const result = await client.query<{
      status: AiRunStatus;
      run_version: number;
      next_sequence: number;
    }>(
      'SELECT status,run_version,next_sequence FROM app.ai_runs WHERE org_id=$1 AND id=$2',
      [scope.orgId, runId],
    );
    const run = result.rows[0];
    if (!run) return { state: 'missing' };
    if (!['completed', 'failed', 'cancelled'].includes(run.status))
      return { state: 'active' };
    const latest = await client.query<{
      id: string;
      sequence: number;
      expected_version: number;
      fence: number;
    }>(
      `SELECT id,sequence,expected_version,fence FROM app.ai_steps
       WHERE org_id=$1 AND run_id=$2 AND state IN ('committed','awaiting_approval')
       ORDER BY sequence DESC,updated_at DESC LIMIT 1`,
      [scope.orgId, runId],
    );
    const step = latest.rows[0];
    if (!step) {
      const failed = await client.query<{
        id: string;
        sequence: number;
        expected_version: number;
        fence: number;
      }>(
        `SELECT s.id,s.sequence,s.expected_version,s.fence
         FROM app.ai_runs r JOIN app.ai_steps s
           ON s.org_id=r.org_id AND s.run_id=r.id
         WHERE r.org_id=$1 AND r.id=$2
           AND (r.initiating_user_id=$3 OR EXISTS (
             SELECT 1 FROM app.chat_runs cr
             JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
             WHERE cr.org_id=r.org_id AND cr.run_id=r.id AND cr.kind='answer'
               AND ${scope.where('c', '$1', '$3')}))
           AND ((r.status='failed' AND s.state='failed'
                 AND s.sequence=r.next_sequence-1) OR
                (r.status='cancelled' AND s.state IN ('pending','claimed')
                 AND s.sequence=r.next_sequence AND s.expected_version<=r.run_version))
           AND NOT EXISTS (
             SELECT 1 FROM app.ai_steps prior
             WHERE prior.org_id=r.org_id AND prior.run_id=r.id
               AND prior.state IN ('committed','awaiting_approval')
           )
         ORDER BY s.updated_at DESC LIMIT 1`,
        [scope.orgId, runId, userId],
      );
      const failedStep = failed.rows[0];
      if (!failedStep) return { state: 'missing' };
      return {
        state: 'terminal',
        claim: {
          runId,
          orgId: scope.orgId,
          userId,
          stepId: failedStep.id,
          sequence: Number(failedStep.sequence),
          expectedVersion: Number(failedStep.expected_version),
          fence: Number(failedStep.fence),
          neutral: true,
        },
      };
    }
    return {
      state: 'terminal',
      claim: {
        runId,
        orgId: scope.orgId,
        userId,
        stepId: step.id,
        sequence: Number(step.sequence),
        expectedVersion: Number(step.expected_version),
        fence: Number(step.fence),
      },
    };
  }

  async insert(tx: TenantSession, input: RunInsert): Promise<RunRecord> {
    assertInput(tx, input);
    const { client } = requireSession(tx);
    const result = await client.query<RunRow>(
      `INSERT INTO app.ai_runs
       (id,org_id,initiating_user_id,initiating_session_id,initiating_mfa_verified_at,profile_id,profile_version,resolved_config,model_id,input_text,status,run_version,next_sequence,model_iterations,input_budget_tokens,output_budget_tokens,partial_output,parent_run_id,root_run_id,depth)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'queued',1,1,0,$11,$12,'',$13,$14,$15) RETURNING *`,
      [
        input.id,
        input.orgId,
        input.initiatingUserId,
        input.initiatingSessionId ?? null,
        input.initiatingMfaVerifiedAt ?? null,
        input.profileId,
        input.profileVersion,
        JSON.stringify(input.resolvedConfig),
        input.modelId,
        input.inputText,
        input.inputBudgetTokens,
        input.outputBudgetTokens,
        input.parentRunId ?? null,
        input.rootRunId ?? null,
        input.depth ?? 0,
      ],
    );
    return mapRun(result.rows[0]!);
  }

  async find(tx: TenantSession, runId: string): Promise<RunRecord | null> {
    if (!idSchema.safeParse(runId).success)
      throw new Error('Invalid AI run ID');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<RunRow>(
      'SELECT * FROM app.ai_runs WHERE org_id=$1 AND id=$2',
      [scope.orgId, runId],
    );
    return result.rows[0] ? mapRun(result.rows[0]) : null;
  }

  async lockForLifecycle(
    tx: TenantSession,
    runId: string,
  ): Promise<RunRecord | null> {
    if (!idSchema.safeParse(runId).success)
      throw new Error('Invalid AI run ID');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<RunRow>(
      'SELECT * FROM app.ai_runs WHERE org_id=$1 AND id=$2 FOR UPDATE',
      [scope.orgId, runId],
    );
    return result.rows[0] ? mapRun(result.rows[0]) : null;
  }

  async latestCheckpointText(
    tx: TenantSession,
    runId: string,
    sequence: number,
  ): Promise<string> {
    if (
      !idSchema.safeParse(runId).success ||
      !Number.isSafeInteger(sequence) ||
      sequence < 1
    )
      throw new Error('Invalid AI checkpoint lookup');
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query<{ text: string }>(
      `SELECT c.text FROM app.ai_checkpoints c
       JOIN app.ai_steps s ON s.org_id=c.org_id AND s.run_id=c.run_id AND s.id=c.step_id
       WHERE c.org_id=$1 AND c.run_id=$2 AND s.sequence=$3
       ORDER BY c.created_at DESC LIMIT 1`,
      [scope.orgId, runId, sequence],
    );
    return result.rows[0]?.text ?? '';
  }

  async terminalStreamReference(
    tx: TenantSession,
    runId: string,
  ): Promise<TerminalStreamReference | undefined> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId || !idSchema.safeParse(runId).success) return undefined;
    const result = await client.query<{
      org_id: string;
      run_id: string;
      user_id: string;
      step_id: string | null;
      sequence: number | null;
      expected_version: number | null;
      fence: number | null;
    }>(
      `SELECT r.org_id,r.id AS run_id,r.initiating_user_id AS user_id,
              s.id AS step_id,s.sequence,s.expected_version,s.fence
       FROM app.ai_runs r
       LEFT JOIN LATERAL (
         SELECT id,sequence,expected_version,fence FROM app.ai_steps
         WHERE org_id=r.org_id AND run_id=r.id
           AND state IN ('committed','awaiting_approval')
         ORDER BY sequence DESC,updated_at DESC LIMIT 1
       ) s ON true
       WHERE r.org_id=$1 AND r.id=$2 AND r.initiating_user_id=$3
         AND r.status IN ('completed','failed','cancelled')`,
      [ctx.orgId, runId, ctx.userId],
    );
    let row = result.rows[0];
    let neutral = false;
    if (row && !row.step_id) {
      const current = await client.query<{
        step_id: string;
        sequence: number;
        expected_version: number;
        fence: number;
      }>(
        `SELECT s.id AS step_id,s.sequence,s.expected_version,s.fence
         FROM app.ai_runs r JOIN app.ai_steps s
           ON s.org_id=r.org_id AND s.run_id=r.id
         WHERE r.org_id=$1 AND r.id=$2 AND r.initiating_user_id=$3
           AND r.status IN ('completed','failed','cancelled')
           AND ((r.status='failed' AND s.state='failed'
                 AND s.sequence=r.next_sequence-1 AND s.expected_version<=r.run_version) OR
                (r.status='cancelled' AND s.state IN ('pending','claimed')
                 AND s.sequence=r.next_sequence AND s.expected_version<=r.run_version))
           AND NOT EXISTS (
             SELECT 1 FROM app.ai_steps prior
             WHERE prior.org_id=r.org_id AND prior.run_id=r.id
               AND prior.state IN ('committed','awaiting_approval')
           )
         ORDER BY s.updated_at DESC LIMIT 1`,
        [ctx.orgId, runId, ctx.userId],
      );
      const step = current.rows[0];
      if (step) {
        row = {
          ...row,
          step_id: step.step_id,
          sequence: step.sequence,
          expected_version: step.expected_version,
          fence: step.fence,
        };
        neutral = true;
      }
    }
    if (
      row &&
      row.step_id &&
      row.sequence !== null &&
      row.expected_version !== null &&
      row.fence !== null
    )
      return {
        orgId: row.org_id,
        userId: row.user_id,
        runId: row.run_id,
        stepId: row.step_id,
        sequence: Number(row.sequence),
        expectedVersion: Number(row.expected_version),
        fence: Number(row.fence),
        ...(neutral ? { neutral: true } : {}),
      };
    // F6 §9: under project access loss the run row is invisible to the
    // initiator's app-role read; the definer returns the same terminal anchor
    // (latest committed/awaiting step, else the failed/cancelled anchor).
    const proof = await client.query<{
      step_id: string;
      sequence: number;
      expected_version: number;
      fence: number | string;
    }>(
      `SELECT step_id,sequence,expected_version,fence
         FROM ops.lexon_ai_terminal_stream_proof($1,$2,$3)`,
      [ctx.orgId, ctx.userId, runId],
    );
    const anchor = proof.rows[0];
    if (!anchor) return undefined;
    return {
      orgId: ctx.orgId,
      userId: ctx.userId,
      runId,
      stepId: anchor.step_id,
      sequence: Number(anchor.sequence),
      expectedVersion: Number(anchor.expected_version),
      fence: Number(anchor.fence),
      neutral: true,
    };
  }

  /** Marks a queued run active under its unchanged step precondition. */
  async markRunningForClaim(
    tx: TenantSession,
    input: {
      readonly runId: string;
      readonly stepId: string;
      readonly expectedVersion: number;
      readonly sequence: number;
      readonly fence: number;
    },
  ): Promise<boolean> {
    if (
      !idSchema.safeParse(input.runId).success ||
      !idSchema.safeParse(input.stepId).success ||
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence < 1 ||
      !Number.isSafeInteger(input.fence) ||
      input.fence < 1
    )
      return false;
    if (!(await this.steps.lockResourceForRun(tx, input.runId))) return false;
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = await client.query(
      `UPDATE app.ai_runs r SET status='running',updated_at=clock_timestamp()
       WHERE r.org_id=$1 AND r.id=$2 AND r.run_version=$3 AND r.next_sequence=$4
         AND r.status IN ('queued','running','awaiting_approval')
         AND EXISTS (
           SELECT 1 FROM app.ai_steps s
           WHERE s.org_id=r.org_id AND s.run_id=r.id AND s.id=$5
             AND s.sequence=$4 AND s.expected_version=$3 AND s.fence=$6
             AND s.state='claimed' AND s.lease_until>clock_timestamp()
         )`,
      [
        scope.orgId,
        input.runId,
        input.expectedVersion,
        input.sequence,
        input.stepId,
        input.fence,
      ],
    );
    return result.rowCount === 1;
  }

  async transition(
    tx: TenantSession,
    input: {
      runId: string;
      expectedVersion: number;
      from: AiRunStatus;
      to: AiRunStatus;
      errorCode?: string;
      nextSequence?: number;
      modelIterationDelta?: 0 | 1;
      outputAppend?: string;
      finalizeOutput?: boolean;
    },
  ): Promise<boolean> {
    if (
      !idSchema.safeParse(input.runId).success ||
      !Number.isSafeInteger(input.expectedVersion) ||
      input.expectedVersion < 1 ||
      !transitions[input.from]?.includes(input.to) ||
      (input.nextSequence !== undefined &&
        (!Number.isSafeInteger(input.nextSequence) ||
          input.nextSequence < 1)) ||
      (input.modelIterationDelta !== undefined &&
        input.modelIterationDelta !== 0 &&
        input.modelIterationDelta !== 1) ||
      (input.outputAppend !== undefined &&
        (typeof input.outputAppend !== 'string' ||
          Buffer.byteLength(input.outputAppend, 'utf8') > 262144)) ||
      (input.finalizeOutput !== undefined &&
        typeof input.finalizeOutput !== 'boolean') ||
      (input.errorCode !== undefined && !errorCodes.has(input.errorCode))
    )
      return false;
    const writesContent =
      input.outputAppend !== undefined || input.finalizeOutput === true;
    if (
      writesContent &&
      !(await this.steps.lockResourceForRun(tx, input.runId))
    )
      return false;
    const { client, ctx } = requireSession(tx);
    const scope = buildAuthorizationPredicate(ctx);
    const result = writesContent
      ? await client.query(
          `UPDATE app.ai_runs SET status=$5,run_version=run_version+1,
       next_sequence=COALESCE($7,next_sequence),model_iterations=model_iterations+$8,
       partial_output=partial_output||COALESCE($9,''),
       final_output=CASE WHEN $10 THEN partial_output||COALESCE($9,'')
                         WHEN $5 IN ('failed','cancelled') THEN NULL
                         ELSE final_output END,
       updated_at=clock_timestamp(),
       error_code=$6,completed_at=CASE WHEN $5 IN ('completed','failed','cancelled') THEN clock_timestamp() ELSE NULL END
       WHERE org_id=$1 AND id=$2 AND run_version=$3 AND status=$4`,
          [
            scope.orgId,
            input.runId,
            input.expectedVersion,
            input.from,
            input.to,
            input.errorCode ?? null,
            input.nextSequence ?? null,
            input.modelIterationDelta ?? 0,
            input.outputAppend ?? null,
            input.finalizeOutput ?? false,
          ],
        )
      : await client.query(
          `UPDATE app.ai_runs SET status=$5,run_version=run_version+1,
           next_sequence=COALESCE($7,next_sequence),model_iterations=model_iterations+$8,
           updated_at=clock_timestamp(),error_code=$6,
           completed_at=CASE WHEN $5 IN ('completed','failed','cancelled') THEN clock_timestamp() ELSE NULL END
           WHERE org_id=$1 AND id=$2 AND run_version=$3 AND status=$4`,
          [
            scope.orgId,
            input.runId,
            input.expectedVersion,
            input.from,
            input.to,
            input.errorCode ?? null,
            input.nextSequence ?? null,
            input.modelIterationDelta ?? 0,
          ],
        );
    return result.rowCount === 1;
  }
}
