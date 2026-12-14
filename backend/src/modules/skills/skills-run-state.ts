// Per-run skills tool state (F21 spec S5): lazy per-run entries on a
// module-level map with TTL reaping plus a size cap — mirrors the F11
// web-run-state discipline. Carries the distinct-skill load cap (5) and the
// reference read cap (10). Repeat loads of an already-loaded skill return
// the cached body idempotently and never consume budget. Pure logic —
// I/O-free so the policy is testable in isolation.

export const SKILL_RUN_STATE_TTL_MS = 2 * 60 * 60 * 1000;
export const SKILL_RUN_STATE_CAP = 1_000;
export const SKILL_LOAD_BUDGET = 5;
export const SKILL_REFERENCE_BUDGET = 10;

interface SkillRunEntry {
  readonly loadedSkills: Map<string, { body: string; references: string[] }>;
  referenceReads: number;
  touched: number;
}

export class SkillRunStateStore {
  readonly #entries = new Map<string, SkillRunEntry>();

  #entry(runId: string, create: boolean): SkillRunEntry | undefined {
    const existing = this.#entries.get(runId);
    if (existing) {
      existing.touched = Date.now();
      return existing;
    }
    if (!create) return undefined;
    if (this.#entries.size >= SKILL_RUN_STATE_CAP) {
      const oldest = [...this.#entries.entries()].sort(
        (a, b) => a[1].touched - b[1].touched,
      )[0];
      if (oldest) this.#entries.delete(oldest[0]);
    }
    const created: SkillRunEntry = {
      loadedSkills: new Map(),
      referenceReads: 0,
      touched: Date.now(),
    };
    this.#entries.set(runId, created);
    return created;
  }

  /** Returns the cached load when the skill was already loaded this run —
   * repeat loads are free and byte-identical (spec S5 idempotency). */
  cachedLoad(
    runId: string,
    name: string,
  ): { body: string; references: string[] } | null {
    return this.#entry(runId, false)?.loadedSkills.get(name) ?? null;
  }

  /** True when a NEW distinct skill may load; false when the cap of 5
   * distinct skills per run is exhausted. */
  consumeLoadBudget(
    runId: string,
    name: string,
    body: string,
    references: string[],
  ): boolean {
    const entry = this.#entry(runId, true)!;
    if (entry.loadedSkills.has(name)) return true;
    if (entry.loadedSkills.size >= SKILL_LOAD_BUDGET) return false;
    entry.loadedSkills.set(name, { body, references });
    return true;
  }

  consumeReferenceBudget(runId: string): boolean {
    const entry = this.#entry(runId, true)!;
    if (entry.referenceReads >= SKILL_REFERENCE_BUDGET) return false;
    entry.referenceReads += 1;
    return true;
  }

  reap(now = Date.now()): void {
    for (const [runId, entry] of this.#entries)
      if (now - entry.touched > SKILL_RUN_STATE_TTL_MS)
        this.#entries.delete(runId);
  }
}

export const skillRunStates = new SkillRunStateStore();
