/**
 * F19 task 5 web handoff continuation (spec §4.2): the client-generated state
 * nonce enters through the fragment on first load — fragments never reach the
 * server or access logs — and is carried through the authentication
 * continuation chain as an explicit query parameter. State is a non-credential
// nonce; tickets never appear in any URL, redirect, or persisted state.
 */
const STATE_PATTERN = /^[A-Za-z0-9_-]{43,86}$/;

function validState(value: string | null): string | null {
  return value && STATE_PATTERN.test(value) ? value : null;
}

export function parseHandoffState(input: {
  hash: string;
  query: { state?: string | undefined };
}): string | null {
  const fromHash = input.hash.startsWith('#')
    ? validState(new URLSearchParams(input.hash.slice(1)).get('state'))
    : null;
  const fromQuery = validState(input.query.state ?? null);
  if (fromHash && fromQuery && fromHash !== fromQuery) return null;
  return fromHash ?? fromQuery;
}

export function buildHandoffUrl(input: { state: string }): string {
  return `/word-add-in/handoff?state=${encodeURIComponent(input.state)}`;
}

export function buildSigninContinuation(input: { state: string }): string {
  return `/sign-in?returnTo=${encodeURIComponent(buildHandoffUrl(input))}`;
}
