import { describe, expect, it } from 'vitest';
import {
  parseHandoffState,
  buildSigninContinuation,
  buildHandoffUrl,
} from '../src/modules/word-add-in/handoff-continuation';

// F19 task 5 web handoff continuation proofs: the non-credential state
// survives the sign-in/2FA/org-selection continuation chain exactly. Tickets
// never appear in any URL — only the client-generated state nonce does.

const STATE = 'a'.repeat(43);

describe('handoff state parsing', () => {
  it('accepts state from the fragment on first entry', () => {
    expect(parseHandoffState({ hash: `#state=${STATE}`, query: {} })).toBe(
      STATE,
    );
  });

  it('accepts state from the query on continuation return', () => {
    expect(parseHandoffState({ hash: '', query: { state: STATE } })).toBe(
      STATE,
    );
  });

  it('rejects missing, malformed, and conflicting state', () => {
    expect(parseHandoffState({ hash: '', query: {} })).toBeNull();
    expect(parseHandoffState({ hash: '#state=short', query: {} })).toBeNull();
    // Fragment and query disagreeing is a tamper signal — fail closed.
    expect(
      parseHandoffState({
        hash: `#state=${STATE}`,
        query: { state: 'b'.repeat(43) },
      }),
    ).toBeNull();
    expect(
      parseHandoffState({ hash: `#state=${STATE}`, query: { state: STATE } }),
    ).toBe(STATE);
  });
});

describe('sign-in continuation construction', () => {
  it('carries the state through returnTo exactly', () => {
    const target = buildSigninContinuation({ state: STATE });
    expect(target).toContain('/sign-in?');
    const url = new URL(target, 'https://app.lexon.example');
    const returnTo = url.searchParams.get('returnTo')!;
    expect(returnTo).toBeTruthy();
    const decoded = new URL(returnTo, 'https://app.lexon.example');
    expect(decoded.pathname).toBe('/word-add-in/handoff');
    expect(decoded.searchParams.get('state')).toBe(STATE);
  });

  it('handoff URLs carry state in the query for continuation and never tickets', () => {
    const url = buildHandoffUrl({ state: STATE });
    expect(url).toBe(`/word-add-in/handoff?state=${STATE}`);
    expect(url).not.toContain('ticket');
  });
});
