import { Worker } from 'node:worker_threads';
import { EditorError } from './editor.errors.js';

export interface EditorWorkerPoolOptions {
  size: number;
  queueLimit: number;
  timeoutMs: number;
  workerScript: string | URL;
}

interface PendingJob {
  jobId: number;
  payload: Record<string, unknown>;
  transfer: ArrayBuffer[];
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: NodeJS.Timeout;
}

interface WorkerSlot {
  worker: Worker;
  current: PendingJob | undefined;
}

function byteTransfer(value: unknown): ArrayBuffer[] {
  if (value instanceof Uint8Array) return [value.buffer as ArrayBuffer];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value as Record<string, unknown>).flatMap(byteTransfer);
}

export class EditorWorkerPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly waiting: PendingJob[] = [];
  private nextJobId = 1;
  private closed = false;

  constructor(private readonly options: EditorWorkerPoolOptions) {
    if (options.size < 1 || options.queueLimit < 1 || options.timeoutMs < 1)
      throw new Error('invalid editor worker pool bounds');
  }

  run<T = unknown>(job: Record<string, unknown>): Promise<T> {
    if (this.closed)
      return Promise.reject(new EditorError('editor_worker_failed'));
    if (this.waiting.length >= this.options.queueLimit)
      return Promise.reject(new EditorError('editor_queue_full'));
    const payload = { ...job };
    const binary =
      job.bytes instanceof Uint8Array ? new Uint8Array(job.bytes) : null;
    if (binary) payload.bytes = binary;
    const transfer = binary
      ? [binary.buffer as ArrayBuffer]
      : byteTransfer(payload);
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        jobId: this.nextJobId++,
        payload,
        transfer,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  private pump() {
    while (!this.closed && this.waiting.length > 0) {
      let slot = this.slots.find((candidate) => !candidate.current);
      if (!slot && this.slots.length < this.options.size) {
        slot = { worker: this.createWorker(), current: undefined };
        this.listen(slot);
        this.slots.push(slot);
      }
      if (!slot) return;
      const pending = this.waiting.shift()!;
      this.assign(slot, pending);
    }
  }

  private listen(slot: WorkerSlot) {
    slot.worker.on('message', (message: Record<string, unknown>) =>
      this.complete(slot, message),
    );
  }

  private createWorker() {
    const worker = new Worker(this.options.workerScript);
    worker.on('error', (error) => this.failWorker(worker, error));
    worker.on('exit', (code) => {
      if (code !== 0)
        this.failWorker(worker, new EditorError('editor_worker_failed'));
    });
    return worker;
  }

  private assign(slot: WorkerSlot, pending: PendingJob) {
    slot.current = pending;
    pending.timer = setTimeout(
      () => {
        const current = slot.current;
        if (current !== pending) return;
        pending.reject(new EditorError('editor_timeout'));
        this.replaceWorker(slot);
      },
      (pending.payload.timeoutMs as number) || this.options.timeoutMs,
    );
    const message = { ...pending.payload, jobId: pending.jobId };
    slot.worker.postMessage(message, pending.transfer);
  }

  private replaceWorker(slot: WorkerSlot) {
    const pending = slot.current;
    if (pending) {
      if (pending.timer) clearTimeout(pending.timer);
      slot.current = undefined;
    }
    void slot.worker.terminate();
    slot.worker = this.createWorker();
    this.listen(slot);
    this.pump();
  }

  private failWorker(worker: Worker, cause: Error) {
    const slot = this.slots.find((candidate) => candidate.worker === worker);
    if (!slot) return;
    const pending = slot.current;
    if (pending) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(
        cause instanceof EditorError
          ? cause
          : new EditorError('editor_worker_failed'),
      );
    }
    slot.current = undefined;
    if (this.closed) return;
    void slot.worker.terminate();
    const index = this.slots.indexOf(slot);
    if (index >= 0) this.slots.splice(index, 1);
    this.pump();
  }

  private complete(slot: WorkerSlot, message: Record<string, unknown>) {
    const pending = slot.current;
    if (!pending || message.jobId !== pending.jobId) return;
    if (pending.timer) clearTimeout(pending.timer);
    slot.current = undefined;
    if (message.ok === true) pending.resolve(message.result);
    else {
      const code =
        typeof message.code === 'string' &&
        [
          'editor_timeout',
          'editor_queue_full',
          'editor_worker_failed',
          'editor_operation_failed',
          'editor_anchor_not_found',
          'editor_anchor_ambiguous',
          'editor_stale',
          'editor_unsupported_export',
          'editor_fragment_context_missing',
          'editor_fragment_context_ambiguous',
          'editor_fragment_invalid',
          'editor_fragment_oversized',
        ].includes(message.code)
          ? (message.code as ConstructorParameters<typeof EditorError>[0])
          : 'editor_operation_failed';
      pending.reject(new EditorError(code));
    }
    this.pump();
  }

  async close() {
    this.closed = true;
    for (const pending of this.waiting.splice(0))
      pending.reject(new EditorError('editor_worker_failed'));
    await Promise.all(
      this.slots.map(async (slot) => {
        if (slot.current?.timer) clearTimeout(slot.current.timer);
        slot.current?.reject(new EditorError('editor_worker_failed'));
        await slot.worker.terminate();
      }),
    );
  }
}
