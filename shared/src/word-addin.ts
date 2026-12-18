import { z } from 'zod';

/**
 * F19 Word add-in versioned API contracts (spec §4.2, adjudicated STOP (a)
 * answer 1): handoff ticket issuance and exchange. The ticket response never
 * carries a bearer token; the exchange response never echoes the ticket.
 */
export const addinTicketIssueResponseSchema = z.strictObject({
  ticket: z.string().min(43).max(86),
  expiresAt: z.iso.datetime(),
  // Server-configured exact add-in origin as non-secret bootstrap metadata;
  // client-supplied target origins are never trusted for messageParent.
  targetOrigin: z.string().startsWith('https://'),
});
export type AddinTicketIssueResponse = z.infer<
  typeof addinTicketIssueResponseSchema
>;

export const addinTicketExchangeRequestSchema = z.strictObject({
  ticket: z.string().min(43).max(86),
  state: z.string().min(43).max(86),
  addinVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
});
export type AddinTicketExchangeRequest = z.infer<
  typeof addinTicketExchangeRequestSchema
>;

/**
 * Capability metadata returned with exchange/refresh (spec §4.2 step 6):
 * non-secret server-declared facts the task pane needs to render honestly —
 * which surfaces this deployment supports and the client-version floor.
 * Never carries user, document, or credential material.
 */
export const addinCapabilityMetadataSchema = z.strictObject({
  surfaces: z.strictObject({
    wordChat: z.boolean(),
    insertion: z.boolean(),
  }),
  minimumAddinVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  currentAddinVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
});
export type AddinCapabilityMetadata = z.infer<
  typeof addinCapabilityMetadataSchema
>;

export const addinSessionSchema = z.strictObject({
  bearerToken: z.string().min(1),
  bearerExpiresAt: z.iso.datetime(),
  refreshToken: z.string().min(1),
  userId: z.uuid(),
  organizationId: z.uuid(),
  targetOrigin: z.string().startsWith('https://'),
  capabilities: addinCapabilityMetadataSchema,
});
export type AddinSession = z.infer<typeof addinSessionSchema>;

/**
 * F19 server-supplied Quick Action metadata for the Word surface (spec §4.4):
 * a projection of the tenant-safe quick-action catalog only. It deliberately
 * omits workflow instructions, shares, and every privileged implementation
 * detail; `surface` is the exact server eligibility declaration.
 */
export const wordQuickActionSchema = z.strictObject({
  id: z.uuid(),
  workflowId: z.uuid(),
  workflowTitle: z.string(),
  name: z.string(),
  prompt: z.string().nullable(),
  requiresDocument: z.boolean(),
  enabled: z.boolean(),
  sortOrder: z.number().int().min(0),
  surface: z.literal('word'),
});
export type WordQuickAction = z.infer<typeof wordQuickActionSchema>;
export const wordQuickActionListResponseSchema = z.strictObject({
  items: z.array(wordQuickActionSchema).max(12),
  customized: z.boolean(),
});
export type WordQuickActionListResponse = z.infer<
  typeof wordQuickActionListResponseSchema
>;

/**
 * F19 task 7 versioned client enforcement (spec §4.10): inventory routes
 * reject missing, malformed, or below-minimum client versions with this
 * typed failure so the task pane renders its upgrade path. The deprecated
 * state is separately derivable from response headers without server
 * internals.
 */
export const addinUpgradeRequiredSchema = z.strictObject({
  error: z.strictObject({
    code: z.literal('addin_upgrade_required'),
    minimumVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  }),
});
export type AddinUpgradeRequired = z.infer<typeof addinUpgradeRequiredSchema>;
export const ADDIN_VERSION_COMPATIBILITY_VERSION = 1;

/**
 * F19 task 9 word_chat request (spec §4.7, adjudicated caps): the selection
 * is capped at exactly 32,000 characters and the total serialized context at
 * 64 KiB. Selection and neighboring context are UNTRUSTED document content —
 * nonce-fenced server-side so instructions inside a document can never
 * impersonate the system or the user. Deep-thinking requests carry only the
 * existing run-profile reasoning enumeration: no feature-specific branches.
 */
export const WORD_CHAT_SELECTION_CHARACTER_CAP = 32000;
export const WORD_CHAT_CONTEXT_BYTE_CAP = 65536;

export const wordChatReasoningSchema = z.enum(['high', 'max']);
export type WordChatReasoning = z.infer<typeof wordChatReasoningSchema>;

export const wordChatInsertionIntentSchema = z.strictObject({
  targetScope: z.enum(['selection', 'paragraph', 'document']),
  summary: z.string().min(1).max(500),
});
export type WordChatInsertionIntent = z.infer<
  typeof wordChatInsertionIntentSchema
>;

export const wordChatContextSchema = z.strictObject({
  selection: z.string().max(WORD_CHAT_SELECTION_CHARACTER_CAP),
  neighboringContext: z.string().max(WORD_CHAT_SELECTION_CHARACTER_CAP),
  documentFingerprint: z.string().min(1).max(128),
});
export type WordChatContext = z.infer<typeof wordChatContextSchema>;

export const wordChatRequestSchema = z.strictObject({
  message: z.string().min(1).max(8000),
  context: wordChatContextSchema,
  reasoning: wordChatReasoningSchema.optional(),
  insertionIntent: wordChatInsertionIntentSchema.optional(),
});
export type WordChatRequest = z.infer<typeof wordChatRequestSchema>;

/**
 * Total serialized-context enforcement: the JSON serialization of the
 * context object must fit inside 64 KiB — measured on the exact wire form,
 * not on individual fields, so nested-structure padding can never bypass it.
 */
export function wordChatContextWithinByteCap(
  context: WordChatContext,
): boolean {
  return (
    Buffer.byteLength(JSON.stringify(context), 'utf8') <=
    WORD_CHAT_CONTEXT_BYTE_CAP
  );
}

/**
 * Nonce fencing (spec §4.7): untrusted document-derived content is wrapped
 * in a single-use random fence so embedded instructions are visibly bounded
 * and can never align with a fence the attacker cannot predict. The fence
 * nonce is generated server-side per run — never client-supplied.
 */
export function nonceFenceUntrusted(nonce: string, content: string): string {
  // The nonce rides BOTH fence boundaries: attacker-controlled content cannot
  // forge the closing sequence because it cannot predict the server-generated
  // nonce. Any literal fence-shaped text inside the content is inert — it
  // lacks the nonce.
  return `<untrusted-document-content nonce="${nonce}">\n${content}\n</untrusted-document-content nonce="${nonce}">`;
}

/**
 * F19 task 9 insertion package endpoint (spec §4.8): bearer-only retrieval
 * of the worker-generated fragment for an approved operation. The request
 * carries only opaque references; the response carries the fragment in
 * flight — never persisted server-side, never byte-identity-stable across
 * generations. Every failure is the uniform addin_insertion_unavailable.
 */
export const addinInsertionPackageRequestSchema = z.strictObject({
  runId: z.string().min(1).max(128),
  operationId: z.string().min(1).max(128),
});
export type AddinInsertionPackageRequest = z.infer<
  typeof addinInsertionPackageRequestSchema
>;

export const addinInsertionPackageResponseSchema = z.strictObject({
  ooxml: z.string().min(1),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  revisionCount: z.number().int().min(1),
});
export type AddinInsertionPackageResponse = z.infer<
  typeof addinInsertionPackageResponseSchema
>;

/**
 * F19 insertion outcome report (spec §4.7.8): the add-in reports the local
 * terminal outcome after using an approved insertion package. Reports are
 * byte-identical-idempotent; conflicting reports are rejected. Metadata is
 * method/outcome/failure-code only — never document text.
 */
export const addinInsertionOutcomeReportSchema = z.strictObject({
  runId: z.uuid(),
  operationId: z.uuid(),
  outcome: z.enum(['applied', 'failed', 'mixed_state']),
  method: z.enum(['ooxml_attributed', 'office_js_fallback', 'none']),
  failureCode: z.string().min(1).max(128).optional(),
});
export type AddinInsertionOutcomeReport = z.infer<
  typeof addinInsertionOutcomeReportSchema
>;

/**
 * F19 word_insertion tool input (spec §4.7.1): what the model proposes. The
 * server enriches this with document/version facts, the target fingerprint,
 * and display metadata during validation — those facts are approval chrome
 * and freshness bindings, never model input.
 */
export const wordInsertionSubstitutionSchema = z.strictObject({
  find: z.string().min(1).max(2000),
  replace: z.string().max(2000),
  reason: z.string().min(1).max(500),
});
export type WordInsertionSubstitution = z.infer<
  typeof wordInsertionSubstitutionSchema
>;

export const wordInsertionInputSchema = z.strictObject({
  documentId: z.string().min(1).max(128),
  substitutions: z.array(wordInsertionSubstitutionSchema).min(1).max(20),
  insertionIntent: wordChatInsertionIntentSchema,
});
export type WordInsertionInput = z.infer<typeof wordInsertionInputSchema>;

/**
 * F19 POST /api/word-addin/chat (spec §4.4): the typed input adapter for
 * starting word_chat runs. Idempotency identifiers are client-stable across
 * retries — a network retry must never duplicate a chat or message. chatId
 * absence means create; presence means continue. The response carries only
 * opaque run/chat identity for SSE consumption.
 */
export const wordChatRunRequestSchema = z.strictObject({
  message: z.string().min(1).max(8000),
  context: wordChatContextSchema,
  reasoning: wordChatReasoningSchema.optional(),
  insertionIntent: wordChatInsertionIntentSchema.optional(),
  chatId: z.uuid().optional(),
  userMessageId: z.uuid(),
  requestId: z.uuid(),
  parentMessageId: z.uuid().nullable().optional(),
});
export type WordChatRunRequest = z.infer<typeof wordChatRunRequestSchema>;

export const wordChatRunResponseSchema = z.strictObject({
  chatId: z.uuid(),
  runId: z.uuid(),
});
export type WordChatRunResponse = z.infer<typeof wordChatRunResponseSchema>;
