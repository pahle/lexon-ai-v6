import type { EditorLockApi, EditorLockWire } from './types';

/** Owns one editor lease. Heartbeats fail closed: a terminal heartbeat error
 * stops future writes and is surfaced so the shell can preserve local bytes. */
export class EditorLockController {
  private lease: EditorLockWire | null = null;
  private interval: ReturnType<typeof globalThis.setInterval> | null = null;
  private stopped = false;

  constructor(
    private readonly api: EditorLockApi,
    private readonly options: {
      readonly intervalMs?: number;
      readonly onError?: (error: unknown) => void;
    } = {},
  ) {}

  get current() {
    return this.lease;
  }

  async acquire() {
    if (this.lease) return this.lease;
    const lease = await this.api.acquireLock();
    if (this.stopped) {
      void this.api.releaseLock(lease.leaseToken).catch(() => undefined);
      throw new Error('Editor lock controller was released during acquire');
    }
    this.lease = lease;
    this.interval = globalThis.setInterval(() => {
      void this.heartbeat();
    }, this.options.intervalMs ?? 30_000);
    return lease;
  }

  private async heartbeat() {
    if (!this.lease || this.interval === null) return;
    try {
      this.lease = await this.api.heartbeatLock(this.lease.leaseToken);
    } catch (error) {
      if (this.interval !== null) globalThis.clearInterval(this.interval);
      this.interval = null;
      this.options.onError?.(error);
    }
  }

  async release() {
    this.stopped = true;
    if (this.interval !== null) globalThis.clearInterval(this.interval);
    this.interval = null;
    const lease = this.lease;
    this.lease = null;
    if (!lease) return;
    try {
      await this.api.releaseLock(lease.leaseToken);
    } catch {
      // Best-effort release: the lease expiry is the authoritative backstop.
    }
  }
}
