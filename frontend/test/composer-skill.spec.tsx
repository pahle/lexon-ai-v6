import { act, type ReactNode } from 'react';
import axe from 'axe-core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SkillSummary } from '../src/lib/skills-api';
import { ChatView } from '../src/components/chat/chat-view.js';
import { render, settle, settleUntil } from './render';

const listSpy = vi.hoisted(() => vi.fn());
const readSpy = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/skills-api.js', () => ({
  createSkillsClient: () => ({ list: listSpy, read: readSpy }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/workspace',
}));
vi.mock('../src/lib/chat-title-invalidation.js', () => ({
  subscribeToChatInvalidations: () => () => {},
}));
vi.mock('../src/components/shell/workspace-provider.js', () => ({
  useWorkspace: () => ({ setChatTitle: vi.fn(), chatTitleRefreshVersion: 0 }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const skill = (over: Partial<SkillSummary>): SkillSummary => ({
  key: 'builtin:indonesian-statutory-citation',
  id: null,
  slug: 'indonesian-statutory-citation',
  name: 'indonesian-statutory-citation',
  description: 'Citation hierarchy and formats.',
  scope: 'built_in',
  enabled: true,
  enabledInOrg: true,
  referenceCount: 1,
  role: null,
  canEdit: false,
  canDelete: false,
  canManageShares: false,
  updatedAt: '2026-12-14T10:00:00.000Z',
  ...over,
});
const builtIn = skill({});
const orgSkill = skill({
  key: 'custom:00000000-0000-4000-8000-000000000002',
  id: '00000000-0000-4000-8000-000000000002',
  slug: 'lease-termination-firm',
  name: 'lease-termination-firm',
  description: 'Commercial lease termination.',
  scope: 'organization',
});

beforeEach(() => {
  listSpy.mockReset();
  readSpy.mockReset();
  listSpy.mockResolvedValue({ skills: [builtIn, orgSkill] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
const wrapped = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
);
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
const click = async (el: Element) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

it('skills picker lists enabled skills with approved multi-select copy and scope badges', async () => {
  const view = await renderNewChat(clientStub());
  await settle();
  await click(view.container.querySelector('[aria-label="Attach skills"]')!);
  await settleUntil(
    () => view.container.querySelector('[data-sk-picker]') !== null,
  );
  const menu = view.container.querySelector('[data-sk-picker]')!;
  expect(menu.textContent).toContain('Skills — attach up to 4');
  expect(menu.textContent).toContain('indonesian-statutory-citation');
  expect(menu.textContent).toContain('lease-termination-firm');
  expect(menu.textContent).toContain('Built-in');
  expect(menu.textContent).toContain('Organization');
  expect(menu.textContent).toContain('New skill');
  await view.unmount();
});

it('selecting skills creates removable chips and submitting sends their union keys', async () => {
  const client = clientStub();
  const view = await renderNewChat(client);
  await settle();
  await click(view.container.querySelector('[aria-label="Attach skills"]')!);
  await settleUntil(
    () => view.container.querySelectorAll('[data-sk-option]').length === 2,
  );
  await click(view.container.querySelectorAll('[data-sk-option]')[0]!);
  await click(view.container.querySelectorAll('[data-sk-option]')[1]!);
  await settleUntil(
    () => view.container.querySelectorAll('[data-sk-chip]').length === 2,
  );
  expect(view.container.textContent).toContain('indonesian-statutory-citation');
  expect(view.container.textContent).toContain('lease-termination-firm');
  await click(
    view.container.querySelector(
      '[aria-label="Remove lease-termination-firm"]',
    )!,
  );
  await settleUntil(
    () => view.container.querySelectorAll('[data-sk-chip]').length === 1,
  );
  await typeInComposer(view.container, 'Can we terminate the lease early?');
  await act(async () => {
    view.container.querySelector('form')!.requestSubmit();
  });
  await settleUntil(() => client.create.mock.calls.length === 1);
  expect(client.create.mock.calls[0]?.[0].skillKeys).toEqual([
    'builtin:indonesian-statutory-citation',
  ]);
  await view.unmount();
});

it('skills picker passes axe wcag22aa in light and dark themes', async () => {
  for (const theme of ['light', 'dark'] as const) {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const view = await renderNewChat(clientStub());
    await settle();
    await click(view.container.querySelector('[aria-label="Attach skills"]')!);
    await settleUntil(
      () => view.container.querySelector('[data-sk-picker]') !== null,
    );
    const results = await axe.run(view.container, {
      rules: { 'color-contrast': { enabled: false } },
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    expect(
      results.violations.map((violation) => violation.id),
      `${theme} composer skill picker`,
    ).toEqual([]);
    await view.unmount();
  }
  document.documentElement.classList.remove('dark');
}, 15000);
