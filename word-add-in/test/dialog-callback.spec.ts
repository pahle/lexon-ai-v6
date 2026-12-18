import { describe, expect, it } from 'vitest';
import { resolveHandoffRedirect } from '../src/dialog/callback-redirect.js';

// F19 task 5 dialog-callback shell proofs: the same-origin start page copies
// only the non-credential state fragment into the web handoff route. It never
// reads query strings, never extracts tickets, and fails closed on malformed
// input.

const WEB_ORIGIN = 'https://app.lexon.example';

describe('dialog callback redirect resolution', () => {
  it('copies the state fragment to the web handoff route exactly', () => {
    const state = 'a'.repeat(43);
    const target = resolveHandoffRedirect({
      hash: `#state=${state}`,
      webOrigin: WEB_ORIGIN,
    });
    expect(target).toBe(`${WEB_ORIGIN}/word-add-in/handoff#state=${state}`);
  });

  it('preserves the web origin path prefix when configured', () => {
    const state = 'a'.repeat(43);
    const target = resolveHandoffRedirect({
      hash: `#state=${state}`,
      webOrigin: WEB_ORIGIN,
    });
    const url = new URL(target!);
    expect(url.origin).toBe(WEB_ORIGIN);
    expect(url.search).toBe('');
  });

  it('fails closed on missing, malformed, or query-carried state', () => {
    expect(
      resolveHandoffRedirect({ hash: '', webOrigin: WEB_ORIGIN }),
    ).toBeNull();
    expect(
      resolveHandoffRedirect({ hash: '#', webOrigin: WEB_ORIGIN }),
    ).toBeNull();
    expect(
      resolveHandoffRedirect({ hash: '#state=short', webOrigin: WEB_ORIGIN }),
    ).toBeNull();
    expect(
      resolveHandoffRedirect({ hash: '#other=x', webOrigin: WEB_ORIGIN }),
    ).toBeNull();
    expect(
      resolveHandoffRedirect({
        hash: `#state=${'a'.repeat(43)}`,
        webOrigin: 'not a url',
      }),
    ).toBeNull();
  });

  it('never produces a URL carrying ticket material', () => {
    const state = 'a'.repeat(43);
    const target = resolveHandoffRedirect({
      hash: `#state=${state}&ticket=should-be-ignored`,
      webOrigin: WEB_ORIGIN,
    });
    // Extra fragment keys are not copied — only the state parameter.
    expect(target).not.toContain('ticket');
    expect(target).not.toContain('should-be-ignored');
  });
});
