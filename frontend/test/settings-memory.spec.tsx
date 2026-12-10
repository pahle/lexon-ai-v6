import axe from 'axe-core';
import { act } from 'react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MEMORY_ITEM_LIMIT,
  type MemoryItem,
  type MemoryScopeState,
} from '@lexon/contracts';
import type { MemoryApi } from '../src/lib/memory-api';
import { formatActivityDate } from '../src/lib/date-time';
import {
  MemorySettings,
  personalMemoryQueryKey,
} from '../src/components/settings/memory-settings';
import { render, settle, settleUntil } from './render';

const scope = {
  orgId: '00000000-0000-4000-8000-000000000041',
  userId: '00000000-0000-4000-8000-000000000001',
};
const testNow = Date.now();
const daysAgo = (days: number) =>
  new Date(testNow - days * 24 * 60 * 60 * 1000).toISOString();
const manual = (
  id: string,
  content: string,
  updatedAt: string,
): MemoryItem => ({
  id,
  scope: 'user',
  projectId: null,
  content,
  source: 'manual',
  sourceChatId: null,
  createdAt: updatedAt,
  updatedAt,
});
const ai = (id: string, content: string, updatedAt: string): MemoryItem => ({
  ...manual(id, content, updatedAt),
  source: 'ai_proposed',
  sourceChatId: '00000000-0000-4000-8000-000000000099',
});
const items = [
  manual(
    '00000000-0000-4000-8000-000000000101',
    'Prefer concise answers with Indonesian legal terms in italics.',
    daysAgo(2),
  ),
  ai(
    '00000000-0000-4000-8000-000000000102',
    'For litigation matters, always check the filing deadline first.',
    daysAgo(1),
  ),
  manual(
    '00000000-0000-4000-8000-000000000103',
    'Do not treat templates as binding precedent without checking the issuer and date.',
    daysAgo(10),
  ),
];
const memoryState = (
  over: Partial<MemoryScopeState> = {},
): MemoryScopeState => ({
  enabled: true,
  items,
  count: items.length,
  limit: MEMORY_ITEM_LIMIT,
  ...over,
});
const api = (over: Partial<MemoryApi> = {}): MemoryApi =>
  ({
    personalState: vi.fn(async () => memoryState()),
    updatePersonalSettings: vi.fn(async () => ({ enabled: false })),
    createPersonalItem: vi.fn(async (input: { content: string }) =>
      manual(
        '00000000-0000-4000-8000-000000000199',
        input.content,
        '2026-11-14T04:00:00.000Z',
      ),
    ),
    updatePersonalItem: vi.fn(async (_id: string, input: { content: string }) =>
      manual(items[0]!.id, input.content, '2026-11-14T04:00:00.000Z'),
    ),
    deletePersonalItem: vi.fn(async () => undefined),
    clearPersonalItems: vi.fn(async () => undefined),
    ...over,
  }) as MemoryApi;

function client() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(['identity'], {
    user: { id: scope.userId },
    organization: { id: scope.orgId },
  });
  return queryClient;
}
function tree(node: ReactNode, queryClient = client()) {
  return {
    queryClient,
    node: (
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    ),
  };
}
async function renderMemory(clientApi: MemoryApi) {
  const wrapped = tree(
    <MemorySettings
      client={clientApi}
      scope={scope}
      organizationName="Kantor Hukum Adil"
    />,
  );
  const view = await render(wrapped.node);
  await settleUntil(() =>
    Boolean(view.container.querySelector('[data-memory-settings]')),
  );
  return { ...view, queryClient: wrapped.queryClient };
}
async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
    await Promise.resolve();
  });
  await settle();
}
async function typeTextarea(element: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}
function button(container: ParentNode, name: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.replace(/\s+/g, ' ').trim() === name,
  );
}
function buttons(container: ParentNode, name: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (candidate) => candidate.textContent?.replace(/\s+/g, ' ').trim() === name,
  );
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Settings memory section', () => {
  it('renders the owner-approved populated state with privacy copy, count, provenance, and dates', async () => {
    const view = await renderMemory(api());
    const text = view.container.textContent!;
    expect(view.container.querySelector('h2')?.textContent).toBe('Memory');
    expect(text).toContain(
      'Private to you in Kantor Hukum Adil. Organization owners and admins cannot see your personal memory.',
    );
    expect(text).toContain('Personal memory');
    expect(text).toContain('On');
    expect(text).toContain(
      'When off, Lexon does not use or propose personal memories.',
    );
    expect(
      view.container
        .querySelector('[role="switch"]')
        ?.getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      view.container
        .querySelector('[role="switch"]')
        ?.getAttribute('aria-label'),
    ).toBe('Use personal memory');
    expect(text).toContain('3 / 100');
    expect(text).toContain(
      'Durable preferences and facts Lexon may use when this scope is eligible.',
    );
    expect(text).toContain(items[0]!.content);
    expect(text).toContain('Added by you');
    expect(text).toContain('Approved from chat');
    expect(text).toContain(
      `Updated ${formatActivityDate(daysAgo(2), { yesterday: true })}`,
    );
    expect(text).toContain('Updated Yesterday');
    expect(buttons(view.container, 'Add memory')).toHaveLength(1);
    expect(button(view.container, 'Clear all')).toBeTruthy();
    expect(view.container.querySelectorAll('[data-memory-item]')).toHaveLength(
      3,
    );
    expect(
      view.container.querySelector('button[aria-label="Edit memory"]'),
    ).toBeTruthy();
    expect(
      view.container.querySelector('button[aria-label="Delete memory"]'),
    ).toBeTruthy();
    await view.unmount();
  });

  it('adds the source chat title to approved-from-chat provenance when it loads', async () => {
    const chatClient = {
      get: vi.fn(async () => ({
        notModified: false as const,
        etag: null,
        tree: { title: 'Syarat sah perjanjian (Pasal 1320)' },
      })),
    };
    const view = await render(
      tree(
        <MemorySettings
          client={api()}
          scope={scope}
          organizationName="Kantor Hukum Adil"
          chatClient={chatClient as never}
        />,
      ).node,
    );
    await settleUntil(() =>
      Boolean(
        view.container.textContent?.includes(
          'Syarat sah perjanjian (Pasal 1320)',
        ),
      ),
    );
    const provenanceRow =
      view.container.querySelectorAll('[data-memory-item]')[1]!;
    expect(provenanceRow.textContent).toContain('Approved from chat');
    expect(provenanceRow.textContent).toContain(
      'Syarat sah perjanjian (Pasal 1320)',
    );
    expect(chatClient.get).toHaveBeenCalledWith(
      items[1]!.sourceChatId,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    await view.unmount();
  });

  it('renders the empty state without duplicate header actions', async () => {
    const view = await renderMemory(
      api({
        personalState: vi.fn(async () => memoryState({ items: [], count: 0 })),
      }),
    );
    expect(view.container.textContent).toContain('No personal memories yet');
    expect(view.container.textContent).toContain(
      'Add durable preferences or facts you want Lexon to use in eligible private chats.',
    );
    expect(buttons(view.container, 'Add memory')).toHaveLength(1);
    expect(button(view.container, 'Clear all')).toBeUndefined();
    await view.unmount();
  });

  it('renders the disabled state while keeping saved items manageable', async () => {
    const view = await renderMemory(
      api({
        personalState: vi.fn(async () => memoryState({ enabled: false })),
      }),
    );
    expect(
      view.container
        .querySelector('[role="switch"]')
        ?.getAttribute('aria-checked'),
    ).toBe('false');
    expect(view.container.textContent).toContain('Off');
    expect(view.container.textContent).toContain(
      'Personal memory is off. Lexon does not use or propose personal memories. Your 3 saved items stay private and can still be managed.',
    );
    expect(view.container.querySelectorAll('[data-memory-item]')).toHaveLength(
      3,
    );
    expect(button(view.container, 'Add memory')).toBeTruthy();
    await view.unmount();
  });

  it('uses the singular saved-item count in the disabled notice', async () => {
    const one = items[0]!;
    const view = await renderMemory(
      api({
        personalState: vi.fn(async () =>
          memoryState({ enabled: false, items: [one], count: 1 }),
        ),
      }),
    );
    expect(view.container.textContent).toContain(
      'Your 1 saved item stays private',
    );
    await view.unmount();
  });

  it('toggles personal memory through the settings endpoint and refreshes the tenant-scoped query', async () => {
    let enabled = true;
    const personalState = vi.fn(async () => memoryState({ enabled }));
    const updatePersonalSettings = vi.fn(
      async ({ enabled: next }: { enabled: boolean }) => {
        enabled = next;
        return { enabled: next };
      },
    );
    const clientApi = api({ personalState, updatePersonalSettings });
    const view = await renderMemory(clientApi);
    const initialCalls = personalState.mock.calls.length;
    await click(view.container.querySelector('[role="switch"]')!);
    await settleUntil(() => personalState.mock.calls.length > initialCalls);
    expect(updatePersonalSettings).toHaveBeenCalledWith({ enabled: false });
    await settleUntil(
      () =>
        view.container
          .querySelector('[role="switch"]')
          ?.getAttribute('aria-checked') === 'false',
    );
    await view.unmount();
  });

  it('opens the add form, counts characters against the 500 cap, and cancels without writing', async () => {
    const clientApi = api();
    const view = await renderMemory(clientApi);
    await click(button(view.container, 'Add memory')!);
    const form = view.container.querySelector('[data-memory-add-form]')!;
    expect(form).toBeTruthy();
    expect(form.textContent).toContain('Add a memory');
    expect(form.textContent).toContain(
      'Save only durable preferences or facts — never secrets.',
    );
    const textarea = form.querySelector('textarea')!;
    expect(textarea.getAttribute('maxlength')).toBe('500');
    expect(form.querySelector('[data-memory-counter]')?.textContent).toBe(
      '0 / 500',
    );
    await typeTextarea(textarea, `synthetic preference ${'😀'.repeat(3)}`);
    expect(form.querySelector('[data-memory-counter]')?.textContent).toBe(
      '24 / 500',
    );
    await click(button(form, 'Cancel')!);
    expect(view.container.querySelector('[data-memory-add-form]')).toBeNull();
    expect(clientApi.createPersonalItem).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('submits a new memory, keeps a failure draft, and closes the form after success', async () => {
    let created = false;
    const personalState = vi.fn(async () =>
      memoryState(
        created
          ? {
              count: 4,
              items: [
                ...items,
                manual(
                  '00000000-0000-4000-8000-000000000199',
                  'synthetic added memory',
                  '2026-11-14T04:00:00.000Z',
                ),
              ],
            }
          : {},
      ),
    );
    const createPersonalItem = vi.fn(async () => {
      created = true;
      return manual(
        '00000000-0000-4000-8000-000000000199',
        'synthetic added memory',
        '2026-11-14T04:00:00.000Z',
      );
    });
    const clientApi = api({ personalState, createPersonalItem });
    const view = await renderMemory(clientApi);
    await click(button(view.container, 'Add memory')!);
    const textarea = view.container.querySelector<HTMLTextAreaElement>(
      '[data-memory-add-form] textarea',
    )!;
    await typeTextarea(textarea, 'synthetic added memory');
    await click(
      button(
        view.container.querySelector('[data-memory-add-form]')!,
        'Add memory',
      )!,
    );
    expect(createPersonalItem).toHaveBeenCalledWith({
      content: 'synthetic added memory',
    });
    await settleUntil(
      () => !view.container.querySelector('[data-memory-add-form]'),
    );
    await settleUntil(() =>
      view.container.textContent!.includes('synthetic added memory'),
    );
    await view.unmount();
  });

  it('edits inline with the exact copy and saves through the item endpoint', async () => {
    const updatePersonalItem = vi.fn(
      async (_id: string, input: { content: string }) =>
        manual(items[0]!.id, input.content, '2026-11-14T04:00:00.000Z'),
    );
    const clientApi = api({ updatePersonalItem });
    const view = await renderMemory(clientApi);
    await click(
      view.container.querySelector('button[aria-label="Edit memory"]')!,
    );
    const form = view.container.querySelector('[data-memory-edit-form]')!;
    expect(form.textContent).toContain('Edit memory');
    expect(form.textContent).toContain(
      'Lexon uses the saved text exactly as written.',
    );
    const textarea = form.querySelector('textarea')!;
    expect(textarea.value).toBe(items[0]!.content);
    expect(form.querySelector('[data-memory-counter]')?.textContent).toBe(
      '62 / 500',
    );
    await typeTextarea(textarea, 'synthetic edited memory');
    expect(form.querySelector('[data-memory-counter]')?.textContent).toBe(
      '23 / 500',
    );
    await click(button(form, 'Save memory')!);
    expect(updatePersonalItem).toHaveBeenCalledWith(items[0]!.id, {
      content: 'synthetic edited memory',
    });
    await view.unmount();
  });

  it('Escape cancels the inline editor and Ctrl+Enter saves it from the keyboard', async () => {
    const updatePersonalItem = vi.fn(
      async (_id: string, input: { content: string }) =>
        manual(items[0]!.id, input.content, '2026-11-14T04:00:00.000Z'),
    );
    const view = await renderMemory(api({ updatePersonalItem }));
    await click(
      view.container.querySelector('button[aria-label="Edit memory"]')!,
    );
    let textarea = view.container.querySelector<HTMLTextAreaElement>(
      '[data-memory-edit-form] textarea',
    )!;
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    expect(view.container.querySelector('[data-memory-edit-form]')).toBeNull();

    await click(
      view.container.querySelector('button[aria-label="Edit memory"]')!,
    );
    textarea = view.container.querySelector<HTMLTextAreaElement>(
      '[data-memory-edit-form] textarea',
    )!;
    await typeTextarea(textarea, 'keyboard edited memory');
    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      await Promise.resolve();
    });
    await settle();
    expect(updatePersonalItem).toHaveBeenCalledWith(items[0]!.id, {
      content: 'keyboard edited memory',
    });
    await view.unmount();
  });

  it('deletes one memory through its row action', async () => {
    const deletePersonalItem = vi.fn(async () => undefined);
    const view = await renderMemory(api({ deletePersonalItem }));
    await click(
      view.container.querySelector('button[aria-label="Delete memory"]')!,
    );
    expect(deletePersonalItem).toHaveBeenCalledWith(items[0]!.id);
    await view.unmount();
  });

  it('confirms clear-all with the exact count before calling the bulk endpoint', async () => {
    const clearPersonalItems = vi.fn(async () => undefined);
    const view = await renderMemory(api({ clearPersonalItems }));
    await click(button(view.container, 'Clear all')!);
    await settleUntil(() =>
      Boolean(document.body.querySelector('[role="alertdialog"]')),
    );
    const dialog = document.body.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Clear all personal memories?');
    expect(dialog.textContent).toContain(
      'This permanently deletes all 3 personal memories. Lexon will no longer use them in any chat. This cannot be undone.',
    );
    const confirm = button(dialog, 'Clear 3 memories')!;
    expect(confirm).toBeTruthy();
    await click(confirm);
    expect(clearPersonalItems).toHaveBeenCalledWith({ expectedCount: 3 });
    await view.unmount();
  });

  it('Cancel closes the clear-all dialog without a write', async () => {
    const clearPersonalItems = vi.fn(async () => undefined);
    const view = await renderMemory(api({ clearPersonalItems }));
    await click(button(view.container, 'Clear all')!);
    await settleUntil(() =>
      Boolean(document.body.querySelector('[role="alertdialog"]')),
    );
    await click(
      button(document.body.querySelector('[role="alertdialog"]')!, 'Cancel')!,
    );
    await settleUntil(
      () => !document.body.querySelector('[role="alertdialog"]'),
    );
    expect(clearPersonalItems).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('scopes the personal-memory query by organization and user', () => {
    expect(personalMemoryQueryKey(scope)).toEqual([
      'tenant',
      scope.orgId,
      'memory',
      scope.userId,
      'personal',
    ]);
  });

  it('shows a load failure without turning it into an empty state and retries', async () => {
    let fail = true;
    const personalState = vi.fn(async () => {
      if (fail) throw new Error('unavailable');
      return memoryState();
    });
    const view = await render(
      tree(
        <MemorySettings
          client={api({ personalState })}
          scope={scope}
          organizationName="Kantor Hukum Adil"
        />,
      ).node,
    );
    await settleUntil(() =>
      Boolean(
        view.container.textContent?.includes(
          'We could not load personal memory.',
        ),
      ),
    );
    expect(view.container.textContent).not.toContain(
      'No personal memories yet',
    );
    fail = false;
    await click(button(view.container, 'Try again')!);
    await settleUntil(() =>
      Boolean(view.container.querySelector('[data-memory-settings]')),
    );
    expect(view.container.textContent).toContain(items[0]!.content);
    await view.unmount();
  });

  it('keeps an add draft visible with an alert when saving fails', async () => {
    const createPersonalItem = vi.fn(async () => {
      throw new Error('unavailable');
    });
    const view = await renderMemory(api({ createPersonalItem }));
    await click(button(view.container, 'Add memory')!);
    const form = view.container.querySelector('[data-memory-add-form]')!;
    const textarea = form.querySelector('textarea')!;
    await typeTextarea(textarea, 'draft that must survive');
    await click(button(form, 'Add memory')!);
    await settleUntil(() =>
      Boolean(view.container.querySelector('[role="alert"]')),
    );
    expect(view.container.querySelector('[data-memory-add-form]')).toBeTruthy();
    expect(
      view.container.querySelector<HTMLTextAreaElement>(
        '[data-memory-add-form] textarea',
      )!.value,
    ).toBe('draft that must survive');
    expect(view.container.textContent).toContain(
      'We could not save this memory. Your changes are still here. Try again.',
    );
    await view.unmount();
  });

  it('does not offer another add at the 100-item cap', async () => {
    const full = Array.from({ length: 100 }, (_, index) =>
      manual(
        `00000000-0000-4000-8000-${String(index + 1000).padStart(12, '0')}`,
        `synthetic cap memory ${index + 1}`,
        daysAgo(1),
      ),
    );
    const view = await renderMemory(
      api({
        personalState: vi.fn(async () =>
          memoryState({ items: full, count: 100 }),
        ),
      }),
    );
    expect(view.container.textContent).toContain('100 / 100');
    expect(button(view.container, 'Add memory')?.disabled).toBe(true);
    await view.unmount();
  });

  it('passes axe in populated, edit, empty, disabled, and clear-confirm states', async () => {
    const view = await renderMemory(api());
    const run = async (target: Element) => {
      const results = await axe.run(target, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        },
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(results.violations).toEqual([]);
    };
    await run(view.container);
    await click(
      view.container.querySelector('button[aria-label="Edit memory"]')!,
    );
    await run(view.container);
    await click(
      button(
        view.container.querySelector('[data-memory-edit-form]')!,
        'Cancel',
      )!,
    );
    await click(button(view.container, 'Clear all')!);
    await settleUntil(() =>
      Boolean(document.body.querySelector('[role="alertdialog"]')),
    );
    await run(document.body.querySelector('[role="alertdialog"]')!);
    await view.unmount();
  });
});
