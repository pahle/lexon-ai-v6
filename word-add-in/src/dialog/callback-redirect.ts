/**
 * F19 task 5 dialog-callback redirect resolution (spec §4.2): the same-origin
 * shell copies exactly one non-credential parameter — the handoff state — from
 * its fragment into the web handoff route. Fragments never reach servers or
 * access logs; tickets never travel this path at all. Anything malformed
 * fails closed with null and the shell shows its unsupported/error state.
 */
const STATE_PATTERN = /^[A-Za-z0-9_-]{43,86}$/;

export function resolveHandoffRedirect(input: {
  hash: string;
  webOrigin: string;
}): string | null {
  if (!input.hash || input.hash.length < 2 || !input.hash.startsWith('#'))
    return null;
  let webOrigin: URL;
  try {
    webOrigin = new URL(input.webOrigin);
  } catch {
    return null;
  }
  if (webOrigin.protocol !== 'https:') return null;
  const params = new URLSearchParams(input.hash.slice(1));
  const state = params.get('state');
  if (!state || !STATE_PATTERN.test(state)) return null;
  const target = new URL('/word-add-in/handoff', webOrigin);
  target.hash = new URLSearchParams({ state }).toString();
  return target.toString();
}
