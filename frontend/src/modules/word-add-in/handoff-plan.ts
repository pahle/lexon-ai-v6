/**
 * F19 task 5 handoff planning (spec §4.2): pure composition decision for the
 * web handoff route. Given the bootstrap authentication state and the parsed
 * state nonce, decide exactly one action — authentication continuation, ticket
// issuance, or a fail-closed error surface. No decision ever carries or
 * exposes ticket material; tickets exist only after issuance inside the
 * completion flow.
 */
import { buildSigninContinuation } from './handoff-continuation';

export type HandoffAction =
  | { readonly kind: 'issue'; readonly state: string }
  | { readonly kind: 'redirect'; readonly url: string }
  | { readonly kind: 'error'; readonly reason: 'state' | 'unavailable' };

export function planHandoff(input: {
  bootstrapStatus: 'ready' | 'mfa-required' | 'expired' | 'unavailable';
  state: string | null;
}): HandoffAction {
  if (!input.state) return { kind: 'error', reason: 'state' };
  if (input.bootstrapStatus === 'unavailable')
    return { kind: 'error', reason: 'unavailable' };
  if (
    input.bootstrapStatus === 'expired' ||
    input.bootstrapStatus === 'mfa-required'
  ) {
    // Both continuations converge through the authentication chain, which
    // preserves returnTo across factor completion and organization selection.
    return {
      kind: 'redirect',
      url: buildSigninContinuation({ state: input.state }),
    };
  }
  return { kind: 'issue', state: input.state };
}
