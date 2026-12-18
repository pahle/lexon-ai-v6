/**
 * F19 task 5 dialog messenger (spec §4.2): the ticket crosses to the add-in
 * exactly once as a versioned stringified-JSON envelope through Dialog
 * Origin 1.1 `Office.context.ui.messageParent` with the exact server-supplied
 * target origin. Hosts lacking Dialog Origin support emit nothing — a ticket
 * may never travel an unauthenticated channel.
 */
export const ENVELOPE_VERSION = 1;
export const ENVELOPE_TYPE = 'lexon.addin.handoff';

export function buildTicketEnvelope(input: {
  ticket: string;
  state: string;
}): string {
  return JSON.stringify({
    version: ENVELOPE_VERSION,
    type: ENVELOPE_TYPE,
    ticket: input.ticket,
    state: input.state,
  });
}

export interface DialogUi {
  messageParent(message: string, options?: { targetOrigin?: string }): void;
  isSetSupported?(name: string, version?: string): boolean;
}

export interface DialogRequirements {
  isSetSupported(name: string, version?: string): boolean;
}

export type DeliverResult = 'sent' | 'unsupported' | 'refused' | 'already-sent';

function validTargetOrigin(value: string): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (url.pathname === '/' || url.pathname === '') &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function createDialogMessenger(deps: {
  ui: DialogUi;
  requirements?: DialogRequirements;
}): {
  deliver(input: {
    ticket: string;
    state: string;
    targetOrigin: string;
  }): DeliverResult;
} {
  let sent = false;
  return {
    deliver(input) {
      if (sent) return 'already-sent';
      // Dialog Origin 1.1 is mandatory: without it the message origin cannot
      // be validated by the receiver and no ticket may travel.
      const supported = deps.requirements?.isSetSupported
        ? deps.requirements.isSetSupported('DialogOrigin', '1.1')
        : deps.ui.isSetSupported?.('DialogOrigin', '1.1') === true;
      if (!supported) return 'unsupported';
      // The target origin is the server-supplied exact add-in origin — never
      // a client- or task-pane-supplied value.
      if (!validTargetOrigin(input.targetOrigin)) return 'refused';
      sent = true;
      deps.ui.messageParent(
        buildTicketEnvelope({ ticket: input.ticket, state: input.state }),
        { targetOrigin: input.targetOrigin },
      );
      return 'sent';
    },
  };
}
