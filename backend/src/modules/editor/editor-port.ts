import { fileURLToPath } from 'node:url';
import type {
  EditorBytes,
  EditorExportFormat,
  EditorPort,
  EditorRevisionAnchor,
  EditorSubstitution,
} from '@lexon/contracts';
import { EditorError } from './editor.errors.js';
import { EditorWorkerPool } from './editor-worker-pool.js';

function defaultWorkerScript() {
  const extension = import.meta.url.includes('/dist/') ? 'js' : 'ts';
  return fileURLToPath(
    new URL(`./editor-worker.${extension}`, import.meta.url),
  );
}

export interface EditorPortOptions {
  size: number;
  queueLimit: number;
  timeoutMs: number;
  workerScript?: string;
}

export class EigenpalEditorPort implements EditorPort {
  private readonly pool: EditorWorkerPool;

  constructor(options: EditorPortOptions) {
    this.pool = new EditorWorkerPool({
      ...options,
      workerScript: options.workerScript ?? defaultWorkerScript(),
    });
  }

  async open(input: { bytes: EditorBytes }) {
    return { bytes: new Uint8Array(input.bytes) };
  }

  save(input: { bytes: EditorBytes }) {
    return this.pool.run<{ bytes: EditorBytes }>({
      operation: 'save',
      bytes: input.bytes,
    });
  }

  applySuggestions(input: {
    bytes: EditorBytes;
    author: string;
    substitutions: readonly EditorSubstitution[];
  }) {
    return this.pool.run<{
      bytes: EditorBytes;
      revisionAnchor: EditorRevisionAnchor;
    }>({
      operation: 'applySuggestions',
      bytes: input.bytes,
      author: input.author,
      substitutions: input.substitutions,
    });
  }

  listChanges(input: { bytes: EditorBytes }) {
    return this.pool.run<
      readonly import('@lexon/contracts').EditorTrackedChange[]
    >({
      operation: 'listChanges',
      bytes: input.bytes,
    });
  }

  resolveChanges(input: {
    bytes: EditorBytes;
    revisionAnchor: EditorRevisionAnchor;
    action: 'accept' | 'reject';
  }) {
    return this.pool.run<{ bytes: EditorBytes }>({
      operation: 'resolveChanges',
      bytes: input.bytes,
      revisionAnchor: input.revisionAnchor,
      action: input.action,
    });
  }

  buildFragment(input: {
    bytes: EditorBytes;
    revisionAnchor: EditorRevisionAnchor;
    maximumBytes?: number;
  }) {
    return this.pool.run<import('@lexon/contracts').EditorFragmentResult>({
      operation: 'buildFragment',
      bytes: input.bytes,
      revisionAnchor: input.revisionAnchor,
      maximumBytes: input.maximumBytes,
    });
  }

  async export(input: { bytes: EditorBytes; format: EditorExportFormat }) {
    if (input.format !== 'docx')
      throw new EditorError('editor_unsupported_export');
    return input.bytes;
  }

  async close() {
    await this.pool.close();
  }

  async onModuleDestroy() {
    await this.close();
  }
}
