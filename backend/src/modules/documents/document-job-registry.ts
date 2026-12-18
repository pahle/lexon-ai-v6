import type {
  JobHandlerRegistry,
  QueueJobHandler,
} from '../../infrastructure/queue/index.js';
import { JobRegistry } from '../platform/index.js';

/** Document-worker dispatch map. The registry exposes exactly one
 * registration points — processor and cleanup — so the worker can never
 * accumulate AI-family handlers by accident; resolution of any other type
 * fails exactly as the platform registry behaves. */
export class DocumentJobRegistry implements JobHandlerRegistry {
  readonly #inner = new JobRegistry();

  registerDocumentProcessor(handler: QueueJobHandler): void {
    this.#inner.register('document.process.v1', handler);
  }

  registerDocumentCleanup(handler: QueueJobHandler): void {
    this.#inner.register('document.cleanup.v1', handler);
  }

  /** F7.1: the OCR lane handler — the only registration valid for
   * document.ocr.v1, keeping heavy child-process work isolated on doc-ocr. */
  registerDocumentOcr(handler: QueueJobHandler): void {
    this.#inner.register('document.ocr.v1', handler);
  }

  /** F7.1 task 11: the preview lane handler — the only registration valid
   * for document.preview.v1, keeping sandbox conversion work isolated on
   * doc-convert. */
  registerDocumentPreview(handler: QueueJobHandler): void {
    this.#inner.register('document.preview.v1', handler);
  }

  /** F13: the tabular XLSX export handler — the only registration valid for
   * tabular.export.v1, keeping ExcelJS strictly inside document-worker. */
  registerTabularExport(handler: QueueJobHandler): void {
    this.#inner.register('tabular.export.v1', handler);
  }

  resolve(type: string): QueueJobHandler {
    return this.#inner.resolve(type);
  }
}
