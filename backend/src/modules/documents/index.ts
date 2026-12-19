export { UploadSessionsService } from './upload-sessions.service.js';
export { UploadSessionsController } from './upload-sessions.controller.js';
export { LibraryUploadSessionsController } from './library-upload-sessions.controller.js';
export {
  DocumentLimiter,
  type DocumentLimiterOptions,
} from './document-limiter.js';
export { DocumentJobRegistry } from './document-job-registry.js';
// F11: the PDF extraction capability is module-public for the web research
// page reader — reuse, never duplication of the pdfjs integration.
export { extractPdfContent } from './pipeline/extract-stage.js';
export type { PdfExtraction } from './pipeline/extract-stage.js';
export { DocumentCleanupWorker } from './document-cleanup.worker.js';
export { DocumentsService } from './documents.service.js';
export { DocumentsController } from './documents.controller.js';
export { LibraryDocumentsController } from './library-documents.controller.js';
export { DocumentRepository } from './document.repository.js';
export { FolderDeleteService } from './folder-delete.service.js';
export {
  ProjectFolderDeleteController,
  ProjectDocumentsBulkDeleteController,
  LibraryFolderDeleteController,
  LibraryDocumentsBulkDeleteController,
} from './folder-delete.controller.js';
export { FolderRepository } from './folder.repository.js';
export { FoldersService } from './folders.service.js';
export {
  ProjectFoldersController,
  LibraryFoldersController,
} from './folders.controller.js';
export {
  DocumentReconcileService,
  type DocumentReconcileOptions,
  type DocumentReconcileResult,
} from './document-reconcile.service.js';
export {
  OcrProcessor,
  ocrArtifactObjectKey,
  type OcrProcessorDeps,
  type OcrProcessorRunner,
} from './ocr-processor.js';
export {
  PreviewProcessor,
  previewRenditionObjectKey,
  type PreviewProcessorDeps,
} from './preview-processor.js';
export { DocumentMetrics, getDocumentMetrics } from './document-metrics.js';
export {
  OcrAllowance,
  type OcrAllowanceOptions,
  type OcrAllowanceConsume,
} from './ocr-allowance.js';
export { OcrProgressThrottle } from './ocr-progress-throttle.js';
export {
  DocumentOcrBackfillService,
  type DocumentOcrBackfillResult,
} from './ocr-backfill.service.js';
export { LibraryCopyController } from './library-copy.controller.js';
export { LibraryCopyService } from './library-copy.service.js';
export { MoveRepository, type MoveContainer } from './move.repository.js';
export { MoveService } from './move.service.js';
export {
  ProjectMoveController,
  LibraryMoveController,
} from './move.controller.js';
export {
  DocumentRetrievalInputError,
  DocumentRetrievalService,
  DocumentRetrievalTimeoutError,
  type DocumentChunkRead,
  type DocumentContextChunk,
  type DocumentContextRead,
  type DocumentRetrievalMatch,
} from './retrieval/document-retrieval.service.js';
export { validateDocx } from './pipeline/validate-stage.js';
export {
  decodeDocumentReadContinuation,
  encodeDocumentReadContinuation,
  utf8BytePrefix,
} from './document-read-tools.js';
export { resolveComposerDocumentUploads } from './composer-uploads.js';
export {
  composerUploadReadinessNote,
  readComposerUploadRow,
  waitForComposerUploads,
  type ComposerUploadWaitResult,
} from './composer-upload-readiness.js';
