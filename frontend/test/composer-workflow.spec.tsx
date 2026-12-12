import { act, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowSummary } from '@lexon/contracts';
import { ChatView } from '../src/components/chat/chat-view.js';
import { render, settle, settleUntil } from './render';

const listSpy = vi.hoisted(() => vi.fn());
const readSpy = vi.hoisted(() => vi.fn());

vi.mock('../src/lib/workflows-api.js', () => ({
  createWorkflowsClient: () => ({ list: listSpy, read: readSpy }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/workspace',
}));
vi.mock('../src/lib/chat-title-invalidation.js', () => ({
  subscribeToChatInvalidations: () => () => {},
}));
vi.mock('../src/components/shell/workspace-provider.js', () => ({
  useWorkspace: () => ({
    setChatTitle: vi.fn(),
    chatTitleRefreshVersion: 0,
  }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const wf = (over: Partial<WorkflowSummary>): WorkflowSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'contract-risk-review',
  scope: 'built_in',
  visibility: 'organization',
  title: 'Contract Risk Review',
  description: null,
  practiceArea: null,
  jurisdictions: [],
  language: 'English',
  role: 'viewer',
  canEdit: false,
  canDelete: false,
  canManageShares: false,
  updatedAt: '2026-12-11T10:00:00.000Z',
  ...over,
});
const builtIn = wf({});
const orgWf = wf({
  id: '00000000-0000-4000-8000-000000000002',
  slug: 'contract-review-firm',
  scope: 'organization',
  title: 'Contract review — firm positions',
});

beforeEach(() => {
  listSpy.mockReset();
  readSpy.mockReset();
  listSpy.mockResolvedValue({ items: [builtIn, orgWf], nextCursor: null });
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

function wrapped(node: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
  );
}

const clientStub = () => ({
  create: vi.fn().mockResolvedValue({
    chatId: '11111111-1111-4111-8111-111111111111',
    userMessageId: '22222222-2222-4222-8222-222222222222',
    assistantMessageId: '33333333-3333-4333-8333-333333333333',
    runId: '44444444-4444-4444-8444-444444444444',
  }),
  get: vi.fn(),
  send: vi.fn(),
  setFeedback: vi.fn(),
});

const renderNewChat = (client: unknown, extra: Record<string, unknown> = {}) =>
  render(
    wrapped(
      <ChatView
        actorScope="org-1:user-1"
        client={client as never}
        displayName="Ayu"
        orgId="org-1"
        userId="user-1"
        {...extra}
      />,
    ),
  );

const typeInComposer = async (container: HTMLElement, value: string) => {
  const input = container.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
};

const keydown = async (
  input: HTMLTextAreaElement,
  key: string,
  init: KeyboardEventInit = {},
) => {
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
  await settle();
};

it('typing / opens the slash menu listing workflows with slugs and scope badges', async () => {
  const view = await renderNewChat(clientStub());
  await settle();
  expect(view.container.querySelector('[data-wf-slashmenu]')).toBeNull();
  await typeInComposer(view.container, '/');
  await settleUntil(() => listSpy.mock.calls.length > 0);
  await settleUntil(
    () => view.container.querySelector('[data-wf-slashmenu]') !== null,
  );
  const menu = view.container.querySelector('[data-wf-slashmenu]')!;
  expect(menu.textContent).toContain('Workflows — select one to attach');
  expect(menu.textContent).toContain('Contract Risk Review');
  expect(menu.textContent).toContain('/contract-risk-review');
  expect(menu.textContent).toContain('Built-in');
  expect(menu.textContent).toContain('New workflow');
  const input = view.container.querySelector('textarea')!;
  expect(input.getAttribute('role')).toBe('combobox');
  expect(input.getAttribute('aria-expanded')).toBe('true');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-0');
  await view.unmount();
});

it('filters as the token grows, arrows move the active option stopping at ends, Enter attaches the chip and clears the text', async () => {
  const view = await renderNewChat(clientStub());
  await settle();
  await typeInComposer(view.container, '/contract-r');
  await settleUntil(
    () => view.container.querySelectorAll('[data-wf-option]').length > 0,
  );
  const input = view.container.querySelector('textarea')!;
  // slug-prefix ranking: contract-risk-review before contract-review-firm
  const options = [...view.container.querySelectorAll('[data-wf-option]')];
  expect(options[0]!.textContent).toContain('Contract Risk Review');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-0');
  await keydown(input, 'ArrowDown');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-1');
  // stops at ends
  await keydown(input, 'ArrowDown');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-1');
  await keydown(input, 'ArrowUp');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-0');
  await keydown(input, 'ArrowUp');
  expect(input.getAttribute('aria-activedescendant')).toContain('option-0');
  await keydown(input, 'Enter');
  await settleUntil(
    () => view.container.querySelector('[data-wf-chip]') !== null,
  );
  const chip = view.container.querySelector('[data-wf-chip]')!;
  expect(chip.textContent).toContain('Contract Risk Review');
  expect(chip.textContent).toContain('Built-in');
  expect(view.container.querySelector('[data-wf-slashmenu]')).toBeNull();
  expect(
    (view.container.querySelector('textarea') as HTMLTextAreaElement).value,
  ).toBe('');
  await view.unmount();
});

it('Escape dismisses the menu and deleting the token closes it silently', async () => {
  const view = await renderNewChat(clientStub());
  await settle();
  await typeInComposer(view.container, '/');
  await settleUntil(
    () => view.container.querySelector('[data-wf-slashmenu]') !== null,
  );
  const input = view.container.querySelector('textarea')!;
  await keydown(input, 'Escape');
  expect(view.container.querySelector('[data-wf-slashmenu]')).toBeNull();
  // typing again reopens (the dismissal is per-token)
  await typeInComposer(view.container, '/c');
  await settleUntil(
    () => view.container.querySelector('[data-wf-slashmenu]') !== null,
  );
  await typeInComposer(view.container, '');
  expect(view.container.querySelector('[data-wf-slashmenu]')).toBeNull();
  await view.unmount();
});

it('chip remove detaches the workflow', async () => {
  const view = await renderNewChat(clientStub());
  await settle();
  await typeInComposer(view.container, '/');
  await settleUntil(
    () => view.container.querySelectorAll('[data-wf-option]').length > 0,
  );
  const input = view.container.querySelector('textarea')!;
  await keydown(input, 'Enter');
  await settleUntil(
    () => view.container.querySelector('[data-wf-chip]') !== null,
  );
  const remove = view.container.querySelector(
    '[aria-label="Remove workflow"]',
  )!;
  await act(async () => {
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settle();
  expect(view.container.querySelector('[data-wf-chip]')).toBeNull();
  await view.unmount();
});

it('submitting attaches the workflow id to the create body', async () => {
  const client = clientStub();
  const view = await renderNewChat(client);
  await settle();
  await typeInComposer(view.container, '/');
  await settleUntil(
    () => view.container.querySelectorAll('[data-wf-option]').length > 0,
  );
  const input = view.container.querySelector('textarea')!;
  await keydown(input, 'Enter');
  await settleUntil(
    () => view.container.querySelector('[data-wf-chip]') !== null,
  );
  await typeInComposer(view.container, 'Review this distribution agreement.');
  const form = view.container.querySelector('form')!;
  await act(async () => {
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
  });
  await settleUntil(() => client.create.mock.calls.length > 0);
  expect(client.create).toHaveBeenCalledWith(
    expect.objectContaining({ workflowId: builtIn.id }),
  );
  await view.unmount();
});

it('boot: a valid workflowId attaches the chip; a revoked one drops silently', async () => {
  readSpy.mockResolvedValue({
    ...builtIn,
    instructions: '# Steps',
    createdAt: '2026-12-11T10:00:00.000Z',
  });
  const view = await renderNewChat(clientStub(), {
    bootWorkflowId: builtIn.id,
  });
  await settleUntil(
    () => view.container.querySelector('[data-wf-chip]') !== null,
  );
  expect(view.container.querySelector('[data-wf-chip]')!.textContent).toContain(
    'Contract Risk Review',
  );
  await view.unmount();

  readSpy.mockRejectedValue(new Error('not found'));
  const view2 = await renderNewChat(clientStub(), {
    bootWorkflowId: '00000000-0000-4000-8000-000000000099',
  });
  await settle();
  await settle();
  expect(view2.container.querySelector('[data-wf-chip]')).toBeNull();
  await view2.unmount();
});
