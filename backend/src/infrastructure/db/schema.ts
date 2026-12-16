import {
  pgSchema,
  uuid,
  text,
  jsonb,
  timestamp,
  integer,
  boolean,
  bigint,
  numeric,
  index,
  uniqueIndex,
  unique,
  foreignKey,
  primaryKey,
  smallint,
  customType,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
const ops = pgSchema('ops');
const app = pgSchema('app');
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });
export const outbox = ops.table('outbox', {
  id: uuid().primaryKey(),
  type: text().notNull(),
  orgId: uuid('org_id').notNull(),
  userId: uuid('user_id'),
  payload: jsonb().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  claimToken: uuid('claim_token'),
  claimExpiresAt: timestamp('claim_expires_at', { withTimezone: true }),
  lastErrorCode: text('last_error_code'),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  attempts: integer().default(0).notNull(),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  queueName: text('queue_name'),
  priority: smallint('priority'),
});
export const processedJobs = ops.table('processed_jobs', {
  outboxId: uuid('outbox_id').primaryKey(),
  processedAt: timestamp('processed_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});
export const auditEvents = ops.table('audit_events', {
  eventId: uuid('event_id').primaryKey(),
  version: integer().notNull(),
  type: text().notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  outcome: text().notNull(),
  actorUserId: uuid('actor_user_id'),
  subjectUserId: uuid('subject_user_id'),
  sessionId: uuid('session_id'),
  orgId: uuid('org_id'),
  invitationId: uuid('invitation_id'),
  memberId: uuid('member_id'),
  requestId: uuid('request_id'),
  metadata: jsonb().notNull(),
});

export const aiRuns = app.table(
  'ai_runs',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    initiatingUserId: uuid('initiating_user_id').notNull(),
    profileId: text('profile_id').notNull(),
    profileVersion: integer('profile_version').notNull(),
    resolvedConfig: jsonb('resolved_config').notNull(),
    modelId: text('model_id').notNull(),
    inputText: text('input_text').notNull(),
    status: text().notNull(),
    runVersion: integer('run_version').notNull(),
    nextSequence: integer('next_sequence').notNull(),
    modelIterations: integer('model_iterations').notNull(),
    inputBudgetTokens: bigint('input_budget_tokens', {
      mode: 'number',
    }).notNull(),
    outputBudgetTokens: bigint('output_budget_tokens', {
      mode: 'number',
    }).notNull(),
    partialOutput: text('partial_output').notNull(),
    finalOutput: text('final_output'),
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`to_tsvector('english',coalesce(CASE WHEN status='completed' THEN final_output ELSE partial_output END,''))`,
    ),
    reasoningSummary: text('reasoning_summary'),
    reasoningDurationMs: integer('reasoning_duration_ms'),
    streamGeneration: bigint('stream_generation', { mode: 'number' }).notNull(),
    streamSnapshotGeneration: bigint('stream_snapshot_generation', {
      mode: 'number',
    }).notNull(),
    streamEventId: text('stream_event_id'),
    streamAttemptId: uuid('stream_attempt_id'),
    streamRevision: integer('stream_revision').notNull(),
    streamResumable: boolean('stream_resumable').notNull(),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    parentRunId: uuid('parent_run_id'),
    rootRunId: uuid('root_run_id'),
    depth: smallint().notNull().default(0),
  },
  (table) => [
    uniqueIndex('ai_runs_org_id_id').on(table.orgId, table.id),
    index('ai_runs_org_created').on(table.orgId, table.createdAt, table.id),
    index('ai_runs_parent_status').on(
      table.orgId,
      table.parentRunId,
      table.status,
      table.createdAt,
      table.id,
    ),
    index('ai_runs_root_created').on(
      table.orgId,
      table.rootRunId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'ai_runs_parent_fk',
      columns: [table.orgId, table.parentRunId],
      foreignColumns: [table.orgId, table.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_runs_root_fk',
      columns: [table.orgId, table.rootRunId],
      foreignColumns: [table.orgId, table.id],
    }).onDelete('cascade'),
  ],
);

export const aiDelegations = app.table(
  'ai_delegations',
  {
    orgId: uuid('org_id').notNull(),
    delegationId: uuid('delegation_id').notNull(),
    parentRunId: uuid('parent_run_id').notNull(),
    rootRunId: uuid('root_run_id').notNull(),
    parentOperationId: uuid('parent_operation_id').notNull(),
    childRunId: uuid('child_run_id'),
    depth: smallint().notNull(),
    title: text().notNull(),
    effort: text().notNull(),
    status: text().notNull(),
    documentIds: jsonb('document_ids'),
    budgetSnapshot: jsonb('budget_snapshot').notNull(),
    stepCount: integer('step_count').notNull().default(0),
    durationMs: integer('duration_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.delegationId] }),
    uniqueIndex('ai_delegations_operation_unique').on(
      table.orgId,
      table.parentRunId,
      table.parentOperationId,
    ),
    uniqueIndex('ai_delegations_child_unique').on(
      table.orgId,
      table.childRunId,
    ),
    index('ai_delegations_parent_status').on(
      table.orgId,
      table.parentRunId,
      table.status,
      table.createdAt,
      table.delegationId,
    ),
    index('ai_delegations_root_created').on(
      table.orgId,
      table.rootRunId,
      table.createdAt,
      table.delegationId,
    ),
    foreignKey({
      name: 'ai_delegations_parent_fk',
      columns: [table.orgId, table.parentRunId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_delegations_root_fk',
      columns: [table.orgId, table.rootRunId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_delegations_child_fk',
      columns: [table.orgId, table.childRunId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_delegations_operation_fk',
      columns: [table.orgId, table.parentRunId, table.parentOperationId],
      foreignColumns: [aiOperations.orgId, aiOperations.runId, aiOperations.id],
    }).onDelete('cascade'),
  ],
);

export const aiSteps = app.table(
  'ai_steps',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    runId: uuid('run_id').notNull(),
    sequence: integer().notNull(),
    expectedVersion: integer('expected_version').notNull(),
    state: text().notNull(),
    fence: bigint({ mode: 'number' }).notNull(),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    committedText: text('committed_text'),
    commitData: jsonb('commit_data'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('ai_steps_run_sequence').on(table.runId, table.sequence),
    uniqueIndex('ai_steps_org_id_id').on(table.orgId, table.id),
    uniqueIndex('ai_steps_org_run_id').on(table.orgId, table.runId, table.id),
    index('ai_steps_claimable').on(
      table.orgId,
      table.runId,
      table.sequence,
      table.state,
      table.leaseUntil,
    ),
    foreignKey({
      name: 'ai_steps_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
  ],
);

export const aiOperations = app.table(
  'ai_operations',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    runId: uuid('run_id').notNull(),
    stepId: uuid('step_id').notNull(),
    callOccurrence: integer('call_occurrence').notNull(),
    toolName: text('tool_name').notNull(),
    toolVersion: integer('tool_version').notNull(),
    idempotencyMode: text('idempotency_mode').notNull(),
    args: jsonb().notNull(),
    argsHash: text('args_hash').notNull(),
    snapshotHash: text('snapshot_hash').notNull(),
    approvalRequired: boolean('approval_required').notNull(),
    kind: text().notNull().default('approval'),
    status: text().notNull(),
    result: jsonb(),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    decision: text(),
    decisionByUserId: uuid('decision_by_user_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('ai_operations_step_occurrence').on(
      table.orgId,
      table.runId,
      table.stepId,
      table.callOccurrence,
    ),
    uniqueIndex('ai_operations_org_run_id').on(
      table.orgId,
      table.runId,
      table.id,
    ),
    index('ai_operations_run_status').on(
      table.orgId,
      table.runId,
      table.status,
      table.stepId,
      table.callOccurrence,
    ),
    index('ai_operations_expiry_idx')
      .on(table.expiresAt)
      .where(sql`status = 'awaiting_approval'`),
    foreignKey({
      name: 'ai_operations_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_operations_step_fk',
      columns: [table.orgId, table.runId, table.stepId],
      foreignColumns: [aiSteps.orgId, aiSteps.runId, aiSteps.id],
    }).onDelete('cascade'),
  ],
);

export const aiAttempts = app.table(
  'ai_attempts',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    runId: uuid('run_id').notNull(),
    stepId: uuid('step_id').notNull(),
    ordinal: integer().notNull(),
    modelId: text('model_id').notNull(),
    provider: text(),
    estimatorVersion: text('estimator_version').notNull(),
    estimatedInputTokens: integer('estimated_input_tokens').notNull(),
    reservedInputTokens: integer('reserved_input_tokens').notNull(),
    reservedOutputTokens: integer('reserved_output_tokens').notNull(),
    reportedInputTokens: integer('reported_input_tokens'),
    reportedOutputTokens: integer('reported_output_tokens'),
    cachedInputTokens: integer('cached_input_tokens'),
    reasoningOutputTokens: integer('reasoning_output_tokens'),
    costUsd: numeric('cost_usd'),
    generationId: text('generation_id'),
    fence: bigint({ mode: 'number' }).notNull(),
    active: boolean().notNull(),
    outcome: text(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    settledAt: timestamp('settled_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('ai_attempts_run_step_ordinal').on(
      table.runId,
      table.stepId,
      table.ordinal,
    ),
    uniqueIndex('ai_attempts_org_id_id').on(table.orgId, table.id),
    uniqueIndex('ai_attempts_org_run_id').on(
      table.orgId,
      table.runId,
      table.id,
    ),
    index('ai_attempts_run').on(
      table.orgId,
      table.runId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'ai_attempts_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_attempts_step_fk',
      columns: [table.orgId, table.runId, table.stepId],
      foreignColumns: [aiSteps.orgId, aiSteps.runId, aiSteps.id],
    }).onDelete('cascade'),
  ],
);

export const usageEvents = app.table('usage_events', {
  attemptId: uuid('attempt_id').primaryKey(),
  orgId: uuid('org_id').notNull(),
  actorUserId: uuid('actor_user_id').notNull(),
  runId: uuid('run_id').notNull(),
  stepId: uuid('step_id').notNull(),
  modelId: text('model_id').notNull(),
  requestedProvider: text('requested_provider').notNull(),
  observedProvider: text('observed_provider'),
  profileId: text('profile_id').notNull(),
  resolvedEffort: text('resolved_effort'),
  estimatedInputTokens: integer('estimated_input_tokens').notNull(),
  reservedInputTokens: integer('reserved_input_tokens').notNull(),
  reservedOutputTokens: integer('reserved_output_tokens').notNull(),
  estimatorVersion: text('estimator_version').notNull(),
  instructionVersion: text('instruction_version'),
  reportedInputTokens: integer('reported_input_tokens'),
  reportedOutputTokens: integer('reported_output_tokens'),
  cachedInputTokens: integer('cached_input_tokens'),
  reasoningOutputTokens: integer('reasoning_output_tokens'),
  costUsd: numeric('cost_usd'),
  reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
  reconciliationAttempts: integer('reconciliation_attempts').notNull(),
  reconciliationErrorCode: text('reconciliation_error_code'),
  reconciliationNextAttemptAt: timestamp('reconciliation_next_attempt_at', {
    withTimezone: true,
  }),
  generationId: text('generation_id'),
  outcome: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  settledAt: timestamp('settled_at', { withTimezone: true }),
});

export const organizationUsageQuotas = app.table('organization_usage_quotas', {
  orgId: uuid('org_id').primaryKey(),
  monthlyCreditLimit: numeric('monthly_credit_limit'),
  warningThresholdBasisPoints: integer(
    'warning_threshold_basis_points',
  ).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  updatedByUserId: uuid('updated_by_user_id').notNull(),
});

export const auditExportJobs = app.table('audit_export_jobs', {
  exportId: uuid('export_id').primaryKey(),
  scope: text().notNull(),
  orgId: uuid('org_id'),
  requesterUserId: uuid('requester_user_id').notNull(),
  requesterOrgId: uuid('requester_org_id').notNull(),
  status: text().notNull(),
  filterSnapshot: jsonb('filter_snapshot').notNull(),
  objectKey: text('object_key'),
  rowCount: integer('row_count'),
  byteCount: integer('byte_count'),
  errorCode: text('error_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
});

export const aiCheckpoints = app.table(
  'ai_checkpoints',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    runId: uuid('run_id').notNull(),
    stepId: uuid('step_id').notNull(),
    attemptId: uuid('attempt_id').notNull(),
    fence: bigint({ mode: 'number' }).notNull(),
    text: text().notNull(),
    reasoningSummary: text('reasoning_summary'),
    reasoningDurationMs: integer('reasoning_duration_ms'),
    streamGeneration: bigint('stream_generation', { mode: 'number' }).notNull(),
    streamEventId: text('stream_event_id'),
    streamRevision: integer('stream_revision').notNull(),
    streamResumable: boolean('stream_resumable').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('ai_checkpoints_step_fence').on(table.stepId, table.fence),
    foreignKey({
      name: 'ai_checkpoints_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_checkpoints_step_fk',
      columns: [table.orgId, table.runId, table.stepId],
      foreignColumns: [aiSteps.orgId, aiSteps.runId, aiSteps.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'ai_checkpoints_attempt_fk',
      columns: [table.orgId, table.runId, table.attemptId],
      foreignColumns: [aiAttempts.orgId, aiAttempts.runId, aiAttempts.id],
    }).onDelete('cascade'),
  ],
);

export const aiEngineCapacity = ops.table('ai_engine_capacity', {
  singleton: boolean().primaryKey(),
  maxActive: integer('max_active').notNull(),
  maxActivePerOrg: integer('max_active_per_org').notNull(),
  terminalSlots: integer('terminal_slots').notNull(),
  maxLen: integer('max_len').notNull(),
  eventBytes: integer('event_bytes').notNull(),
  slotBytes: integer('slot_bytes').notNull(),
  memoryBudgetBytes: bigint('memory_budget_bytes', {
    mode: 'number',
  }).notNull(),
  configFingerprint: text('config_fingerprint').notNull(),
  configuredAt: timestamp('configured_at', { withTimezone: true }).notNull(),
});

export const aiRunSlots = ops.table(
  'ai_run_slots',
  {
    runId: uuid('run_id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    admittedAt: timestamp('admitted_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'ai_run_slots_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
  ],
);

export const chats = app.table(
  'chats',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    title: text().notNull(),
    titleSource: text('title_source').notNull(),
    titleVersion: integer('title_version').notNull(),
    viewedLeafId: uuid('viewed_leaf_id'),
    activeAnswerRunId: uuid('active_answer_run_id'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    lastActivityAt: timestamp('last_activity_at', {
      withTimezone: true,
    }).notNull(),
    projectId: uuid('project_id'),
  },
  (table) => [
    uniqueIndex('chats_org_id_id').on(table.orgId, table.id),
    index('chats_owner_activity').on(
      table.orgId,
      table.ownerUserId,
      table.lastActivityAt,
      table.id,
    ),
    index('chats_org_project').on(
      table.orgId,
      table.projectId,
      table.lastActivityAt,
      table.id,
    ),
    foreignKey({
      name: 'chats_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('set null'),
  ],
);

export const chatRuns = app.table(
  'chat_runs',
  {
    orgId: uuid('org_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    runId: uuid('run_id').notNull(),
    kind: text().notNull(),
    titleVersion: integer('title_version'),
    sourceAnswerRunId: uuid('source_answer_run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('chat_runs_org_chat_run').on(
      table.orgId,
      table.chatId,
      table.runId,
    ),
    uniqueIndex('chat_runs_org_run').on(table.orgId, table.runId),
    foreignKey({
      name: 'chat_runs_chat_fk',
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_runs_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_runs_source_answer_fk',
      columns: [table.orgId, table.sourceAnswerRunId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
  ],
);

export const chatMessages = app.table(
  'chat_messages',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    parentMessageId: uuid('parent_message_id'),
    role: text().notNull(),
    userText: text('user_text'),
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`to_tsvector('english',coalesce(user_text,''))`,
    ),
    effort: text(),
    runId: uuid('run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('chat_messages_org_chat_id').on(
      table.orgId,
      table.chatId,
      table.id,
    ),
    uniqueIndex('chat_messages_org_run').on(table.orgId, table.runId),
    uniqueIndex('chat_messages_org_id_id_key').on(table.orgId, table.id),
    index('chat_messages_tree').on(
      table.orgId,
      table.chatId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: 'chat_messages_chat_fk',
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_messages_parent_fk',
      columns: [table.orgId, table.chatId, table.parentMessageId],
      foreignColumns: [table.orgId, table.chatId, table.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'chat_messages_run_fk',
      columns: [table.orgId, table.chatId, table.runId],
      foreignColumns: [chatRuns.orgId, chatRuns.chatId, chatRuns.runId],
    }).onDelete('cascade'),
  ],
);

export const messageCitations = app.table(
  'message_citations',
  {
    orgId: uuid('org_id').notNull(),
    messageId: uuid('message_id').notNull(),
    citationSeq: integer('citation_seq').notNull(),
    documentVersionId: uuid('document_version_id').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    quote: text().notNull(),
    charOffset: integer('char_offset').notNull(),
    status: text().notNull(),
    tier: integer(),
    ocrLowConfidence: boolean('ocr_low_confidence').notNull(),
    anchor: jsonb('anchor'),
    documentId: uuid('document_id'),
    projectId: uuid('project_id'),
    documentTitle: text('document_title'),
    verifiedAt: timestamp('verified_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.orgId, table.messageId, table.citationSeq],
    }),
    index('message_citations_chunk_lookup').on(
      table.orgId,
      table.documentVersionId,
      table.chunkIndex,
    ),
    foreignKey({
      name: 'message_citations_message_fk',
      columns: [table.orgId, table.messageId],
      foreignColumns: [chatMessages.orgId, chatMessages.id],
    }).onDelete('cascade'),
  ],
);

export const messageSearchActivity = app.table(
  'message_search_activity',
  {
    orgId: uuid('org_id').notNull(),
    messageId: uuid('message_id').notNull(),
    activitySeq: integer('activity_seq').notNull(),
    operationId: uuid('operation_id').notNull(),
    scopeLabel: text('scope_label').notNull(),
    matchCount: integer('match_count').notNull(),
    coverage: jsonb('coverage'),
    armStats: jsonb('arm_stats').notNull(),
    errorCategory: text('error_category'),
    queryText: text('query_text'),
    interpretation: jsonb('interpretation'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.orgId, table.messageId, table.activitySeq],
    }),
    foreignKey({
      name: 'message_search_activity_message_fk',
      columns: [table.orgId, table.messageId],
      foreignColumns: [chatMessages.orgId, chatMessages.id],
    }).onDelete('cascade'),
  ],
);

export const chatCreateRequests = app.table(
  'chat_create_requests',
  {
    orgId: uuid('org_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    requestId: uuid('request_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    userMessageId: uuid('user_message_id').notNull(),
    assistantMessageId: uuid('assistant_message_id').notNull(),
    projectId: uuid('project_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.orgId, table.ownerUserId, table.requestId],
    }),
  ],
);

export const projects = app.table(
  'projects',
  {
    id: uuid().primaryKey(),
    orgId: uuid('org_id').notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    name: text().notNull(),
    matterNumber: text('matter_number'),
    practiceArea: text('practice_area'),
    memberCount: integer('member_count').notNull(),
    chatCount: integer('chat_count').notNull(),
    lastActivityAt: timestamp('last_activity_at', {
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('projects_org_id_id').on(table.orgId, table.id),
    index('projects_org_activity').on(
      table.orgId,
      table.lastActivityAt,
      table.id,
    ),
    index('projects_org_name').on(table.orgId, table.name, table.id),
  ],
);

export const projectMembers = app.table(
  'project_members',
  {
    orgId: uuid('org_id').notNull(),
    projectId: uuid('project_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.projectId, table.userId] }),
    index('project_members_user').on(table.orgId, table.userId),
    foreignKey({
      name: 'project_members_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
  ],
);

export const projectDenies = app.table(
  'project_denies',
  {
    orgId: uuid('org_id').notNull(),
    projectId: uuid('project_id').notNull(),
    userId: uuid('user_id').notNull(),
    setByUserId: uuid('set_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.projectId, table.userId] }),
    foreignKey({
      name: 'project_denies_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
  ],
);

export const projectInstructions = app.table(
  'project_instructions',
  {
    orgId: uuid('org_id').notNull(),
    projectId: uuid('project_id').notNull(),
    text: text('text').notNull(),
    updatedByUserId: uuid('updated_by_user_id').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.projectId] }),
    foreignKey({
      name: 'project_instructions_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
  ],
);

export const chatShares = app.table(
  'chat_shares',
  {
    orgId: uuid('org_id').notNull(),
    chatId: uuid('chat_id').notNull(),
    userId: uuid('user_id').notNull(),
    grantedByUserId: uuid('granted_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.chatId, table.userId] }),
    index('chat_shares_user').on(
      table.orgId,
      table.userId,
      table.createdAt,
      table.chatId,
    ),
    foreignKey({
      name: 'chat_shares_chat_fk',
      columns: [table.orgId, table.chatId],
      foreignColumns: [chats.orgId, chats.id],
    }).onDelete('cascade'),
  ],
);

export const memoryItems = app.table(
  'memory_items',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull().defaultRandom(),
    scope: text().notNull(),
    userId: uuid('user_id'),
    projectId: uuid('project_id'),
    content: text().notNull(),
    source: text().notNull(),
    sourceChatId: uuid('source_chat_id'),
    createdBy: uuid('created_by').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    index('memory_items_user_newest')
      .on(table.orgId, table.userId, table.updatedAt.desc())
      .where(sql`scope = 'user'`),
    index('memory_items_project_newest')
      .on(table.orgId, table.projectId, table.updatedAt.desc())
      .where(sql`scope = 'project'`),
    foreignKey({
      name: 'memory_items_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
  ],
);

export const memorySettings = app.table(
  'memory_settings',
  {
    orgId: uuid('org_id').notNull(),
    scope: text().notNull(),
    userId: uuid('user_id'),
    projectId: uuid('project_id'),
    enabled: boolean().notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    unique('memory_settings_scope_key')
      .on(table.orgId, table.scope, table.userId, table.projectId)
      .nullsNotDistinct(),
    foreignKey({
      name: 'memory_settings_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
  ],
);

const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

export const deletionLedger = ops.table(
  'deletion_ledger',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    resourceType: text('resource_type').notNull().default('document'),
    resourceId: uuid('resource_id').notNull(),
    documentId: uuid('document_id'),
    documentVersionIds: jsonb('document_version_ids').notNull(),
    objectKeys: jsonb('object_keys').notNull(),
    streamKeys: jsonb('stream_keys').notNull(),
    cacheKeys: jsonb('cache_keys').notNull(),
    actorUserId: uuid('actor_user_id').notNull(),
    cause: text().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.id] })],
);

export const organizationRetentionPolicies = app.table(
  'organization_retention_policies',
  {
    orgId: uuid('org_id').primaryKey(),
    conversationsRetentionDays: integer('conversations_retention_days'),
    documentsRetentionDays: integer('documents_retention_days'),
    aiResultsRetentionDays: integer('ai_results_retention_days'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    updatedByUserId: uuid('updated_by_user_id'),
  },
);

export const legalHolds = app.table(
  'legal_holds',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    setByUserId: uuid('set_by_user_id').notNull(),
    setAt: timestamp('set_at', { withTimezone: true }).notNull(),
    liftedByUserId: uuid('lifted_by_user_id'),
    liftedAt: timestamp('lifted_at', { withTimezone: true }),
    basisNote: text('basis_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.id] })],
);

export const retentionWarningBatches = app.table(
  'retention_warning_batches',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    status: text().notNull(),
    warnedAt: timestamp('warned_at', { withTimezone: true }).notNull(),
    deleteAfter: timestamp('delete_after', { withTimezone: true }).notNull(),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    itemCount: integer('item_count').notNull(),
    heldCount: integer('held_count').notNull(),
    failedCount: integer('failed_count').notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.id] })],
);

export const retentionWarningItems = app.table(
  'retention_warning_items',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    batchId: uuid('batch_id').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    status: text().notNull(),
    deleteAfter: timestamp('delete_after', { withTimezone: true }).notNull(),
    heldLegalHoldId: uuid('held_legal_hold_id'),
    failureCode: text('failure_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.id] })],
);

export const lifecycleDeletionWork = app.table(
  'lifecycle_deletion_work',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    basis: text().notNull(),
    actorUserId: uuid('actor_user_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text().notNull(),
    objectKeys: jsonb('object_keys').notNull(),
    streamKeys: jsonb('stream_keys').notNull(),
    cacheKeys: jsonb('cache_keys').notNull(),
    errorCode: text('error_code'),
    attempts: integer().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.orgId, table.id] })],
);

export const personalExportJobs = app.table('personal_export_jobs', {
  id: uuid().primaryKey(),
  userId: uuid('user_id').notNull(),
  storageOrgId: uuid('storage_org_id').notNull(),
  status: text().notNull(),
  objectKey: text('object_key'),
  fileCount: integer('file_count'),
  byteCount: integer('byte_count'),
  errorCode: text('error_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
});

export const folders = app.table(
  'folders',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    projectId: uuid('project_id'),
    libraryScope: text('library_scope'),
    libraryKind: text('library_kind'),
    libraryOwnerUserId: uuid('library_owner_user_id'),
    parentId: uuid('parent_id'),
    name: text().notNull(),
    createdByUserId: uuid('created_by_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    index('folders_parent').on(table.orgId, table.parentId, table.id),
    foreignKey({
      name: 'folders_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'folders_parent_fk',
      columns: [table.orgId, table.parentId],
      foreignColumns: [table.orgId, table.id],
    }).onDelete('restrict'),
  ],
);

export const documents = app.table(
  'documents',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    projectId: uuid('project_id'),
    libraryScope: text('library_scope'),
    libraryKind: text('library_kind'),
    libraryOwnerUserId: uuid('library_owner_user_id'),
    folderId: uuid('folder_id'),
    uploadedByUserId: uuid('uploaded_by_user_id').notNull(),
    displayName: text('display_name').notNull(),
    currentVersionId: uuid('current_version_id'),
    versionCount: integer('version_count').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    index('documents_project_name').on(table.orgId, table.projectId),
    foreignKey({
      name: 'documents_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'documents_folder_fk',
      columns: [table.orgId, table.folderId],
      foreignColumns: [folders.orgId, folders.id],
    }).onDelete('restrict'),
  ],
);

export const documentVersions = app.table(
  'document_versions',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    documentId: uuid('document_id').notNull(),
    versionNumber: integer('version_number').notNull(),
    originalFileName: text('original_file_name').notNull(),
    mediaType: text('media_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    sha256: bytea('sha256').notNull(),
    objectKey: text('object_key'),
    status: text('status').notNull().default('uploaded'),
    stage: text('stage'),
    reasonCode: text('reason_code'),
    pageCount: integer('page_count'),
    lowTextPages: jsonb('low_text_pages').notNull().default([]),
    language: text('language'),
    ocrState: text('ocr_state').notNull().default('not_needed'),
    ocrPagesDone: integer('ocr_pages_done'),
    ocrPagesTotal: integer('ocr_pages_total'),
    ocrPageLimitTotal: integer('ocr_page_limit_total'),
    ocrFailureReason: text('ocr_failure_reason'),
    ocrAttempts: integer('ocr_attempts'),
    ocrArtifactObjectId: uuid('ocr_artifact_object_id'),
    convertedPdfObjectId: uuid('converted_pdf_object_id'),
    processingMetadata: jsonb('processing_metadata').notNull().default({}),
    previewState: text('preview_state').notNull().default('not_needed'),
    previewFailureReason: text('preview_failure_reason'),
    previewRenditionObjectId: uuid('preview_rendition_object_id'),
    previewAttempts: integer('preview_attempts'),
    processingAttempts: integer('processing_attempts').notNull().default(0),
    processingClaimedAt: timestamp('processing_claimed_at', {
      withTimezone: true,
    }),
    processingClaimToken: uuid('processing_claim_token'),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id').notNull(),
    origin: text('origin').notNull().default('upload'),
    parentVersionId: uuid('parent_version_id'),
    branchLabel: text('branch_label'),
    editorQuarantineObjectKey: text('editor_quarantine_object_key'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    index('document_versions_reconcile').on(
      table.orgId,
      table.status,
      table.id,
    ),
    foreignKey({
      name: 'document_versions_document_fk',
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'document_versions_parent_fk',
      columns: [table.orgId, table.parentVersionId],
      foreignColumns: [table.orgId, table.id],
    }),
  ],
);

export const documentWorkingDrafts = app.table(
  'document_working_drafts',
  {
    orgId: uuid('org_id').notNull(),
    documentId: uuid('document_id').notNull(),
    userId: uuid('user_id').notNull(),
    baseVersionId: uuid('base_version_id').notNull(),
    objectKey: text('object_key').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    sha256: bytea('sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.documentId, table.userId] }),
    index('document_working_drafts_document').on(
      table.orgId,
      table.documentId,
      table.updatedAt,
    ),
    foreignKey({
      name: 'document_working_drafts_document_fk',
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'document_working_drafts_base_version_fk',
      columns: [table.orgId, table.baseVersionId],
      foreignColumns: [documentVersions.orgId, documentVersions.id],
    }).onDelete('restrict'),
  ],
);

export const documentEditorLocks = app.table(
  'document_editor_locks',
  {
    orgId: uuid('org_id').notNull(),
    documentId: uuid('document_id').notNull(),
    holderUserId: uuid('holder_user_id').notNull(),
    leaseToken: uuid('lease_token').notNull(),
    acquiredAt: timestamp('acquired_at', { withTimezone: true }).notNull(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.documentId] }),
    index('document_editor_locks_expiry').on(table.orgId, table.expiresAt),
    foreignKey({
      name: 'document_editor_locks_document_fk',
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }).onDelete('cascade'),
  ],
);

export const documentEdits = app.table(
  'document_edits',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    documentId: uuid('document_id').notNull(),
    sourceVersionId: uuid('source_version_id').notNull(),
    resultVersionId: uuid('result_version_id'),
    runId: uuid('run_id').notNull(),
    revisionAnchor: jsonb('revision_anchor').notNull(),
    status: text('status').notNull().default('pending'),
    reasonSummary: text('reason_summary'),
    decidedByUserId: uuid('decided_by_user_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    index('document_edits_document_status').on(
      table.orgId,
      table.documentId,
      table.status,
      table.createdAt,
    ),
    index('document_edits_run').on(table.orgId, table.runId, table.createdAt),
    foreignKey({
      name: 'document_edits_document_fk',
      columns: [table.orgId, table.documentId],
      foreignColumns: [documents.orgId, documents.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'document_edits_source_version_fk',
      columns: [table.orgId, table.sourceVersionId],
      foreignColumns: [documentVersions.orgId, documentVersions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'document_edits_result_version_fk',
      columns: [table.orgId, table.resultVersionId],
      foreignColumns: [documentVersions.orgId, documentVersions.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'document_edits_run_fk',
      columns: [table.orgId, table.runId],
      foreignColumns: [aiRuns.orgId, aiRuns.id],
    }).onDelete('cascade'),
  ],
);

export const documentVersionOcrPages = app.table(
  'document_version_ocr_pages',
  {
    orgId: uuid('org_id').notNull(),
    versionId: uuid('version_id').notNull(),
    pageNo: integer('page_no').notNull(),
    outcome: text('outcome').notNull(),
    confidence: integer('confidence'),
  },
  (table) => [
    primaryKey({ columns: [table.versionId, table.pageNo] }),
    foreignKey({
      name: 'document_version_ocr_pages_version_fk',
      columns: [table.orgId, table.versionId],
      foreignColumns: [documentVersions.orgId, documentVersions.id],
    }).onDelete('cascade'),
  ],
);

export const documentChunks = app.table(
  'document_chunks',
  {
    orgId: uuid('org_id').notNull(),
    documentVersionId: uuid('document_version_id').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    text: text().notNull(),
    searchConfig: text('search_config').notNull().default('english'),
    searchVector: tsvector('search_vector').notNull(),
    anchor: jsonb('anchor').notNull(),
    pageNo: integer('page_no'),
    ocrLowConfidence: boolean('ocr_low_confidence').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.orgId, table.documentVersionId, table.chunkIndex],
    }),
    foreignKey({
      name: 'document_chunks_version_fk',
      columns: [table.orgId, table.documentVersionId],
      foreignColumns: [documentVersions.orgId, documentVersions.id],
    }).onDelete('cascade'),
  ],
);

export const documentUploadSessions = app.table(
  'document_upload_sessions',
  {
    orgId: uuid('org_id').notNull(),
    id: uuid().notNull(),
    projectId: uuid('project_id'),
    libraryScope: text('library_scope'),
    libraryKind: text('library_kind'),
    libraryOwnerUserId: uuid('library_owner_user_id'),
    folderId: uuid('folder_id'),
    ownerUserId: uuid('owner_user_id').notNull(),
    state: text('state').notNull().default('open'),
    fileCount: integer('file_count').notNull().default(0),
    totalBytes: bigint('total_bytes', { mode: 'bigint' }).notNull().default(0n),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.id] }),
    foreignKey({
      name: 'upload_sessions_project_fk',
      columns: [table.orgId, table.projectId],
      foreignColumns: [projects.orgId, projects.id],
    }).onDelete('cascade'),
    // 0078 drops the folder foreign key deliberately: in-flight sessions
    // are ephemeral rows that must never block a folder hard-delete. They
    // survive a cascade with the reference dangling, and the completion
    // transaction revalidates folder liveness and refuses.
  ],
);

export const documentUploadSessionFiles = app.table(
  'document_upload_session_files',
  {
    orgId: uuid('org_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    id: uuid().notNull(),
    declaredName: text('declared_name').notNull(),
    mediaType: text('media_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    sha256: bytea('sha256').notNull(),
    relativePath: text('relative_path'),
    targetDocumentId: uuid('target_document_id'),
    state: text('state').notNull().default('pending'),
    refusalReason: text('refusal_reason'),
    quarantineObjectKey: text('quarantine_object_key'),
    resultingDocumentId: uuid('resulting_document_id'),
    resultingVersionId: uuid('resulting_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.orgId, table.sessionId, table.id] }),
    foreignKey({
      name: 'upload_session_files_session_fk',
      columns: [table.orgId, table.sessionId],
      foreignColumns: [documentUploadSessions.orgId, documentUploadSessions.id],
    }).onDelete('cascade'),
  ],
);

export const organizationKeys = app.table('organization_keys', {
  orgId: uuid('org_id').primaryKey(),
  dekId: uuid('dek_id').notNull(),
  kekKid: text('kek_kid').notNull(),
  wrappedDek: bytea('wrapped_dek').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
});
