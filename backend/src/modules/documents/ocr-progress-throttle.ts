/** F7.1 task 10 step 7b (spec §4.5, reviewer addition A2) — the invalidation
 * throttle as a backend property. F7's invalidation channel is client-side
 * polling over ETag'd responses: every mutation of the OCR progress columns
 * IS an invalidation event once the fields ride the document responses, so
 * the bounded-emission contract lives exactly here, in the write path — a
 * long OCR emits a handful of row mutations rather than one per page.
 *
 * Semantics: reports inside one interval are coalesced — dropped, not queued,
 * because the next permitted write carries the newest count anyway. The
 * terminal flush always lands the final count exactly once, and a flush with
 * nothing outstanding is a no-op. Writes are best-effort: progress is
 * observability, the terminal state machine transition is authoritative, so
 * a failed write is swallowed and never fails the job. The clock and the
 * write are injected, so the coalescing proof runs on a fake clock without
 * touching a database. */
export class OcrProgressThrottle {
  #lastWriteAt: number | null = null;
  #latest: number | null = null;
  #inflight: Promise<unknown> = Promise.resolve();
  readonly #intervalMs: number;
  readonly #now: () => number;
  readonly #write: (done: number) => Promise<void>;

  constructor(options: {
    intervalMs: number;
    now?: () => number;
    write: (done: number) => Promise<void>;
  }) {
    this.#intervalMs = options.intervalMs;
    this.#now = options.now ?? Date.now;
    this.#write = options.write;
  }

  report(done: number): void {
    this.#latest = done;
    const now = this.#now();
    if (
      this.#lastWriteAt !== null &&
      now - this.#lastWriteAt < this.#intervalMs
    )
      return;
    this.#emit();
  }

  /** Terminal write: lands the newest count exactly once even inside the
   * interval, then disarms — a second flush writes nothing. */
  async flush(): Promise<void> {
    await this.#inflight;
    if (this.#latest === null) return;
    const outstanding = this.#latest;
    this.#latest = null;
    this.#lastWriteAt = this.#now();
    await this.#invoke(outstanding);
  }

  #emit(): void {
    const outstanding = this.#latest;
    if (outstanding === null) return;
    this.#latest = null;
    this.#lastWriteAt = this.#now();
    // The write is invoked synchronously so its effects are ordered exactly
    // with the reports; only its completion is tracked for flush.
    this.#inflight = Promise.all([
      this.#inflight,
      this.#invoke(outstanding),
    ]).then(() => undefined);
  }

  async #invoke(done: number): Promise<void> {
    try {
      await this.#write(done);
    } catch {
      // Best-effort by contract — see the class documentation.
    }
  }
}
