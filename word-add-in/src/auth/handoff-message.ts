/**
 * F19 task 5: versioned ticket-envelope validation for the dialog handoff
 * (spec §4.2). The web dialog sends exactly one stringified-JSON envelope
// through Dialog Origin 1.1 `messageParent`; the task pane accepts it only
 * from the exact configured web origin with the memory-only state it minted.
 * Every deviation returns null — callers apply nothing partially and close
 * the dialog surface uniformly.
 */
export const HANDOFF_ENVELOPE_VERSION = 1;
export const HANDOFF_ENVELOPE_TYPE = 'lexon.addin.handoff';

const CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{43,86}$/;

export function createHandoffState(): string {
  // Browser-runtime entropy — the add-in bundle must not depend on Node
  // builtins. 256 bits, base64url alphabet.
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export interface HandoffMessageInput {
  readonly message: unknown;
  readonly origin: string | undefined;
  readonly expectedOrigin: string;
  readonly expectedState: string;
}

export function parseHandoffMessage(
  input: HandoffMessageInput,
): { ticket: string } | null {
  // Exact-origin comparison: no suffixes, no normalization, no defaults.
  if (!input.origin || input.origin !== input.expectedOrigin) return null;
  if (typeof input.message !== 'string' || input.message.length > 4096)
    return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.message);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    return null;
  const envelope = parsed as Record<string, unknown>;
  // Strict shape: exactly the versioned fields, nothing else — an attacker
  // cannot smuggle extra instructions in the envelope.
  const keys = Object.keys(envelope).sort();
  if (keys.join(',') !== 'state,ticket,type,version') return null;
  if (envelope.version !== HANDOFF_ENVELOPE_VERSION) return null;
  if (envelope.type !== HANDOFF_ENVELOPE_TYPE) return null;
  if (
    typeof envelope.ticket !== 'string' ||
    !CREDENTIAL_PATTERN.test(envelope.ticket)
  )
    return null;
  if (
    typeof envelope.state !== 'string' ||
    envelope.state !== input.expectedState
  )
    return null;
  return { ticket: envelope.ticket };
}
