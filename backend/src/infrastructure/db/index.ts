export { withPoolClientErrorSink } from './pool-client-error-sink.js';
export { DbModule } from './db.module.js';
export {
  TenantDatabase,
  TenantTransactionTimeoutError,
  type DatabaseOptions,
  type TenantTransactionOptions,
} from './tenant-database.js';
export {
  buildAuthorizationPredicate,
  type TenantContext,
} from './authorization-predicate.js';
export type { TenantSession } from './tenant-session.js';
export { assertTenantSession, requireSession } from './tenant-session.js';
export { inspectPool } from './tenant-session.js';
export { CLAIM_LANE_LOCK_TIMEOUT_MS } from './tenant-session.js';
export { AuditRepository } from './audit.repository.js';
export {
  AuditReadRepository,
  InvalidAuditCursorError,
} from './audit-read.repository.js';
export type { AuditWriteRecord } from './audit-write-record.js';
export type { AuthCommandSession } from './auth/auth-types.js';
export type { AuthIntegration } from './auth/auth-types.js';
export { appendAuthAuditRecord } from './auth/auth-functions.js';
export { OutboxRepository } from './outbox.repository.js';
export {
  DocumentUploadRepository,
  type UploadSessionRow,
  type UploadSessionFileRow,
} from './document-upload.repository.js';
export { documentProcessJobId } from './document-process-job-id.js';
export {
  documentOcrJobId,
  documentOcrRetryJobId,
} from './document-ocr-job-id.js';
export {
  documentPreviewJobId,
  documentPreviewRetryJobId,
} from './document-preview-job-id.js';
export { documentCleanupJobId } from './document-cleanup-job-id.js';
export { DocumentReconcileLane } from './document-reconcile.lane.js';
export { TabularLifecycleLane } from './tabular-lifecycle.lane.js';
export { DocumentOcrBackfillLane } from './document-ocr-backfill.lane.js';
export { ProcessedJobsRepository } from './processed-jobs.repository.js';
export { AiRunRepository } from './ai-run.repository.js';
export { AiChatResourceRepository } from './ai-chat-resource.repository.js';
export { ChatRepository } from './chat.repository.js';
export { ProjectRepository } from './project.repository.js';
export type {
  ProjectRecord,
  ProjectView,
  ProjectMemberRow,
} from './project.repository.js';
export { chatTitleJobId } from './chat-title-job-id.js';
export { ChatDeletionRepository } from './chat-deletion.repository.js';
export { chatCleanupJobId } from './chat-cleanup-job-id.js';
export type { ChatCleanupPhase } from './chat-cleanup-job-id.js';
export type {
  ChatDeletionState,
  ChatDeletionWork,
} from './chat-deletion.repository.js';
export { StepPermitReferenceRepository } from './step-permit.repository.js';
export type {
  StepPermitOwner,
  StepPermitReference,
} from './step-permit.repository.js';
export type { ChatRecord } from './chat.repository.js';
export { ChatMessageRepository } from './chat-message.repository.js';
export { TREE_SELECTED_COLUMNS, treeSql } from './chat-message.repository.js';
export type { ChatMessageRecord, ChatTree } from './chat-message.repository.js';
export {
  readTreeValidator,
  VALIDATOR_INPUTS,
  validatorSql,
} from './chat-tree-validator.js';
export { ChatSearchRepository } from './chat-search.repository.js';
export type {
  ChatListCursor,
  ChatSearchCursor,
  ChatSearchRow,
  ChatSearchSnippetMarkers,
} from './chat-search.repository.js';
export { MessageFeedbackRepository } from './message-feedback.repository.js';
export type {
  MessageFeedbackAction,
  MessageFeedbackRating,
  MessageFeedbackResult,
} from './message-feedback.repository.js';
export { ChatMutationRepository } from './chat-mutation.repository.js';
export type {
  ChatCreateRequestRecord,
  ExistingChatMessageMutation,
} from './chat-mutation.repository.js';
export {
  assertRunActorFactsSession,
  RunActorFactsRepository,
  type RunActorFacts,
} from './run-actor-facts.js';
export { AiStepRepository } from './ai-step.repository.js';
export { AiAttemptRepository } from './ai-attempt.repository.js';
export { UsageEventRepository } from './usage-event.repository.js';
export { UsageQuotaRepository } from './usage-quota.repository.js';
export type {
  UsageEventDescriptor,
  UsageEventSettlement,
} from './usage-event.repository.js';
export { AiOperationRepository } from './ai-operation.repository.js';
export { canonicalJson, jsonbTextBytes } from './canonical-json.js';
export { hashOperationArgs } from './ai-operation.repository.js';
export { AiCapacityRepository } from './ai-capacity.repository.js';
export { DispatcherSession } from './dispatcher-session.js';
export {
  CHAT_DELETION_NOTIFICATION_CHANNEL,
  CHAT_TITLE_NOTIFICATION_CHANNEL,
  PgNotificationListener,
  type ChatTitleNotification,
} from './pg-notification-listener.js';
export {
  isJobQueue,
  parseJobEnvelope,
  isRunStepJob,
  JobEnvelopeSchema,
  type JobQueue,
  type JobEnvelope,
  type RunStepJobEnvelope,
  type TenantJobHandler,
} from './job-envelope.js';
export type { ClaimedOutbox } from './outbox.repository.js';
export type {
  AiRunStatus,
  RunRecord,
  RunInsert,
  StepRecord,
  StepState,
  StepClaim,
  CommittedStreamReference,
  TerminalStreamReference,
  StepCommit,
  AttemptRecord,
  AttemptInsert,
  ReportedUsage,
  OperationProposal,
  OperationRecord,
  AiOperationMode,
  AiOperationStatus,
  ExpiredOperationCandidate,
} from './ai-records.js';
export type {
  AdminSetupOperator,
  AdminSetupOperatorFacts,
  AdminSetupGrant,
} from './auth/admin-setup-operator.js';
export { createAdminSetupOperator } from './auth/admin-setup-operator.js';
export async function createAuthRuntime(
  options: import('./auth/auth-types.js').AuthEngineOptions,
) {
  return (await import('./auth/auth-runtime.js')).createAuthRuntime(options);
}
export { accountProfileBodySchema } from './auth/account-profile-schema.js';
export { pgArray } from './auth/pg-array.js';
export {
  isPgStatementTimeout,
  isPgUniqueViolation,
  pgFailure,
  type PgFailure,
} from './pg-failure.js';
export {
  isRetryableAuthError,
  withAuthRetry,
  type AuthRetryOptions,
} from './auth-retry.js';
export {
  exportDeletionLedger,
  replayDeletionLedger,
} from './deletion-ledger-replay.js';
export { runDeletionLedgerCommand } from './deletion-ledger-command.js';
export {
  admitLifecycleDeletion,
  appendLifecycleLedgerV2,
} from './lifecycle-deletion.js';
