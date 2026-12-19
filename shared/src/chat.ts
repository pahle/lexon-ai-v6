import { ChatWorkflowAppliedDataSchema } from './workflows.js';
import { SKILL_KEY_PATTERN } from './skills.js';
import { z } from 'zod';
import {
  ChatCitationDataSchema,
  ChatOperationSnapshotSchema,
  ChatSearchActivityDataSchema,
  WebSearchActivityDataSchema,
  SkillLoadActivityDataSchema,
  SkillReferenceActivityDataSchema,
  WebReadActivityDataSchema,
  OperationStatusSchema,
  RunErrorCodeSchema,
  RunStatusSchema,
  SubagentMessageActivityDataSchema,
  SubagentStreamDataSchema,
} from './ai-run.js';
import type { ChatShareSummary, ShareAddInput } from './projects.js';
import { QuotaAdmissionSchema } from './usage-audit.js';
import { ComposerDocumentUploadsSchema } from './document-read-tools.js';
import {
  ChatArtifactDataSchema,
  ChatEffortSchema,
  ChatExcerptSchema,
  ChatExcerptsInputSchema,
  ChatMessageAttachmentSchema,
  ChatModelIdSchema,
  ChatRunMetadataSchema,
  ChatSettingsSchema,
} from './chat-parity.js';
// The operation summary schema lives beside the run stream events that carry
// it (ai-run.ts); re-export so both import paths keep working.
export { ChatOperationSnapshotSchema };
export type { ChatOperationSnapshot } from './ai-run.js';

const uuid = z.uuid();
const opaqueId = z.string().min(1).max(256);
const timestamp = z.iso.datetime();
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const ChatStreamRecoveryModeSchema = z.enum(['snapshot', 'incremental']);
export type ChatStreamRecoveryMode = z.infer<
  typeof ChatStreamRecoveryModeSchema
>;
export const CHAT_STREAM_RECOVERY_HEADER = 'x-lexon-stream-recovery';
export const CHAT_STREAM_RECOVERY_RESULT_HEADER =
  'x-lexon-stream-recovery-result';

const chatText = z
  .string()
  .refine((text) => text.trim().length > 0, {
    error: 'Text must not be blank',
  })
  .refine((text) => new TextEncoder().encode(text).byteLength <= 16_384, {
    error: 'Text must be at most 16,384 UTF-8 bytes',
  });

// C2 widened the effort ladder to low | medium | high | max (chat-parity.ts).
export { ChatEffortSchema };
export type { ChatEffort } from './chat-parity.js';

export const ChatFeedbackSchema = z.enum(['good', 'bad']).nullable();
export type ChatFeedback = z.infer<typeof ChatFeedbackSchema>;

const userMessageSchema = z.strictObject({
  id: uuid,
  role: z.literal('user'),
  parentId: uuid.nullable(),
  text: chatText,
  effort: ChatEffortSchema,
  // C2 #19/#20: immutable quoted excerpts; #23: version-pinned attachments.
  excerpts: z.array(ChatExcerptSchema).max(4).optional(),
  attachments: z.array(ChatMessageAttachmentSchema).max(16).optional(),
  createdAt: timestamp,
});

const assistantMessageSchema = z.strictObject({
  id: uuid,
  role: z.literal('assistant'),
  parentId: uuid,
  runId: uuid,
  // The idempotency key of the mutation that created this answer: the user
  // message id for send/edit, the client regenerate requestId for
  // regenerate. Lets a client whose mutation fetch died after the server
  // committed match (and cancel) the orphaned run. Optional in the contract
  // for pre-existing rows; the server always emits it.
  requestId: uuid.nullable().optional(),
  text: z.string(),
  status: RunStatusSchema,
  reasoningSummary: z.string().nullable(),
  reasoningDurationMs: z.number().int().nonnegative().safe().nullable(),
  feedback: ChatFeedbackSchema,
  operations: z.array(ChatOperationSnapshotSchema),
  citations: z.array(ChatCitationDataSchema).optional(),
  searchActivity: z.array(ChatSearchActivityDataSchema).optional(),
  webActivity: z
    .array(z.union([WebSearchActivityDataSchema, WebReadActivityDataSchema]))
    .optional(),
  skillActivity: z
    .array(
      z.union([SkillLoadActivityDataSchema, SkillReferenceActivityDataSchema]),
    )
    .optional(),
  workflowApplied: z.array(ChatWorkflowAppliedDataSchema).optional(),
  subagentActivity: z.array(SubagentMessageActivityDataSchema).optional(),
  // C2 #0–#5: generated artifact cards in answer order.
  artifacts: z.array(ChatArtifactDataSchema).max(20).optional(),
  // C2 #26–#28: the actual model/effort the run used.
  run: ChatRunMetadataSchema.optional(),
  createdAt: timestamp,
});

export const ChatMessageSchema = z.discriminatedUnion('role', [
  userMessageSchema,
  assistantMessageSchema,
]);
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ChatMutationResultSchema = z.strictObject({
  chatId: uuid,
  userMessageId: uuid,
  assistantMessageId: uuid,
  runId: uuid,
  quotaAdmission: QuotaAdmissionSchema.optional(),
});
export type ChatMutationResult = z.infer<typeof ChatMutationResultSchema>;

const chatTreeShape = {
  id: uuid,
  title: z.string().min(1).max(240),
  messages: z.array(ChatMessageSchema),
  viewedLeafId: uuid.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
} as const;

const chatTreeLinksRefinement = {
  check: (tree: { messages: ChatMessage[]; viewedLeafId: string | null }) => {
    const byId = new Map(tree.messages.map((message) => [message.id, message]));
    if (byId.size !== tree.messages.length) return false;
    for (const message of tree.messages) {
      if (message.parentId !== null && !byId.has(message.parentId))
        return false;
      if (message.role === 'user' && message.parentId !== null) {
        const parent = byId.get(message.parentId);
        if (!parent || parent.role !== 'assistant') return false;
      }
      if (message.role === 'assistant') {
        const parent = byId.get(message.parentId);
        if (!parent || parent.role !== 'user') return false;
      }
      const visited = new Set<string>();
      let cursor: ChatMessage | undefined = message;
      while (cursor && cursor.parentId !== null) {
        if (visited.has(cursor.id)) return false;
        visited.add(cursor.id);
        cursor = byId.get(cursor.parentId);
      }
      if (!cursor || cursor.role !== 'user') return false;
    }
    if (tree.messages.length === 0) return tree.viewedLeafId === null;
    if (tree.viewedLeafId === null) return false;
    const leaf = byId.get(tree.viewedLeafId);
    if (!leaf) return false;
    return !tree.messages.some((message) => message.parentId === leaf.id);
  },
  params: {
    message: 'Chat tree must contain a valid viewed leaf and parent links',
  },
} as const;

export const ChatTreeSchema = z
  .strictObject(chatTreeShape)
  .refine(chatTreeLinksRefinement.check, chatTreeLinksRefinement.params);
export type ChatTree = z.infer<typeof ChatTreeSchema>;

// Caller's access level on the chat detail payload: 'owner' renders the full
// composer surface, 'reader' the read-only/"Waiting for <owner>" view (F6).
export const ChatAccessSchema = z.enum(['owner', 'reader']);
export type ChatAccess = z.infer<typeof ChatAccessSchema>;

// GET /chats/:id payload — the tree plus the caller's access level. Kept out
// of ChatTree itself: access is a per-request authorization fact, not part of
// the tree's identity, and a ChatDetail stays assignable to ChatTree.
// `ownerName` is emitted for readers only (F6 §10): the read-only bar renders
// "Shared by <ownerName>" / "<ownerName>'s chat" and a project-bound chat
// needs projectName to pick the label. A departed owner's name no longer
// resolves — the field is absent and the UI falls back to the generic label.
// `projectId`/`projectName` are emitted for every project-bound chat so the
// shell header can link the matter chip back to the matter.
export const ChatDetailSchema = z
  .strictObject({
    ...chatTreeShape,
    access: ChatAccessSchema,
    ownerName: z
      .string()
      .min(1)
      .refine((value) => Array.from(value).length <= 120)
      .optional(),
    // The matter chip in the shell header (r18): project-bound chats emit the
    // link target and label for every access level, not readers alone.
    projectId: uuid.optional(),
    projectName: z
      .string()
      .min(1)
      .refine((value) => Array.from(value).length <= 120)
      .optional(),
    // C2 A15: the chat's persisted model/effort selection.
    settings: ChatSettingsSchema.optional(),
  })
  .refine(chatTreeLinksRefinement.check, chatTreeLinksRefinement.params);
export type ChatDetail = z.infer<typeof ChatDetailSchema>;

// GET /chats scope (F6 §5 rows 1–2): absent/'own' is the caller's own chats
// with the project-access disjunction; 'shared' is the chat_shares arm only
// (project chats can never appear there).
export const ChatListScopeSchema = z.enum(['own', 'shared']);
export type ChatListScope = z.infer<typeof ChatListScopeSchema>;

export const ChatPageSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      id: uuid,
      title: z.string().min(1).max(240),
      updatedAt: timestamp,
      lastMessageAt: timestamp.nullable(),
      awaitingUser: z.boolean(),
      // Secondary text on the caller's own project chats (F6); absent on
      // standalone chats.
      projectName: z
        .string()
        .min(1)
        .refine((value) => Array.from(value).length <= 120)
        .optional(),
      // Secondary text on shared-scope rows: "Shared by <ownerName>" (F6 §10).
      // Absent when the sharer's name no longer resolves (departed owner).
      ownerName: z
        .string()
        .min(1)
        .refine((value) => Array.from(value).length <= 120)
        .optional(),
    }),
  ),
  pageInfo: z.strictObject({ nextCursor: z.string().max(256).nullable() }),
});
export type ChatPage = z.infer<typeof ChatPageSchema>;

export const ChatIdentityFallbackEventSchema = z.strictObject({
  version: z.literal(1),
  type: z.literal('identity-fallback'),
  reason: z.enum(['membership_removed', 'selection_repaired']),
  orgId: uuid,
});
export type ChatIdentityFallbackEvent = z.infer<
  typeof ChatIdentityFallbackEventSchema
>;

export const ChatInvalidationEventSchema = z.strictObject({
  version: z.literal(1),
  type: z.literal('chat.invalidated'),
  chatId: uuid.nullable(),
});
export type ChatInvalidationEvent = z.infer<typeof ChatInvalidationEventSchema>;

export const RenameChatInputSchema = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .refine((value) => Array.from(value).length <= 120),
});
export type RenameChatInput = z.infer<typeof RenameChatInputSchema>;

export const ChatSearchRequestSchema = z.strictObject({
  query: z.string().trim().min(1).max(500),
  cursor: z.string().min(1).max(256).optional(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type ChatSearchRequest = z.infer<typeof ChatSearchRequestSchema>;

export const ChatSearchPageSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      chatId: uuid,
      title: z.string().min(1).max(240),
      messageId: uuid.nullable(),
      excerpt: z.string().max(500),
      matchStart: z.number().int().min(0).nullable(),
      matchEnd: z.number().int().min(0).nullable(),
      updatedAt: timestamp,
    }),
  ),
  pageInfo: z.strictObject({ nextCursor: z.string().max(256).nullable() }),
});
export type ChatSearchPage = z.infer<typeof ChatSearchPageSchema>;

export const ChatSearchMatchSchema = z.strictObject({
  leafId: uuid,
  messageId: uuid,
});
export type ChatSearchMatch = z.infer<typeof ChatSearchMatchSchema>;
export const SetChatFeedbackInputSchema = z.strictObject({
  rating: ChatFeedbackSchema,
});
export type SetChatFeedbackInput = z.infer<typeof SetChatFeedbackInputSchema>;

export const ChatDocumentOptionSchema = z.strictObject({
  documentId: uuid,
  documentVersionId: uuid,
  title: z.string().min(1).max(500),
  projectId: uuid.nullable(),
  containerLabel: z.string().min(1).max(240),
});
export type ChatDocumentOption = z.infer<typeof ChatDocumentOptionSchema>;
export const ChatDocumentOptionsSchema = z
  .array(ChatDocumentOptionSchema)
  .max(50);

export const CreateChatInputSchema = z.strictObject({
  chatId: uuid,
  userMessageId: uuid,
  requestId: uuid,
  text: chatText,
  effort: ChatEffortSchema,
  // C2 A15: allowlisted model id, validated server-side on every request.
  modelId: ChatModelIdSchema.optional(),
  // C2 #19: structured quoted excerpts (context, never instructions).
  excerpts: ChatExcerptsInputSchema.optional(),
  // Binds the new chat to a project (F6): the create-request INSERT policy
  // enforces owner/editor standing server-side.
  projectId: uuid.optional(),
  // F13: binds the first message's chat to one tabular review. The API
  // resolves review access server-side, starts the tabular-chat profile, and
  // writes tabular_review_chats atomically with the chat/mutation identities.
  tabularReviewId: uuid.optional(),
  // F8 r22: the composer may pin one or more visible document versions for
  // the run-start full-context fast path. The server re-checks visibility and
  // silently drops versions the actor cannot see.
  documentVersionIds: z.array(uuid).max(8).optional(),
  // C1: first-message composer upload references follow the same contract
  // as SendMessageInput.
  documentUploads: ComposerDocumentUploadsSchema.optional(),
  // F21 S5: explicit skill attachments — at most 4 per message, each a
  // builtin:<slug>/custom:<uuid> union key. Like workflows, an inaccessible
  // key HARD-FAILS the run start with uniform existence-hiding.
  skillKeys: z.array(z.string().regex(SKILL_KEY_PATTERN)).max(4).optional(),
  workflowId: uuid.optional(),
});
export type CreateChatInput = z.infer<typeof CreateChatInputSchema>;

export const SendMessageInputSchema = z.strictObject({
  userMessageId: uuid,
  parentMessageId: uuid.nullable(),
  text: chatText,
  effort: ChatEffortSchema,
  // C2 A15: allowlisted model id, validated server-side on every request.
  modelId: ChatModelIdSchema.optional(),
  // C2 #19: structured quoted excerpts (context, never instructions).
  excerpts: ChatExcerptsInputSchema.optional(),
  documentVersionIds: z.array(uuid).max(8).optional(),
  // C1: upload-session file references for composer files whose extraction
  // may still be pending when the user sends the message.
  documentUploads: ComposerDocumentUploadsSchema.optional(),
  // F10 S2: at most one explicitly attached workflow per message. Unlike
  // document pins, an inaccessible id HARD-FAILS the run start with uniform
  // 404 existence-hiding (STOP a ruling — silent omission risks silent
  // procedure omission in legal work).
  // F21 S5: explicit skill attachments — at most 4 per message, each a
  // builtin:<slug>/custom:<uuid> union key. Like workflows, an inaccessible
  // key HARD-FAILS the run start with uniform existence-hiding.
  skillKeys: z.array(z.string().regex(SKILL_KEY_PATTERN)).max(4).optional(),
  workflowId: uuid.optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>;

export const EditMessageInputSchema = z.strictObject({
  messageId: uuid,
  newMessageId: uuid,
  text: chatText,
  effort: ChatEffortSchema,
});
export type EditMessageInput = z.infer<typeof EditMessageInputSchema>;

export const RegenerateInputSchema = z.strictObject({
  messageId: uuid,
  // Keep one ID stable across retries; create a new ID for each deliberate regeneration.
  requestId: uuid,
});
export type RegenerateInput = z.infer<typeof RegenerateInputSchema>;

export const ViewedLeafInputSchema = z.strictObject({ leafId: uuid });
export type ViewedLeafInput = z.infer<typeof ViewedLeafInputSchema>;

export const ChatSnapshotPartSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), id: opaqueId, text: z.string() }),
  z.strictObject({
    type: z.literal('reasoning'),
    id: opaqueId,
    text: z.string(),
  }),
  // Replayed snapshots rebuild the tool rows/records from these parts; the
  // operation binding lets the client join the summary and decision events.
  z.strictObject({
    type: z.literal('tool'),
    id: opaqueId,
    toolCallId: opaqueId,
    toolName: opaqueId,
    operationId: uuid,
    input: z.record(z.string(), z.unknown()).optional(),
    output: z.unknown().optional(),
    outcome: OperationStatusSchema,
  }),
  z.strictObject({
    type: z.literal('data-citation'),
    id: opaqueId,
    data: ChatCitationDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-search-activity'),
    id: opaqueId,
    data: ChatSearchActivityDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-web-search'),
    id: opaqueId,
    data: WebSearchActivityDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-web-read'),
    id: opaqueId,
    data: WebReadActivityDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-skill-load'),
    id: opaqueId,
    data: SkillLoadActivityDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-skill-reference'),
    id: opaqueId,
    data: SkillReferenceActivityDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-workflow-applied'),
    id: opaqueId,
    data: ChatWorkflowAppliedDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-subagent'),
    id: opaqueId,
    data: SubagentStreamDataSchema,
  }),
  z.strictObject({
    type: z.literal('data-artifact'),
    id: opaqueId,
    data: ChatArtifactDataSchema,
  }),
]);

export const ChatSnapshotMetadataSchema = z
  .strictObject({
    runId: uuid,
    messageId: uuid,
    attemptId: uuid.nullable(),
    generation: z.number().int().positive().safe().nullable(),
    revision: z.number().int().nonnegative().safe(),
    eventId: opaqueId.nullable(),
    status: RunStatusSchema,
    errorCode: RunErrorCodeSchema.nullable(),
    reasoningDurationMs: z.number().int().nonnegative().safe().nullable(),
  })
  .superRefine((snapshot, context) => {
    if (
      snapshot.eventId !== null &&
      (snapshot.generation === null ||
        snapshot.attemptId === null ||
        snapshot.revision === 0)
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Snapshot cursor requires a published attempt generation and revision',
        path: ['eventId'],
      });
    }
  });

export const ChatSnapshotSchema = z
  .strictObject({
    ...ChatSnapshotMetadataSchema.shape,
    parts: z.array(ChatSnapshotPartSchema),
    operations: z.array(ChatOperationSnapshotSchema),
  })
  .superRefine((snapshot, context) => {
    if (
      snapshot.eventId !== null &&
      (snapshot.generation === null ||
        snapshot.attemptId === null ||
        snapshot.revision === 0)
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'Snapshot cursor requires a published attempt generation and revision',
        path: ['eventId'],
      });
    }
  });
export type ChatSnapshot = z.infer<typeof ChatSnapshotSchema>;

export const ChatSnapshotFrameSchema = z.discriminatedUnion('type', [
  z.strictObject({
    version: z.literal(1),
    type: z.literal('snapshot-reset'),
    reason: z.enum(['cursor-gap', 'stream-unavailable']),
  }),
  z.strictObject({
    version: z.literal(1),
    type: z.literal('snapshot-start'),
    reset: z.literal(true),
    snapshot: ChatSnapshotMetadataSchema,
    partCount: z.number().int().nonnegative().safe(),
    operationCount: z.number().int().nonnegative().safe(),
  }),
  z.strictObject({
    version: z.literal(1),
    type: z.literal('snapshot-operation'),
    index: z.number().int().nonnegative().safe(),
    operation: ChatOperationSnapshotSchema,
  }),
  z.discriminatedUnion('partType', [
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.enum(['text', 'reasoning']),
      id: opaqueId,
      text: z
        .string()
        .refine((text) => new TextEncoder().encode(text).byteLength <= 24_000),
      final: z.boolean(),
    }),
    // Tool parts replay as a single frame so rows rebuild identically to the
    // live stream; oversized input/display/output blocks are dropped (§9).
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('tool'),
      id: opaqueId,
      toolCallId: opaqueId,
      toolName: opaqueId,
      operationId: uuid,
      input: z.record(z.string(), z.unknown()).optional(),
      output: z.unknown().optional(),
      outcome: OperationStatusSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-citation'),
      id: opaqueId,
      data: ChatCitationDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-search-activity'),
      id: opaqueId,
      data: ChatSearchActivityDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-web-search'),
      id: opaqueId,
      data: WebSearchActivityDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-web-read'),
      id: opaqueId,
      data: WebReadActivityDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-skill-load'),
      id: opaqueId,
      data: SkillLoadActivityDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-skill-reference'),
      id: opaqueId,
      data: SkillReferenceActivityDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-workflow-applied'),
      id: opaqueId,
      data: ChatWorkflowAppliedDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-subagent'),
      id: opaqueId,
      data: SubagentStreamDataSchema,
      final: z.boolean(),
    }),
    z.strictObject({
      version: z.literal(1),
      type: z.literal('snapshot-part'),
      partIndex: z.number().int().nonnegative().safe(),
      chunkIndex: z.number().int().nonnegative().safe(),
      partType: z.literal('data-artifact'),
      id: opaqueId,
      data: ChatArtifactDataSchema,
      final: z.boolean(),
    }),
  ]),
  z.strictObject({
    version: z.literal(1),
    type: z.literal('snapshot-end'),
    partCount: z.number().int().nonnegative().safe(),
    operationCount: z.number().int().nonnegative().safe(),
  }),
]);
export type ChatSnapshotFrame = z.infer<typeof ChatSnapshotFrameSchema>;

// Owner-only decision route (POST /runs/{runId}/operations/{operationId}/
// decision). `snapshotHash` binds the decision to the stored snapshot; the
// kind-vs-action fit and answer-vs-args validation happen server-side.
export const OperationDecisionActionSchema = z.enum([
  'approve',
  'reject',
  'answer',
  'dismiss',
]);
export type OperationDecisionAction = z.infer<
  typeof OperationDecisionActionSchema
>;

const decisionOptionIndex = z.number().int().min(0).max(4);
export const OperationAnswerChoiceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('option'), index: decisionOptionIndex }),
  z.strictObject({
    kind: z.literal('options'),
    indexes: z
      .array(decisionOptionIndex)
      .min(1)
      .max(5)
      .refine((indexes) => new Set(indexes).size === indexes.length, {
        error: 'Option indexes must be distinct',
      }),
  }),
  z.strictObject({
    kind: z.literal('text'),
    text: z.string().min(1).max(500),
  }),
  z.strictObject({ kind: z.literal('skipped') }),
  // C2 #25: the document a document-request question resolved to. The server
  // re-validates access and pins the version; model-supplied ids are never
  // trusted.
  z.strictObject({
    kind: z.literal('document'),
    documentId: uuid,
    documentVersionId: uuid,
  }),
]);
export type OperationAnswerChoice = z.infer<typeof OperationAnswerChoiceSchema>;

export const OperationAnswerSchema = z.strictObject({
  questionId: opaqueId,
  choice: OperationAnswerChoiceSchema,
});
export type OperationAnswer = z.infer<typeof OperationAnswerSchema>;

export const OperationDecisionInputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    snapshotHash: sha256Hex,
    action: z.literal('approve'),
  }),
  z.strictObject({
    snapshotHash: sha256Hex,
    action: z.literal('reject'),
  }),
  z.strictObject({
    snapshotHash: sha256Hex,
    action: z.literal('dismiss'),
  }),
  z.strictObject({
    snapshotHash: sha256Hex,
    action: z.literal('answer'),
    answers: z
      .array(OperationAnswerSchema)
      .min(1)
      .max(5)
      .refine(
        (answers) =>
          new Set(answers.map((answer) => answer.questionId)).size ===
          answers.length,
        { error: 'Every question must be answered exactly once' },
      ),
  }),
]);
export type OperationDecisionInput = z.infer<
  typeof OperationDecisionInputSchema
>;

// Idempotent result: the stored outcome (expired/settled ops may carry no
// `decision`, and `decidedAt` stays null for undecided ops).
export const OperationDecisionResultSchema = z.strictObject({
  operationId: uuid,
  status: OperationStatusSchema,
  decision: OperationDecisionActionSchema.nullable(),
  decidedAt: timestamp.nullable(),
});
export type OperationDecisionResult = z.infer<
  typeof OperationDecisionResultSchema
>;

export const ChatAuditEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    version: z.literal(1),
    type: z.literal('chat.deletion_requested.v1'),
    eventId: uuid,
    chatId: uuid,
    orgId: uuid.optional(),
    actorUserId: uuid.optional(),
  }),
  z.strictObject({
    version: z.literal(1),
    type: z.literal('chat.deletion_completed.v1'),
    eventId: uuid,
    chatId: uuid,
    orgId: uuid.optional(),
    actorUserId: uuid.optional(),
  }),
]);
export type ChatAuditEvent = z.infer<typeof ChatAuditEventSchema>;

export interface ChatGetOptions {
  readonly signal?: AbortSignal;
  readonly ifNoneMatch?: string | undefined;
}

export type ChatGetResult =
  | { notModified: false; tree: ChatDetail; etag: string | null }
  | { notModified: true; etag: string };

export interface ChatApi {
  documentOptions(signal?: AbortSignal): Promise<ChatDocumentOption[]>;
  create(input: CreateChatInput): Promise<ChatMutationResult>;
  get(chatId: string, options?: ChatGetOptions): Promise<ChatGetResult>;
  list(
    input?: { cursor?: string; limit?: number; scope?: ChatListScope },
    signal?: AbortSignal,
  ): Promise<ChatPage>;
  search(
    input: Omit<ChatSearchRequest, 'limit'> & { limit?: number },
    signal?: AbortSignal,
  ): Promise<ChatSearchPage>;
  resolveSearchMatch(
    chatId: string,
    messageId: string,
  ): Promise<ChatSearchMatch>;
  setFeedback(
    chatId: string,
    messageId: string,
    input: SetChatFeedbackInput,
  ): Promise<void>;
  send(
    chatId: string,
    input: SendMessageInput,
    signal?: AbortSignal,
  ): Promise<ChatMutationResult>;
  edit(
    chatId: string,
    input: EditMessageInput,
    signal?: AbortSignal,
  ): Promise<ChatMutationResult>;
  regenerate(
    chatId: string,
    input: RegenerateInput,
    signal?: AbortSignal,
  ): Promise<ChatMutationResult>;
  setViewedLeaf(chatId: string, input: ViewedLeafInput): Promise<void>;
  rename(chatId: string, input: RenameChatInput): Promise<void>;
  delete(chatId: string): Promise<void>;
  /** §6.3 owner-only decision route; idempotent 200 with the stored outcome. */
  decideOperation(
    runId: string,
    operationId: string,
    input: OperationDecisionInput,
  ): Promise<OperationDecisionResult>;
  /** F6 §10 owner-only standalone-chat sharing (chat_shares arm). */
  listShares(chatId: string): Promise<ChatShareSummary[]>;
  addShares(chatId: string, input: ShareAddInput): Promise<ChatShareSummary[]>;
  removeShare(chatId: string, userId: string): Promise<void>;
}
