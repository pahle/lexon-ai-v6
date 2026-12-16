import type { Scheduler } from './types';

export type EditorAutosaveStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: Date }
  | { readonly kind: 'retrying'; readonly attempt: number }
  | { readonly kind: 'terminal-error'; readonly error: unknown };

const browserScheduler: Scheduler = {
  setTimeout: (callback, delayMs) =>
    globalThis.setTimeout(callback, delayMs) as unknown as number,
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

function terminal(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'terminal' in error &&
    error.terminal === true
  )
    return true;
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : null;
  return status !== null && status >= 400 && status < 500;
}

/** Coalesces document bytes and serializes uploads. Terminal server failures
 * stop automatic retry while retaining the latest bytes for explicit save or
 * branch recovery; they are never silently discarded. */
export class EditorAutosave {
  private latest: Uint8Array | null = null;
  private running = false;
  private halted = false;
  private timer: number | null = null;
  private retries = 0;

  constructor(
    private readonly options: {
      readonly save: (bytes: Uint8Array) => Promise<unknown>;
      readonly onStatus?: (status: EditorAutosaveStatus) => void;
      readonly scheduler?: Scheduler;
      readonly debounceMs?: number;
      readonly retryBaseMs?: number;
      readonly maxRetries?: number;
    },
  ) {}

  enqueue(bytes: Uint8Array) {
    this.latest = bytes;
    if (this.halted || this.running || this.timer !== null) return;
    this.schedule(this.options.debounceMs ?? 1000);
  }

  latestBytes() {
    return this.latest;
  }

  dispose() {
    if (this.timer !== null) this.scheduler().clearTimeout(this.timer);
    this.timer = null;
    this.halted = true;
  }

  private scheduler() {
    return this.options.scheduler ?? browserScheduler;
  }

  private status(status: EditorAutosaveStatus) {
    this.options.onStatus?.(status);
  }

  private schedule(delay: number) {
    if (this.timer !== null) this.scheduler().clearTimeout(this.timer);
    this.timer = this.scheduler().setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delay);
  }

  private async flush() {
    if (this.running || this.halted || this.latest === null) return;
    const bytes = this.latest;
    this.running = true;
    this.status({ kind: 'saving' });
    try {
      await this.options.save(bytes);
      this.retries = 0;
      if (this.latest !== bytes) {
        this.status({ kind: 'saving' });
      } else {
        this.status({ kind: 'saved', at: new Date() });
      }
    } catch (error) {
      if (terminal(error)) {
        this.halted = true;
        this.status({ kind: 'terminal-error', error });
        return;
      }
      this.retries += 1;
      if (this.retries > (this.options.maxRetries ?? 3)) {
        this.halted = true;
        this.status({ kind: 'terminal-error', error });
        return;
      }
      this.status({ kind: 'retrying', attempt: this.retries });
      this.schedule((this.options.retryBaseMs ?? 1000) * this.retries);
      return;
    } finally {
      this.running = false;
    }
    if (this.latest !== bytes && !this.halted) this.schedule(0);
  }
}
