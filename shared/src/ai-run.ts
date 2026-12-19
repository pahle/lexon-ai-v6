import { z } from 'zod';
import { ChatWorkflowAppliedDataSchema } from './workflows.js';
import {
  ChatArtifactDataSchema,
  CitationLocationSchema,
} from './chat-parity.js';

export const RunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_approval',
  'completed',
  'failed',
  'cancelling',
  'cancelled',
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const RunErrorCodeSchema = z.enum([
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
  // C2 A22: first-output or inter-output model deadline exceeded.
  'AI_MODEL_TIMEOUT',
  'AI_INTERNAL',
]);
export type RunErrorCode = z.infer<typeof RunErrorCodeSchema>;

export const OperationStatusSchema = z.enum([
  'pending',
  'awaiting_approval',
  'approved',
  'rejected',
  'answered',
  'dismissed',
  'expired',
  'completed',
  'failed',
  'outcome_unknown',
]);
export type OperationStatus = z.infer<typeof OperationStatusSchema>;

export const OperationKindSchema = z.enum(['approval', 'question']);
export type OperationKind = z.infer<typeof OperationKindSchema>;

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

// The wire operation summary: `input` is the verbatim args the snapshot hash
// binds, `display` carries server-stamped informational fields that are not
// hash-bound, and `output` is the stored result for decided ops. Under the
// event-byte cap emitters drop `input`/`display`/`output` and keep the
// ids/status/hash core; the client fetches the tree for the rest.
export const ChatOperationSnapshotSchema = z.strictObject({
  operationId: z.uuid(),
  kind: OperationKindSchema,
  status: OperationStatusSchema,
  approvalRequired: z.boolean(),
  snapshotHash: sha256Hex,
  expiresAt: z.iso.datetime().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  toolName: z.string().trim().min(1).max(256),
  input: z.record(z.string(), z.unknown()).optional(),
  display: z.record(z.string(), z.unknown()).optional(),
  output: z.unknown().optional(),
});
export type ChatOperationSnapshot = z.infer<typeof ChatOperationSnapshotSchema>;

const identifier = z.string().trim().min(1);
const sdkPartId = z.string().min(1).max(256);

export const ChatCitationDataSchema = z.strictObject({
  citationId: z.string().min(1).max(256),
  chunkRef: z.strictObject({
    documentVersionId: z.uuid(),
    chunkIndex: z.number().int().nonnegative().safe(),
  }),
  quote: z.string().max(240),
  status: z.enum(['verified', 'unverified']),
  tier: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(3),
    z.literal(4),
    z.null(),
  ]),
  ocrLowConfidence: z.boolean(),
  anchor: z.record(z.string(), z.unknown()).nullable(),
  // C2 A11: normalized pdf/docx/xlsx location; absent on legacy rows, where
  // clients fall back to normalizeCitationAnchor(anchor).
  location: CitationLocationSchema.nullable().optional(),
  position: z.number().int().nonnegative().safe(),
  // Citation metadata is document metadata (LEX-ARC-001 §F8/S5): the popover
  // needs the document identity and title for every reader who can see the
  // chat, independently of whether that reader may open the underlying file.
  // Optional only so pre-existing fixture rows and intermediate stream states
  // remain decodable; newly emitted server citations always populate it.
  document: z
    .strictObject({
      documentId: z.uuid(),
      projectId: z.uuid().nullable(),
      title: z.string().min(1).max(500),
    })
    .optional(),
});
export type ChatCitationData = z.infer<typeof ChatCitationDataSchema>;

export const ChatSearchQueryInterpretationSchema = z.strictObject({
  keywordCount: z.number().int().nonnegative().safe(),
  articleReferenceCount: z.number().int().nonnegative().safe(),
  expansions: z
    .array(
      z.strictObject({
        source: z.string().min(1).max(1000),
        abbreviation: z.string().min(1).max(200),
        expansion: z.string().min(1).max(500),
      }),
    )
    .max(4),
  truncatedExpansions: z.number().int().nonnegative().safe(),
});
export type ChatSearchQueryInterpretation = z.infer<
  typeof ChatSearchQueryInterpretationSchema
>;

export const ChatSearchActivityDataSchema = z.strictObject({
  operationId: z.uuid(),
  scopeLabel: z.enum([
    'all_accessible',
    'matter',
    'personal_library',
    'firm_library',
    'document',
  ]),
  matchCount: z.number().int().nonnegative().safe(),
  coverage: z.record(z.string(), z.unknown()).nullable(),
  armStats: z.record(z.string(), z.number().int().nonnegative().safe()),
  errorCategory: z.enum(['invalid_input', 'timeout', 'unavailable']).nullable(),
  // The retrieval query is the searcher-visible query receipt permitted by
  // F8/S5. It is never raw SQL and never retrieved chunk content; error rows
  // carry null so failure paths do not retain unnecessary text.
  queryText: z.string().min(1).max(1000).nullable(),
  interpretation: ChatSearchQueryInterpretationSchema.nullable(),
});
export type ChatSearchActivityData = z.infer<
  typeof ChatSearchActivityDataSchema
>;

// F11 S8: web research activity wire shapes. Query and URL are conversation
// content — they may flow on the owning client's stream and into run-history
// persistence, but NEVER into logs/traces/metrics/error reports (the owner's
// STOP (a) adjudicated boundary).
export const WebSearchActivityDataSchema = z.strictObject({
  operationId: z.uuid(),
  v: z.literal(1),
  query: z.string().min(1).max(400),
  results: z.array(
    z.strictObject({ url: z.string().max(2048), title: z.string().max(500) }),
  ),
  errorKind: z.string().max(80).nullable(),
  state: z.enum(['started', 'done', 'error']),
});
export type WebSearchActivityData = z.infer<typeof WebSearchActivityDataSchema>;

// F21 S5: skill tool activity wire shapes. Skill names and reference paths
// are what the model already sees in the tool call — never body content, and
// never observability-bound beyond the owning client's stream.
export const SkillLoadActivityDataSchema = z.strictObject({
  operationId: z.uuid(),
  v: z.literal(1),
  skillName: z.string().min(1).max(64),
  scope: z.enum(['built_in', 'organization', 'personal']).nullable(),
  errorKind: z.string().max(80).nullable(),
  state: z.enum(['started', 'done', 'error']),
});
export type SkillLoadActivityData = z.infer<typeof SkillLoadActivityDataSchema>;

export const SkillReferenceActivityDataSchema = z.strictObject({
  operationId: z.uuid(),
  v: z.literal(1),
  skillName: z.string().min(1).max(64),
  path: z.string().min(1).max(200),
  errorKind: z.string().max(80).nullable(),
  state: z.enum(['started', 'done', 'error']),
});
export type SkillReferenceActivityData = z.infer<
  typeof SkillReferenceActivityDataSchema
>;

export const WebReadActivityDataSchema = z.strictObject({
  operationId: z.uuid(),
  v: z.literal(1),
  url: z.string().max(2048),
  finalUrl: z.string().max(2048).nullable(),
  // Extracted page title (owner-ruled wire extension for the r25 read-pill
  // fidelity) — additive within v1: defaulted so pre-title persisted payloads
  // still validate, null on started/error and untitled pages.
  title: z.string().max(500).nullable().default(null),
  errorKind: z.string().max(80).nullable(),
  state: z.enum(['started', 'done', 'error']),
});
export type WebReadActivityData = z.infer<typeof WebReadActivityDataSchema>;

// F12 §10: high-frequency subagent frames carry only bounded status metadata
// and allowlisted user-safe activity labels. Task text, returned briefs,
// retrieval content, tool arguments/results, and document/page content are
// deliberately absent from the live frame shape.
export const SubagentActivityLabelSchema = z.enum([
  'Starting',
  'Searching documents…',
  'Reading documents…',
  'Searching the web…',
  'Reading a page…',
  'Writing brief…',
  'Completed',
  'Stopped at its limit',
  "Couldn't finish",
  'Stopped',
]);
export const SubagentStreamDataSchema = z.strictObject({
  v: z.literal(1),
  delegationId: z.uuid(),
  operationId: z.uuid(),
  childRunId: z.uuid().optional(),
  parentRunId: z.uuid(),
  title: z.string().min(1).max(80),
  effort: z.enum(['quick', 'standard', 'deep']),
  model: z.string().max(160).optional(),
  status: z.enum([
    'queued',
    'running',
    'completed',
    'incomplete',
    'failed',
    'cancelled',
    'refused',
  ]),
  activity: SubagentActivityLabelSchema.nullable(),
  stepCount: z.number().int().nonnegative().safe(),
  startedAt: z.iso.datetime().optional(),
  completedAt: z.iso.datetime().optional(),
  outcomeSummary: z.string().max(500).nullable().optional(),
});
export type SubagentStreamData = z.infer<typeof SubagentStreamDataSchema>;

/** Canonical persisted delegation projection attached to an assistant
 * message. Unlike high-frequency live frames this may carry the validated
 * task and bounded returned brief for expansion after reload. */
export const SubagentMessageActivityDataSchema = z.strictObject({
  v: z.literal(1),
  delegationId: z.uuid(),
  operationId: z.uuid(),
  childRunId: z.uuid().nullable(),
  parentRunId: z.uuid(),
  title: z.string().min(1).max(80),
  effort: z.enum(['quick', 'standard', 'deep']),
  model: z.string().max(160).nullable(),
  status: z.enum([
    'queued',
    'running',
    'completed',
    'incomplete',
    'failed',
    'cancelled',
    'refused',
  ]),
  activity: SubagentActivityLabelSchema.nullable(),
  stepCount: z.number().int().nonnegative().safe(),
  durationMs: z.number().int().nonnegative().safe().nullable(),
  outcomeSummary: z.string().max(500).nullable(),
  activitySummary: z.string().max(500).nullable().optional(),
  task: z.string().max(4000),
  brief: z.string().max(12_000),
  documentIds: z.array(z.uuid()).max(32).nullable(),
  // C2 #39: the delegation this one continued, when any.
  continuedFromDelegationId: z.uuid().nullable().optional(),
});
export type SubagentMessageActivityData = z.infer<
  typeof SubagentMessageActivityDataSchema
>;

const sequence = z.number().int().positive();
const version = z.number().int().positive();
const tenantContext = z.strictObject({ orgId: z.uuid(), userId: z.uuid() });

const runJob = z.strictObject({
  version: z.literal(1),
  type: z.enum(['run.start.v1', 'run.advance.v1', 'run.resume.v1']),
  runId: z.uuid(),
  sequence,
  expectedVersion: version,
  ctx: tenantContext,
});

export const RunJobSchema = z.discriminatedUnion('type', [
  runJob.extend({ type: z.literal('run.start.v1') }),
  runJob.extend({ type: z.literal('run.advance.v1') }),
  runJob.extend({ type: z.literal('run.resume.v1') }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('platform.noop.v1'),
    ctx: z.strictObject({ orgId: z.uuid(), userId: z.uuid().optional() }),
    payload: z.strictObject({ probeId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('chat.title.v1'),
    ctx: tenantContext,
    payload: z.strictObject({ chatId: z.uuid(), runId: z.uuid() }),
  }),
  z.strictObject({
    outboxId: z.uuid(),
    type: z.literal('chat.cleanup.v1'),
    ctx: tenantContext,
    payload: z.strictObject({ chatId: z.uuid() }),
  }),
  // BullMQ-scheduled sweep (upsertJobScheduler): no outbox id and no tenant
  // ctx — the sweep discovers expiring operations cross-tenant per candidate.
  z.strictObject({
    type: z.literal('ai.operation-expiry.v1'),
    data: z.strictObject({}),
  }),
]);
export type RunJob = z.infer<typeof RunJobSchema>;

const eventBase = { version: z.literal(1), runId: z.uuid() };
const RunStreamEventV1Schema = z.discriminatedUnion('type', [
  z.strictObject({
    ...eventBase,
    type: z.literal('start'),
    messageId: z.uuid(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('status'),
    status: RunStatusSchema,
  }),
  z.strictObject({ ...eventBase, type: z.literal('reset'), sequence }),
  z.strictObject({
    ...eventBase,
    type: z.literal('approval-required'),
    operationId: z.uuid(),
    // The kind selects the panel; the cap-fallback sends {operationId, kind}
    // only (old stored events carry neither).
    kind: z.literal('approval').optional(),
    operation: ChatOperationSnapshotSchema.extend({
      kind: z.literal('approval'),
    }).optional(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('question-required'),
    operationId: z.uuid(),
    kind: z.literal('question').optional(),
    operation: ChatOperationSnapshotSchema.extend({
      kind: z.literal('question'),
    }).optional(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('operation-status'),
    operationId: z.uuid(),
    status: OperationStatusSchema,
  }),
  z.strictObject({ ...eventBase, type: z.literal('finish') }),
  z.strictObject({
    ...eventBase,
    type: z.literal('error'),
    code: RunErrorCodeSchema,
  }),
  z.strictObject({ ...eventBase, type: z.literal('start-step') }),
  z.strictObject({ ...eventBase, type: z.literal('finish-step') }),
  z.strictObject({ ...eventBase, type: z.literal('reset-step') }),
  z.strictObject({
    ...eventBase,
    type: z.literal('text-start'),
    id: sdkPartId,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('text-delta'),
    id: sdkPartId,
    delta: z.string(),
  }),
  z.strictObject({ ...eventBase, type: z.literal('text-end'), id: sdkPartId }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-input-start'),
    toolCallId: sdkPartId,
    toolName: identifier,
    inputEncoding: z.enum(['json', 'text']).optional(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-input-delta'),
    toolCallId: sdkPartId,
    inputTextDelta: z.string(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-input-available'),
    toolCallId: sdkPartId,
    toolName: identifier,
    operationId: z.uuid().optional(),
    input: z.record(z.string(), z.unknown()).optional(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-approval-request'),
    toolCallId: sdkPartId,
    approvalId: sdkPartId,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-approval-response'),
    approvalId: sdkPartId,
    approved: z.boolean(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-output-available'),
    toolCallId: sdkPartId,
    operationId: z.uuid().optional(),
    // Droppable under the §9 byte cap: the event keeps ids while the client
    // refetches the tree for the payload.
    output: z.unknown().optional(),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('tool-output-denied'),
    toolCallId: sdkPartId,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-citation'),
    id: sdkPartId,
    data: ChatCitationDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-search-activity'),
    id: sdkPartId,
    data: ChatSearchActivityDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-web-search'),
    id: sdkPartId,
    data: WebSearchActivityDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-web-read'),
    id: sdkPartId,
    data: WebReadActivityDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-skill-load'),
    id: sdkPartId,
    data: SkillLoadActivityDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-skill-reference'),
    id: sdkPartId,
    data: SkillReferenceActivityDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-workflow-applied'),
    id: sdkPartId,
    data: ChatWorkflowAppliedDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-subagent'),
    id: sdkPartId,
    data: SubagentStreamDataSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('data-artifact'),
    id: sdkPartId,
    data: ChatArtifactDataSchema,
  }),
]);
const runStreamEventV2Schema = z.discriminatedUnion('type', [
  z.strictObject({
    version: z.literal(2),
    type: z.literal('reasoning-start'),
    runId: z.uuid(),
    id: sdkPartId,
  }),
  z.strictObject({
    version: z.literal(2),
    type: z.literal('reasoning-delta'),
    runId: z.uuid(),
    id: sdkPartId,
    delta: z.string(),
  }),
  z.strictObject({
    version: z.literal(2),
    type: z.literal('reasoning-end'),
    runId: z.uuid(),
    id: sdkPartId,
    durationMs: z.number().int().nonnegative().safe().nullable(),
  }),
]);
export const RunStreamEventSchema = z.union([
  RunStreamEventV1Schema,
  runStreamEventV2Schema,
]);
export type RunStreamEvent = z.infer<typeof RunStreamEventSchema>;
