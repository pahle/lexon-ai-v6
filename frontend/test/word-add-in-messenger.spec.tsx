import { describe, expect, it, vi } from 'vitest';
import {
  buildTicketEnvelope,
  createDialogMessenger,
} from '../src/modules/word-add-in/dialog-messenger';

// F19 task 5 dialog messenger proofs (spec §4.2): exactly one versioned
// stringified-JSON envelope travels through Dialog Origin 1.1 messageParent
// with the exact server-supplied targetOrigin. Client-supplied origins are
// never trusted; unsupported hosts emit nothing.

const TICKET = 'a'.repeat(43);
const STATE = 'b'.repeat(43);
const TARGET = 'https://addin.lexon.example';

describe('ticket envelope construction', () => {
  it('builds the versioned stringified envelope', () => {
    const raw = buildTicketEnvelope({ ticket: TICKET, state: STATE });
    expect(typeof raw).toBe('string');
    expect(JSON.parse(raw)).toEqual({
      version: 1,
      type: 'lexon.addin.handoff',
      ticket: TICKET,
      state: STATE,
    });
  });
});

describe('dialog messenger transport', () => {
  function fakeUi() {
    return {
      messageParent: vi.fn(),
      isSetSupported: vi.fn((name: string, version?: string) => true),
    };
  }

  it('sends exactly one envelope with the exact server targetOrigin', () => {
    const ui = fakeUi();
    const messenger = createDialogMessenger({ ui });
    const result = messenger.deliver({
      ticket: TICKET,
      state: STATE,
      targetOrigin: TARGET,
    });
    expect(result).toBe('sent');
    expect(ui.messageParent).toHaveBeenCalledTimes(1);
    const [payload, options] = ui.messageParent.mock.calls[0]!;
    expect(typeof payload).toBe('string');
    expect(JSON.parse(payload as string).ticket).toBe(TICKET);
    expect(options).toEqual({ targetOrigin: TARGET });
  });

  it('emits nothing when Dialog Origin is unsupported', () => {
    const ui = fakeUi();
    ui.isSetSupported.mockImplementation(
      (name: string) => name !== 'DialogOrigin',
    );
    const messenger = createDialogMessenger({ ui });
    const result = messenger.deliver({
      ticket: TICKET,
      state: STATE,
      targetOrigin: TARGET,
    });
    expect(result).toBe('unsupported');
    expect(ui.messageParent).not.toHaveBeenCalled();
  });

  it('refuses client-controlled or malformed target origins', () => {
    const ui = fakeUi();
    const messenger = createDialogMessenger({ ui });
    // Structural rejection: the exactness guarantee comes from the server
    // configuration, so the messenger refuses everything structurally invalid.
    for (const bad of [
      '',
      'http://addin.lexon.example',
      'https://user@addin.lexon.example',
      'https://addin.lexon.example/path',
      'https://addin.lexon.example/?x=1',
      '*',
      'null',
    ]) {
      expect(
        messenger.deliver({ ticket: TICKET, state: STATE, targetOrigin: bad }),
      ).toBe('refused');
    }
    expect(ui.messageParent).not.toHaveBeenCalled();
  });

  it('never sends twice for the same handoff completion', () => {
    const ui = fakeUi();
    const messenger = createDialogMessenger({ ui });
    messenger.deliver({ ticket: TICKET, state: STATE, targetOrigin: TARGET });
    const second = messenger.deliver({
      ticket: TICKET,
      state: STATE,
      targetOrigin: TARGET,
    });
    expect(second).toBe('already-sent');
    expect(ui.messageParent).toHaveBeenCalledTimes(1);
  });
});
