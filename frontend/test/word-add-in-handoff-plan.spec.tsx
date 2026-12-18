import { describe, expect, it } from 'vitest';
import { planHandoff } from '../src/modules/word-add-in/handoff-plan';

const STATE = 'a'.repeat(43);

describe('handoff planning', () => {
  it('issues for authenticated sessions with valid state', () => {
    expect(planHandoff({ bootstrapStatus: 'ready', state: STATE })).toEqual({
      kind: 'issue',
      state: STATE,
    });
  });

  it('redirects expired and mfa-required sessions into the continuation chain', () => {
    for (const bootstrapStatus of ['expired', 'mfa-required'] as const) {
      const action = planHandoff({ bootstrapStatus, state: STATE });
      expect(action.kind).toBe('redirect');
      if (action.kind === 'redirect') {
        expect(action.url).toContain('/sign-in?returnTo=');
        expect(decodeURIComponent(action.url)).toContain(STATE);
        expect(action.url).not.toContain('ticket');
      }
    }
  });

  it('fails closed on missing state and unavailable backends', () => {
    expect(planHandoff({ bootstrapStatus: 'ready', state: null })).toEqual({
      kind: 'error',
      reason: 'state',
    });
    expect(
      planHandoff({ bootstrapStatus: 'unavailable', state: STATE }),
    ).toEqual({
      kind: 'error',
      reason: 'unavailable',
    });
  });
});
