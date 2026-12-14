import { describe, expect, it } from 'vitest';
import {
  SKILL_LOAD_BUDGET,
  SKILL_REFERENCE_BUDGET,
  SKILL_RUN_STATE_TTL_MS,
  SkillRunStateStore,
} from '../../src/modules/skills/skills-run-state.js';

// F21 spec S5: per-run tool budgets — 5 distinct skill loads and 10 reference
// reads per run, repeat loads idempotent and free, TTL reaping prevents
// unbounded growth. Pure logic, no I/O.

describe('SkillRunStateStore', () => {
  it('caps distinct skill loads at 5 per run', () => {
    const store = new SkillRunStateStore();
    for (let i = 0; i < SKILL_LOAD_BUDGET; i++)
      expect(store.consumeLoadBudget('run-1', `skill-${i}`, 'body', [])).toBe(
        true,
      );
    expect(store.consumeLoadBudget('run-1', 'skill-extra', 'body', [])).toBe(
      false,
    );
  });

  it('repeat loads of an already-loaded skill never consume budget', () => {
    const store = new SkillRunStateStore();
    expect(store.consumeLoadBudget('run-1', 'alpha', 'body-a', [])).toBe(true);
    for (let i = 0; i < SKILL_LOAD_BUDGET - 1; i++)
      store.consumeLoadBudget('run-1', `other-${i}`, 'body', []);
    // budget now full — but alpha is already loaded, so it stays admissible
    expect(store.consumeLoadBudget('run-1', 'alpha', 'body-a', [])).toBe(true);
    expect(store.cachedLoad('run-1', 'alpha')).toEqual({
      body: 'body-a',
      references: [],
    });
  });

  it('cached loads are byte-identical across repeats', () => {
    const store = new SkillRunStateStore();
    store.consumeLoadBudget('run-1', 'alpha', 'the-exact-body', [
      'references/x.md',
    ]);
    expect(store.cachedLoad('run-1', 'alpha')?.body).toBe('the-exact-body');
    expect(store.cachedLoad('run-1', 'alpha')?.references).toEqual([
      'references/x.md',
    ]);
    expect(store.cachedLoad('run-1', 'never-loaded')).toBeNull();
  });

  it('caps reference reads at 10 per run', () => {
    const store = new SkillRunStateStore();
    for (let i = 0; i < SKILL_REFERENCE_BUDGET; i++)
      expect(store.consumeReferenceBudget('run-1')).toBe(true);
    expect(store.consumeReferenceBudget('run-1')).toBe(false);
  });

  it('tracks budgets independently per run', () => {
    const store = new SkillRunStateStore();
    for (let i = 0; i < SKILL_LOAD_BUDGET; i++)
      store.consumeLoadBudget('run-1', `skill-${i}`, 'body', []);
    expect(store.consumeLoadBudget('run-1', 'extra', 'body', [])).toBe(false);
    expect(store.consumeLoadBudget('run-2', 'extra', 'body', [])).toBe(true);
  });

  it('reaps entries past the TTL', () => {
    const store = new SkillRunStateStore();
    store.consumeLoadBudget('run-1', 'alpha', 'body', []);
    store.reap(Date.now() + SKILL_RUN_STATE_TTL_MS + 1);
    expect(store.cachedLoad('run-1', 'alpha')).toBeNull();
  });
});
