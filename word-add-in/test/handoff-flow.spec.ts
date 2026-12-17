import { describe, expect, it, vi } from 'vitest';
import { createHandoffFlow } from '../src/auth/handoff-flow.js';
import {
  HANDOFF_ENVELOPE_TYPE,
  HANDOFF_ENVELOPE_VERSION,
} from '../src/auth/handoff-message.js';

// F19 task 5 task-pane handoff flow proofs: memory-only state, exact-origin
// single-message consumption, dialog lifecycle, unsupported-host behavior.

const WEB_ORIGIN = 'https://app.lexon.example';
const ADDIN_ORIGIN = 'https://addin.lexon.example';

function harness(options: { dialogOriginSupported?: boolean } = {}) {
  const messages: ((args: { message?: string; origin?: string }) => void)[] =
    [];
  const closed = vi.fn();
  const openedUrls: string[] = [];
  const dialog = {
    open: vi.fn(
      (
        url: string,
        handler: (args: { message?: string; origin?: string }) => void,
        closeHandler: () => void,
      ) => {
        openedUrls.push(url);
        messages.push(handler);
        harnessApi.closeHandler = closeHandler;
      },
    ),
    close: closed,
    dialogOriginSupported: options.dialogOriginSupported ?? true,
  };
  const exchanged: { ticket: string; state: string }[] = [];
  const harnessApi: {
    closeHandler?: () => void;
  } = {};
  const flow = createHandoffFlow({
    dialog,
    webOrigin: WEB_ORIGIN,
    addinOrigin: ADDIN_ORIGIN,
    exchange: async (input: { ticket: string; state: string }) => {
      exchanged.push(input);
      return {
        bearerToken: 'bearer',
        bearerExpiresAt: 'x',
        refreshToken: 'r',
        userId: 'u',
        organizationId: 'o',
        targetOrigin: ADDIN_ORIGIN,
      };
    },
  });
  return { flow, dialog, openedUrls, messages, exchanged, closed, harnessApi };
}

function envelopeFor(ticket: string, state: string) {
  return JSON.stringify({
    version: HANDOFF_ENVELOPE_VERSION,
    type: HANDOFF_ENVELOPE_TYPE,
    ticket,
    state,
  });
}

describe('handoff flow state machine', () => {
  it('opens the dialog on the add-in origin callback shell with the state fragment', async () => {
    const { flow, openedUrls } = harness();
    void flow.begin();
    expect(openedUrls).toHaveLength(1);
    const url = new URL(openedUrls[0]!);
    expect(url.origin).toBe(ADDIN_ORIGIN);
    expect(url.pathname).toBe('/dialog-callback.html');
    // State travels in the fragment — never the query string (fragments are
    // not sent to servers or logged in access logs).
    const state = new URLSearchParams(url.hash.slice(1)).get('state');
    expect(state).toBeTruthy();
    expect(url.search).toBe('');
    expect(state!.length).toBeGreaterThanOrEqual(43);
  });

  it('exchanges exactly one valid message and closes the dialog', async () => {
    const { flow, messages, exchanged, closed } = harness();
    const sessionPromise = flow.begin();
    const state = flow.pendingState()!;
    messages[0]!({
      message: envelopeFor('t'.repeat(43), state),
      origin: WEB_ORIGIN,
    });
    const session = await sessionPromise;
    expect(exchanged).toHaveLength(1);
    expect(exchanged[0]!.ticket).toBe('t'.repeat(43));
    expect(session.bearerToken).toBe('bearer');
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('ignores messages from wrong origins while staying open for the real one', async () => {
    const { flow, messages, exchanged } = harness();
    const sessionPromise = flow.begin();
    const state = flow.pendingState()!;
    messages[0]!({
      message: envelopeFor('x'.repeat(43), state),
      origin: 'https://evil.example',
    });
    expect(exchanged).toHaveLength(0);
    // The real message still completes the flow.
    messages[0]!({
      message: envelopeFor('t'.repeat(43), state),
      origin: WEB_ORIGIN,
    });
    await sessionPromise;
    expect(exchanged).toHaveLength(1);
  });

  it('consumes only the first valid message — duplicates after completion do nothing', async () => {
    const { flow, messages, exchanged } = harness();
    const sessionPromise = flow.begin();
    const state = flow.pendingState()!;
    messages[0]!({
      message: envelopeFor('t'.repeat(43), state),
      origin: WEB_ORIGIN,
    });
    await sessionPromise;
    messages[0]!({
      message: envelopeFor('u'.repeat(43), state),
      origin: WEB_ORIGIN,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(exchanged).toHaveLength(1);
  });

  it('fails without exchanging when Dialog Origin is unsupported', async () => {
    const { flow, openedUrls, exchanged } = harness({
      dialogOriginSupported: false,
    });
    await expect(flow.begin()).rejects.toMatchObject({
      code: 'ADDIN_HOST_UNSUPPORTED',
    });
    expect(openedUrls).toHaveLength(0);
    expect(exchanged).toHaveLength(0);
  });

  it('resolves as cancelled when the dialog closes without a message', async () => {
    const { flow, harnessApi, exchanged } = harness();
    const promise = flow.begin();
    harnessApi.closeHandler!();
    await expect(promise).rejects.toMatchObject({
      code: 'ADDIN_HANDOFF_CANCELLED',
    });
    expect(exchanged).toHaveLength(0);
  });

  it('state never persists beyond completion or cancellation', async () => {
    const { flow, messages, harnessApi } = harness();
    const first = flow.begin();
    expect(flow.pendingState()).toBeTruthy();
    harnessApi.closeHandler!();
    await first.catch(() => undefined);
    expect(flow.pendingState()).toBeNull();
    const second = flow.begin();
    const state = flow.pendingState()!;
    messages[messages.length - 1]!({
      message: envelopeFor('t'.repeat(43), state),
      origin: WEB_ORIGIN,
    });
    await second;
    expect(flow.pendingState()).toBeNull();
  });
});
