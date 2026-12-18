// @vitest-environment jsdom
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskpaneView } from '../src/taskpane/view.js';
import type { TaskpaneModel } from '../src/taskpane/state-machine.js';

const hash = 'a'.repeat(64);
const base: TaskpaneModel = {
  state: 'chat-selection',
  organizationName: 'Adnan & Rekan',
  errorMessage: null,
  minimumVersion: null,
  approval: null,
  quickActions: [],
  messages: [],
  selection: {
    label: 'Selection · clause 9.2',
    text: '"Either party may terminate this Agreement at any time by written notice, without compensation to the other party…"',
    characters: 412,
  },
};

function model(state: TaskpaneModel['state']): TaskpaneModel {
  return {
    ...base,
    state,
    approval: {
      runId: '5f90d9c4-6228-46cf-b3e4-2e519fd1d501',
      operationId: '7d534f2d-3f72-4dfc-a3f3-37e51f94f6de',
      snapshotHash: hash,
      targetScope: 'One tracked paragraph · clause 9.2',
      proposedEdit:
        '“Either party may terminate this Agreement at any time by written notice…”',
      rationale:
        'Adds a mutual notice period and preserves payment for work in progress.',
      expiresAt: new Date(Date.now() + 872_000).toISOString(),
      status: 'awaiting_approval',
    },
  };
}

describe('r32 task-pane view', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    host?.remove();
    root = null;
    host = null;
    document.body.innerHTML = '';
  });

  async function render(value: TaskpaneModel, handlers = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(<TaskpaneView model={value} handlers={handlers} />);
    });
    return host;
  }

  it('renders the signed-out state with the approved copy', async () => {
    const el = await render({ ...base, state: 'signed-out', selection: null });
    expect(el.querySelector('[data-state="signed-out"]')).toBeTruthy();
    expect(el.textContent).toContain('Sign in to Lexon');
    expect(el.textContent).toContain(
      'Use your Lexon workspace account to draft and review with AI inside Word.',
    );
    expect(el.textContent).toContain(
      'A secure window will open in your browser session.',
    );
  });

  it('renders signing-in and sign-in-error states', async () => {
    const signing = await render({ ...base, state: 'signing-in' });
    expect(signing.textContent).toContain('Completing sign-in…');
    expect(signing.textContent).toContain('Reopen sign-in window');
    await act(async () => root?.unmount());
    host?.remove();
    const failed = await render({
      ...base,
      state: 'sign-in-error',
      errorMessage:
        'The sign-in window was closed before completion. Your document was not shared with Lexon.',
    });
    expect(failed.textContent).toContain(
      'The sign-in window was closed before completion. Your document was not shared with Lexon.',
    );
    expect(failed.querySelector('[role="alert"]')).toBeTruthy();
  });

  it('renders chat selection context with the 32,000 character disclosure', async () => {
    const el = await render(model('chat-selection'));
    expect(el.querySelector('[data-state="chat-selection"]')).toBeTruthy();
    expect(el.textContent).toContain(
      'Selections are never uploaded as whole documents',
    );
    expect(el.textContent).toContain('32,000 characters');
    expect(el.textContent).toContain('412 of 32,000 characters');
    expect(el.textContent).toContain('Selection · clause 9.2');
  });

  it('renders approval chrome and wires Reject and Approve separately', async () => {
    const onReject = vi.fn();
    const onApprove = vi.fn();
    const el = await render(model('approval-card'), { onReject, onApprove });
    expect(el.textContent).toContain('Proposed revision');
    expect(el.textContent).toContain('One tracked paragraph · clause 9.2');
    expect(el.textContent).toContain('Expires in');
    expect(el.textContent).toContain('Why');
    const reject = [...el.querySelectorAll('button')].find(
      (button) => button.textContent === 'Reject',
    );
    const approve = [...el.querySelectorAll('button')].find(
      (button) => button.textContent === 'Approve & insert',
    );
    expect(reject).toBeTruthy();
    expect(approve).toBeTruthy();
    reject?.click();
    approve?.click();
    expect(onReject).toHaveBeenCalledOnce();
    expect(onApprove).toHaveBeenCalledOnce();
  });

  it('renders primary and fallback confirmations with exact fallback provenance copy', async () => {
    const primary = await render(model('applied-confirmation'));
    expect(primary.textContent).toContain(
      'Revision inserted as a tracked change',
    );
    expect(primary.textContent).toContain('Lexon AI (on behalf of you)');
    expect(primary.textContent).toContain('Nothing else changed.');
    await act(async () => root?.unmount());
    host?.remove();
    const fallback = await render(model('applied-fallback'));
    expect(fallback.textContent).toContain(
      'Degraded mode: this Word build cannot attribute server revisions',
    );
    expect(fallback.textContent).toContain('“Suggested by Lexon AI”');
    expect(fallback.textContent).toContain(
      'Attribution in the document is your local Office user',
    );
  });

  it('renders history, organization switcher, and version upgrade states', async () => {
    const history = await render(model('history'));
    expect(history.textContent).toContain('This document');
    expect(history.textContent).toContain('Clause 9.2 termination revision');
    await act(async () => root?.unmount());
    host?.remove();
    const orgs = await render(model('org-switcher'));
    expect(orgs.textContent).toContain('Organizations');
    expect(orgs.textContent).toContain('Kantor Hukum Adnan & Rekan');
    expect(orgs.textContent).toContain('Sign out of Lexon');
    await act(async () => root?.unmount());
    host?.remove();
    const upgrade = await render(model('version-upgrade'));
    expect(upgrade.textContent).toContain(
      'This add-in version is no longer supported',
    );
    expect(upgrade.textContent).toContain('Update required');
    expect(upgrade.textContent).toContain('requires server contract v1');
  });

  it('shows server-supplied word quick actions and invokes exactly the chosen prompt', async () => {
    const onQuickAction = vi.fn();
    const el = await render(
      {
        ...model('chat-selection'),
        quickActions: [
          {
            id: 'q1',
            label: 'Review clause',
            prompt: 'Review this clause',
            surfaces: ['word'],
          },
          { id: 'q2', label: 'Web only', prompt: 'Web', surfaces: ['chat'] },
        ],
      },
      { onQuickAction },
    );
    const action = [...el.querySelectorAll('button')].find(
      (button) => button.textContent === 'Review clause',
    );
    expect(action).toBeTruthy();
    expect(el.textContent).not.toContain('Web only');
    action?.click();
    expect(onQuickAction).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'q1', prompt: 'Review this clause' }),
    );
  });
  it('preserves a composer draft across unrelated state updates before sending', async () => {
    const onSendMessage = vi.fn();
    const initial = model('chat-selection');
    const el = await render(initial, { onSendMessage });
    const first = el.querySelector('textarea');
    expect(first).toBeInstanceOf(HTMLTextAreaElement);
    (first as HTMLTextAreaElement).value = 'revise the notice period';
    first?.dispatchEvent(new Event('input', { bubbles: true }));
    await act(async () => {
      root?.render(
        <TaskpaneView
          model={{
            ...initial,
            quickActions: [
              {
                id: 'q1',
                label: 'Review clause',
                prompt: 'Review this clause',
                surfaces: ['word'],
              },
            ],
          }}
          handlers={{ onSendMessage }}
        />,
      );
    });
    const textarea = el.querySelector('textarea');
    expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
    expect((textarea as HTMLTextAreaElement).value).toBe(
      'revise the notice period',
    );
    ([...el.querySelectorAll('button')] as HTMLButtonElement[])
      .find((button) => button.getAttribute('aria-label') === 'Send')
      ?.click();
    expect(onSendMessage).toHaveBeenCalledWith('revise the notice period');
  });
});
