// F9 task 6 — the matter memory card on the matter page (prototype r23
// matter-memory-populated/readonly/empty/disabled): owner/editor chrome with
// the enable switch, count against the 100-item cap, add/edit/delete
// controls; the viewer read-only rendering; 404 existence hiding; failure
// with retry. `canEdit` from the server drives chrome only.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { MemoryItem, MemoryScopeState } from '@lexon/contracts';
import { MEMORY_ITEM_LIMIT } from '@lexon/contracts';
import type { MemoryApi } from '../src/lib/memory-api';
import { ChatClientError } from '../src/lib/chat-errors';
import { MatterMemoryCard } from '../src/components/memory/matter-memory-card';
import { formatActivityDate } from '../src/lib/date-time';
import { render, settle, settleUntil } from './render';

const projectId = '11111111-1111-4111-8111-111111111111';
const scope = { orgId: 'org-1', userId: 'user-1' };

// Relative dates: the meta line says "Yesterday"/"Nov 12" off the real clock.
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

const item = (over: Partial<MemoryItem>): MemoryItem => ({
  id: '22222222-2222-4222-8222-222222222222',
  scope: 'project',
  projectId,
  content: 'Exposure analysis must separate liability, evidence, and recovery.',
  source: 'manual',
  sourceChatId: null,
  createdAt: daysAgo(4),
  updatedAt: daysAgo(1),
  ...over,
});

const proposed = item({
  id: '33333333-3333-4333-8333-333333333333',
  content: 'Use HIR procedural posture when discussing deadlines.',
  source: 'ai_proposed',
  sourceChatId: '44444444-4444-4444-8444-444444444444',
  updatedAt: daysAgo(2),
});

const state = (over: Partial<MemoryScopeState>): MemoryScopeState => ({
  enabled: true,
  items: [item({}), proposed],
  count: 2,
  limit: MEMORY_ITEM_LIMIT,
  canEdit: true,
  ...over,
});

function clientWith(over: Partial<MemoryApi>): MemoryApi {
  return {
    matterState: vi.fn(async () => state({})),
    updateMatterSettings: vi.fn(async () => ({ enabled: false })),
    createMatterItem: vi.fn(async () => item({})),
    updateMatterItem: vi.fn(async () => item({})),
    deleteMatterItem: vi.fn(async () => undefined),
    clearMatterItems: vi.fn(async () => undefined),
    personalState: vi.fn(),
    updatePersonalSettings: vi.fn(),
    createPersonalItem: vi.fn(),
    updatePersonalItem: vi.fn(),
    deletePersonalItem: vi.fn(),
    clearPersonalItems: vi.fn(),
    ...over,
  } as unknown as MemoryApi;
}

function tree(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(['identity'], {
    user: { id: scope.userId },
    organization: { id: scope.orgId, role: 'owner', kind: 'team' },
  });
  client.setQueryData(['active-organization'], { id: scope.orgId });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function card(client: MemoryApi) {
  return render(
    tree(
      <MatterMemoryCard client={client} scope={scope} projectId={projectId} />,
    ),
  );
}

const click = async (el: Element) => {
  el.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  await settle();
};

it('matter memory populated: owner sees toggle, count, provenance and edit controls', async () => {
  const view = await card(clientWith({}));
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Memory');
  expect(text).toContain('2 / 100');
  expect(text).toContain('Shared with members of this matter.');
  expect(text).toContain('Use matter memory');
  expect(text).toContain(
    'Lexon may use these items in chats inside this matter.',
  );
  expect(text).toContain('Exposure analysis');
  expect(text).toContain('Use HIR procedural posture');
  // Wire-derived provenance labels (spec §9): manual matter items are
  // member-added; chat-approved items name the approval path.
  expect(text).toContain('Added manually');
  expect(text).toContain('Approved from chat');
  // Wire-derived date lines: Yesterday for the day-old item, the month-day
  // form for the older one (formatActivityDate is unit-tested separately).
  expect(text).toContain('Updated Yesterday');
  expect(text).toContain(
    `Updated ${formatActivityDate(proposed.updatedAt, { yesterday: true })}`,
  );
  const toggle = view.container.querySelector('[role="switch"]');
  expect(toggle).not.toBeNull();
  expect(toggle!.getAttribute('aria-checked')).toBe('true');
  const editButtons = [
    ...view.container.querySelectorAll('button[aria-label="Edit memory"]'),
  ];
  const deleteButtons = [
    ...view.container.querySelectorAll('button[aria-label="Delete memory"]'),
  ];
  expect(editButtons).toHaveLength(2);
  expect(deleteButtons).toHaveLength(2);
  expect(
    [...view.container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add memory'),
    ),
  ).toBeDefined();
  await view.unmount();
});

it('matter memory readonly: viewer sees content without controls and the explainer', async () => {
  const client = clientWith({
    matterState: vi.fn(async () => state({ canEdit: false })),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('Exposure analysis');
  expect(text).toContain('Only owners and editors can change matter memory.');
  expect(text).toContain('On');
  expect(view.container.querySelector('[role="switch"]')).toBeNull();
  expect(
    view.container.querySelector('button[aria-label="Edit memory"]'),
  ).toBeNull();
  expect(
    view.container.querySelector('button[aria-label="Delete memory"]'),
  ).toBeNull();
  expect(
    [...view.container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add memory'),
    ),
  ).toBeUndefined();
  await view.unmount();
});

it('matter memory empty: the empty state explains and offers add to editors', async () => {
  const client = clientWith({
    matterState: vi.fn(async () => state({ items: [], count: 0 })),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('No matter memories yet'),
  );
  const text = view.container.textContent!;
  expect(text).toContain('0 / 100');
  expect(text).toContain('No matter memories yet');
  expect(text).toContain(
    'Owners and editors can add facts Lexon should use in this matter.',
  );
  // Empty states carry the add action in the empty block, not the header.
  const adds = [...view.container.querySelectorAll('button')].filter((b) =>
    b.textContent?.includes('Add memory'),
  );
  expect(adds).toHaveLength(1);
  await view.unmount();
});

it('matter memory empty for a viewer: no add action anywhere', async () => {
  const client = clientWith({
    matterState: vi.fn(async () =>
      state({ items: [], count: 0, canEdit: false }),
    ),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('No matter memories yet'),
  );
  expect(
    [...view.container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add memory'),
    ),
  ).toBeUndefined();
  await view.unmount();
});

it('matter memory disabled: the off note renders and items stay visible', async () => {
  const client = clientWith({
    matterState: vi.fn(async () => state({ enabled: false })),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Matter memory is off'),
  );
  const text = view.container.textContent!;
  expect(text).toContain(
    'Matter memory is off. Lexon does not use or propose memories in this matter. Saved items stay visible to members.',
  );
  expect(text).toContain('Exposure analysis');
  const toggle = view.container.querySelector('[role="switch"]');
  expect(toggle!.getAttribute('aria-checked')).toBe('false');
  await view.unmount();
});

it('matter memory toggle: PATCHes the settings and refreshes', async () => {
  let enabled = true;
  const client = clientWith({
    matterState: vi.fn(async () => state({ enabled })),
    updateMatterSettings: vi.fn(async () => {
      enabled = false;
      return { enabled: false };
    }),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const toggle = view.container.querySelector('[role="switch"]')!;
  await click(toggle);
  await settleUntil(() =>
    view.container.textContent!.includes('Matter memory is off'),
  );
  expect(client.updateMatterSettings).toHaveBeenCalledWith(projectId, {
    enabled: false,
  });
  await view.unmount();
});

it('matter memory add: the form counts characters and POSTs the new item', async () => {
  const items = [item({}), proposed];
  const client = clientWith({
    matterState: vi.fn(async () => state({})),
    createMatterItem: vi.fn(async (id, input) => {
      items.push(
        item({
          id: '55555555-5555-4555-8555-555555555555',
          content: (input as { content: string }).content,
        }),
      );
      return items[items.length - 1]!;
    }),
  });
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const add = [...view.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Add memory'),
  )!;
  await click(add);
  const textarea = view.container.querySelector('textarea');
  expect(textarea).not.toBeNull();
  expect(view.container.textContent).toContain('0 / 500');
  expect(view.container.textContent).toContain(
    'Save only durable preferences or facts — never secrets.',
  );
  const value = 'Prefer Indonesian for client-facing summaries.';
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )!.set!;
  setter.call(textarea!, value);
  textarea!.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  expect(view.container.textContent).toContain(`${value.length} / 500`);
  const submit = [...view.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Add memory'),
  );
  const saveButton = [...view.container.querySelectorAll('button')].filter(
    (b) => b.textContent?.trim() === 'Add memory',
  );
  expect(saveButton.length).toBeGreaterThan(0);
  await click(saveButton[saveButton.length - 1]!);
  await settleUntil(
    () =>
      (client.createMatterItem as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.createMatterItem).toHaveBeenCalledWith(projectId, {
    content: value,
  });
  expect(submit).toBeDefined();
  await view.unmount();
});

it('matter memory edit: the row becomes a form that PATCHes', async () => {
  const client = clientWith({});
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  const edit = view.container.querySelector(
    'button[aria-label="Edit memory"]',
  )!;
  await click(edit);
  const textarea = view.container.querySelector('textarea');
  expect(textarea).not.toBeNull();
  expect(textarea!.value).toBe(item({}).content);
  expect(view.container.textContent).toContain(
    'Lexon uses the saved text exactly as written.',
  );
  const save = [...view.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Save memory'),
  )!;
  await click(save);
  await settleUntil(
    () =>
      (client.updateMatterItem as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.updateMatterItem).toHaveBeenCalledWith(projectId, item({}).id, {
    content: item({}).content,
  });
  await view.unmount();
});

it('matter memory edit cancel: closes the form without writing', async () => {
  const client = clientWith({});
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  await click(
    view.container.querySelector('button[aria-label="Edit memory"]')!,
  );
  expect(view.container.querySelector('textarea')).not.toBeNull();
  const cancel = [...view.container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Cancel',
  )!;
  await click(cancel);
  expect(view.container.querySelector('textarea')).toBeNull();
  expect(client.updateMatterItem).not.toHaveBeenCalled();
  await view.unmount();
});

it('matter memory delete: the icon DELETEs the item', async () => {
  const client = clientWith({});
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  await click(
    view.container.querySelector('button[aria-label="Delete memory"]')!,
  );
  await settleUntil(
    () =>
      (client.deleteMatterItem as ReturnType<typeof vi.fn>).mock.calls.length >
      0,
  );
  expect(client.deleteMatterItem).toHaveBeenCalledWith(projectId, item({}).id);
  await view.unmount();
});

it('matter memory at cap: add is disabled when the count reaches the limit', async () => {
  const full = Array.from({ length: MEMORY_ITEM_LIMIT }, (_, index) =>
    item({ id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}` }),
  );
  const client = clientWith({
    matterState: vi.fn(async () =>
      state({ items: full, count: MEMORY_ITEM_LIMIT }),
    ),
  });
  const view = await card(client);
  await settleUntil(() => view.container.textContent!.includes('100 / 100'));
  const add = [...view.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Add memory'),
  )! as HTMLButtonElement;
  expect(add.disabled).toBe(true);
  await view.unmount();
});

it('matter memory 404: the card hides itself entirely', async () => {
  const client = clientWith({
    matterState: vi.fn(async () => {
      throw new ChatClientError('CHAT_NOT_FOUND', 404);
    }),
  });
  const view = await card(client);
  await settle();
  await settle();
  expect(view.container.textContent ?? '').toBe('');
  expect(view.container.querySelector('section')).toBeNull();
  await view.unmount();
});

it('matter memory failure: a non-404 error renders the failure row with retry', async () => {
  let fail = true;
  const client = clientWith({
    matterState: vi.fn(async () => {
      if (fail) throw new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503);
      return state({});
    }),
  });
  const view = await card(client);
  await settleUntil(() =>
    (view.container.textContent ?? '').includes('could not load'),
  );
  expect(view.container.textContent).toContain('Memory');
  const retry = [...view.container.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Try again'),
  )!;
  fail = false;
  await click(retry);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  await view.unmount();
});

it('matter memory add validation: empty content cannot be submitted', async () => {
  const client = clientWith({});
  const view = await card(client);
  await settleUntil(() =>
    view.container.textContent!.includes('Exposure analysis'),
  );
  await click(
    [...view.container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Add memory'),
    )!,
  );
  const submit = [...view.container.querySelectorAll('button')].filter(
    (b) => b.textContent?.trim() === 'Add memory',
  );
  const submitButton = submit[submit.length - 1] as HTMLButtonElement;
  expect(submitButton.disabled).toBe(true);
  expect(client.createMatterItem).not.toHaveBeenCalled();
  await view.unmount();
});
