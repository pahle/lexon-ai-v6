'use client';
import { useEffect, useRef, useState } from 'react';
import { parseHandoffState } from '../../../modules/word-add-in/handoff-continuation';
import { planHandoff } from '../../../modules/word-add-in/handoff-plan';
import {
  createDialogMessenger,
  type DialogUi,
} from '../../../modules/word-add-in/dialog-messenger';

/**
 * F19 task 5 web handoff client (spec §4.2): runs inside the Office dialog —
// authenticated continuation first, then exactly one ticket issuance and one
 * Dialog Origin envelope delivery. The ticket exists only in memory between
 * the fetch response and messageParent: it is never rendered, logged,
// persisted, or placed in any URL.
 */
type Phase =
  | { readonly kind: 'starting' }
  | { readonly kind: 'delivering' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'failed'; readonly message: string };

declare global {
  interface Window {
    Office?: {
      context?: {
        ui?: DialogUi;
        requirements?: {
          isSetSupported(name: string, version?: string): boolean;
        };
      };
    };
  }
}

export function HandoffClient({
  bootstrapStatus,
}: {
  bootstrapStatus: 'ready' | 'mfa-required' | 'expired' | 'unavailable';
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const state = parseHandoffState({
      hash: window.location.hash,
      query: Object.fromEntries(
        new URLSearchParams(window.location.search).entries(),
      ),
    });
    const action = planHandoff({ bootstrapStatus, state });
    if (action.kind === 'error') {
      setPhase({
        kind: 'failed',
        message:
          action.reason === 'state'
            ? 'This sign-in link is incomplete. Close the dialog and open it again from the Lexon task pane.'
            : 'Lexon is temporarily unavailable. Close the dialog and try again.',
      });
      return;
    }
    if (action.kind === 'redirect') {
      window.location.replace(action.url);
      return;
    }
    setPhase({ kind: 'delivering' });
    void (async () => {
      try {
        const response = await fetch('/api/word-addin/handoff-tickets', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ state: action.state }),
        });
        if (!response.ok) throw new Error('issuance failed');
        const issued = (await response.json()) as {
          ticket: string;
          targetOrigin: string;
        };
        const ui = window.Office?.context?.ui;
        if (!ui) throw new Error('dialog host unavailable');
        const requirements = window.Office?.context?.requirements;
        const result = createDialogMessenger({
          ui,
          ...(requirements ? { requirements } : {}),
        }).deliver({
          ticket: issued.ticket,
          state: action.state,
          targetOrigin: issued.targetOrigin,
        });
        if (result === 'sent') {
          setPhase({ kind: 'completed' });
          return;
        }
        throw new Error(
          result === 'unsupported' ? 'unsupported host' : 'delivery refused',
        );
      } catch {
        setPhase({
          kind: 'failed',
          message:
            'The secure sign-in could not be completed in this host. Close the dialog and try again.',
        });
      }
    })();
  }, [bootstrapStatus]);

  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-semibold">Lexon sign-in</h1>
        {phase.kind === 'completed' ? (
          <p>Sign-in complete. This dialog will close automatically.</p>
        ) : phase.kind === 'failed' ? (
          <p role="alert">{phase.message}</p>
        ) : (
          <p>Completing secure sign-in…</p>
        )}
      </div>
    </main>
  );
}
