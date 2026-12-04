import type {
  JobHandlerRegistry,
  QueueJobHandler,
} from '../../infrastructure/queue/index.js';
import { JobRegistry } from '../platform/index.js';

/** Document-worker dispatch map. The registry exposes exactly one
 * registration point — the document processor — so the worker can never
 * accumulate AI-family handlers by accident; resolution of any other type
 * fails exactly as the platform registry behaves. */
export class DocumentJobRegistry implements JobHandlerRegistry {
  readonly #inner = new JobRegistry();

  registerDocumentProcessor(handler: QueueJobHandler): void {
    this.#inner.register('document.process.v1', handler);
  }

  resolve(type: string): QueueJobHandler {
    return this.#inner.resolve(type);
  }
}
