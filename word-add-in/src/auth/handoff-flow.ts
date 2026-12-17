/**
 * F19 task 5 task-pane handoff flow (spec §4.2/§4.4): memory-only state,
 * fragment-only transport, exact-origin single-message consumption. The
 * dialog opens on the add-in origin callback shell (the Office start-domain
 * rule) which redirects into the web handoff route copying only the
 * non-credential state fragment. Hosts without Dialog Origin 1.1 fail before
 * anything opens — an unsupported host never receives a ticket.
 */
import { createHandoffState, parseHandoffMessage } from './handoff-message.js';

export interface HandoffDialog {
  open(
    url: string,
    onMessage: (args: { message?: string; origin?: string }) => void,
    onClose: () => void,
  ): void;
  close(): void;
  readonly dialogOriginSupported: boolean;
}

export interface AddinSessionShape {
  readonly bearerToken: string;
  readonly bearerExpiresAt: string;
  readonly refreshToken: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly targetOrigin: string;
}

export interface HandoffFlowDependencies {
  readonly dialog: HandoffDialog;
  readonly webOrigin: string;
  readonly addinOrigin: string;
  readonly exchange: (input: {
    ticket: string;
    state: string;
  }) => Promise<AddinSessionShape>;
}

export interface HandoffError extends Error {
  readonly code:
    | 'ADDIN_HOST_UNSUPPORTED'
    | 'ADDIN_HANDOFF_CANCELLED'
    | 'ADDIN_HANDOFF_FAILED';
}

function flowError(code: HandoffError['code'], message: string): HandoffError {
  return Object.assign(new Error(message), { code });
}

export interface HandoffFlow {
  begin(): Promise<AddinSessionShape>;
  pendingState(): string | null;
}

export function createHandoffFlow(
  dependencies: HandoffFlowDependencies,
): HandoffFlow {
  let state: string | null = null;
  let settled = false;

  return {
    pendingState() {
      return state;
    },
    begin() {
      if (!dependencies.dialog.dialogOriginSupported) {
        return Promise.reject(
          flowError(
            'ADDIN_HOST_UNSUPPORTED',
            'This Word host cannot perform a secure sign-in handoff.',
          ),
        );
      }
      state = createHandoffState();
      settled = false;
      const expectedState = state;
      const start = new URL('/dialog-callback.html', dependencies.addinOrigin);
      start.hash = new URLSearchParams({ state: expectedState }).toString();
      return new Promise<AddinSessionShape>((resolve, reject) => {
        const settle = () => {
          settled = true;
          state = null;
        };
        dependencies.dialog.open(
          start.toString(),
          (args) => {
            if (settled) return;
            const parsed = parseHandoffMessage({
              message: args.message,
              origin: args.origin,
              expectedOrigin: dependencies.webOrigin,
              expectedState,
            });
            // Invalid messages are ignored — the dialog stays open for the
            // legitimate envelope; only completion or close ends the flow.
            if (!parsed) return;
            settle();
            dependencies.dialog.close();
            dependencies
              .exchange({ ticket: parsed.ticket, state: expectedState })
              .then(resolve, (error: unknown) =>
                reject(
                  flowError(
                    'ADDIN_HANDOFF_FAILED',
                    error instanceof Error ? error.message : 'Exchange failed',
                  ),
                ),
              );
          },
          () => {
            if (settled) return;
            settle();
            reject(
              flowError(
                'ADDIN_HANDOFF_CANCELLED',
                'Sign-in was cancelled before completion.',
              ),
            );
          },
        );
      });
    },
  };
}
