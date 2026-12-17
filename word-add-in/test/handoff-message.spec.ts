import { describe, expect, it } from 'vitest';
import {
  createHandoffState,
  parseHandoffMessage,
  HANDOFF_ENVELOPE_TYPE,
  HANDOFF_ENVELOPE_VERSION,
} from '../src/auth/handoff-message.js';

// F19 task 5 add-in message validation proofs (spec §4.2): the task pane
// accepts exactly one versioned stringified-JSON envelope from the exact web
// origin with matching memory-only state. Everything else — wrong or undefined
// origin, invalid JSON, wrong type/version, state mismatch, malformed ticket —
// is the same rejection with no partial application.

const WEB_ORIGIN = 'https://app.lexon.example';

function envelope(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    version: HANDOFF_ENVELOPE_VERSION,
    type: HANDOFF_ENVELOPE_TYPE,
    ticket: 'a'.repeat(43),
    state: 'b'.repeat(43),
    ...overrides,
  });
}

describe('handoff message validation', () => {
  it('accepts a well-formed envelope from the exact web origin with matching state', () => {
    const result = parseHandoffMessage({
      message: envelope(),
      origin: WEB_ORIGIN,
      expectedOrigin: WEB_ORIGIN,
      expectedState: 'b'.repeat(43),
    });
    expect(result).toEqual({ ticket: 'a'.repeat(43) });
  });

  it('rejects wrong origin, undefined origin, and origin suffix tricks identically', () => {
    for (const origin of [
      'https://evil.example',
      'https://app.lexon.example.evil.example',
      'https://app.lexon.example:443@evil.example',
      undefined,
      '',
    ]) {
      const result = parseHandoffMessage({
        message: envelope(),
        origin,
        expectedOrigin: WEB_ORIGIN,
        expectedState: 'b'.repeat(43),
      });
      expect(result).toBeNull();
    }
  });

  it('rejects invalid JSON, wrong type, wrong version, and missing fields', () => {
    for (const message of [
      'not json',
      '{}',
      envelope({ type: 'other' }),
      envelope({ version: 2 }),
      envelope({ ticket: undefined }),
      envelope({ state: undefined }),
      envelope({ ticket: 'short' }),
      envelope({ ticket: 'a'.repeat(43), extra: 'injected' }),
    ]) {
      const result = parseHandoffMessage({
        message,
        origin: WEB_ORIGIN,
        expectedOrigin: WEB_ORIGIN,
        expectedState: 'b'.repeat(43),
      });
      expect(result).toBeNull();
    }
  });

  it('rejects state mismatch and non-string payloads', () => {
    expect(
      parseHandoffMessage({
        message: envelope({ state: 'c'.repeat(43) }),
        origin: WEB_ORIGIN,
        expectedOrigin: WEB_ORIGIN,
        expectedState: 'b'.repeat(43),
      }),
    ).toBeNull();
    expect(
      parseHandoffMessage({
        message: undefined,
        origin: WEB_ORIGIN,
        expectedOrigin: WEB_ORIGIN,
        expectedState: 'b'.repeat(43),
      }),
    ).toBeNull();
  });

  it('generates unpredictable states of sufficient entropy', () => {
    const a = createHandoffState();
    const b = createHandoffState();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(/^[A-Za-z0-9_-]+$/.test(a)).toBe(true);
  });
});
