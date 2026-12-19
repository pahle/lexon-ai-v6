import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useState, type ReactNode } from 'react';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import type {
  ShareAdapter,
  ShareGrant,
} from '../../src/components/sharing/share-adapter';
import { ShareDialog } from '../../src/components/sharing/share-dialog';
import { render, settle, settleUntil } from '../render';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const scope = {
  orgId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
};
const owner = {
  userId: scope.userId,
  name: 'Andi Pratama',
  email: 'andi@example.test',
};
const grant: ShareGrant = {
  userId: '33333333-3333-4333-8333-333333333333',
  name: 'Dewi Lestari',
  email: 'dewi@example.test',
  role: 'viewer',
};
function adapter(overrides: Partial<ShareAdapter> = {}): ShareAdapter {
  return {
    resourceKey: 'resource-1',
    noun: 'workflow',
    title: 'Share “Perjanjian Kerja Sama Operasi”',
    explanation: 'Only members of this organization can be added.',
    roles: ['viewer', 'editor'],
    owner,
    list: vi.fn(async () => ({
      grants: [grant],
      visibility: { value: 'private' as const },
    })),
    add: vi.fn(async () => undefined),
    setRole: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    setVisibility: vi.fn(async () => undefined),
    ...overrides,
  };
}
function tree(node: ReactNode, client = new QueryClient()) {
  client.setQueryData(['identity'], {
    user: { id: scope.userId },
    organization: { id: scope.orgId },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}
async function click(el: Element) {
  await act(async () => {
    if (el instanceof HTMLElement) el.click();
    else
      el.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      );
  });
  await settle();
}
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

test('initial focus lands on the add-people input after server truth loads', async () => {
  let finishList!: () => void;
  const fake = adapter({
    list: vi.fn(
      () =>
        new Promise<{ grants: ShareGrant[] }>((resolve) => {
          finishList = () => resolve({ grants: [grant] });
        }),
    ),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  finishList();
  await settleUntil(
    () =>
      document.body.querySelector(
        'input[aria-label="Add people by name or email"]',
      ) !== null,
  );
  await settle();
  expect(document.activeElement).toBe(
    document.body.querySelector(
      'input[aria-label="Add people by name or email"]',
    ),
  );
  await view.unmount();
});

test('renders title, explanation, owner row, visibility controls, and server grants', async () => {
  const fake = adapter();
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  expect(document.body.textContent).toContain(fake.title);
  expect(document.body.textContent).toContain(fake.explanation);
  expect(document.body.textContent).toContain('Owner');
  expect(document.body.textContent).toContain('Private');
  expect(document.body.textContent).toContain('Organization');
  expect(
    document.body.querySelector('[aria-label="Role for Dewi Lestari"]'),
  ).not.toBeNull();
  expect(fake.list).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('visibility controls are omitted when the adapter does not return that capability', async () => {
  const fake = adapter({
    list: vi.fn(async () => ({ grants: [grant] })),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  expect(document.body.querySelector('[aria-label="Visibility"]')).toBeNull();
  await view.unmount();
});

test('a failed remove keeps the row and a successful mutation re-reads server truth', async () => {
  let fail = true;
  const fake = adapter({
    remove: vi.fn(async () => {
      if (fail) throw new Error('offline');
    }),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  const remove = document.body.querySelector(
    '[aria-label="Remove Dewi Lestari"]',
  )!;
  await click(remove);
  await settleUntil(
    () => document.body.querySelector('[role="alert"]') !== null,
  );
  expect(document.body.textContent).toContain('Dewi Lestari');
  fail = false;
  await click(
    document.body.querySelector('[aria-label="Remove Dewi Lestari"]')!,
  );
  await settleUntil(
    () => (fake.list as ReturnType<typeof vi.fn>).mock.calls.length >= 2,
  );
  expect(fake.remove).toHaveBeenCalledTimes(2);
  await view.unmount();
});

test('chat grammar is read-only and has no role controls', async () => {
  const fake = adapter({
    noun: 'chat',
    roles: [],
    list: vi.fn(async () => ({
      grants: [{ ...grant, role: 'read-only' as const }],
    })),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Can view') === true,
  );
  expect(
    document.body.querySelector('[aria-label="Role for Dewi Lestari"]'),
  ).toBeNull();
  expect(document.body.querySelector('[aria-label="Visibility"]')).toBeNull();
  await view.unmount();
});

test('restricted rows are greyed with their reason and expose no controls', async () => {
  const fake = adapter({
    list: vi.fn(async () => ({
      grants: [
        { ...grant, restriction: 'No longer a member of this organization.' },
      ],
    })),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('No longer a member') === true,
  );
  const rows = [...document.body.querySelectorAll('[data-share-row]')];
  const row = rows[rows.length - 1]!;
  expect(row.className).toContain('opacity');
  expect(
    row.querySelector('select,[aria-label^="Role for"],[aria-label^="Remove"]'),
  ).toBeNull();
  await view.unmount();
});

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('add failure preserves the picked person and role; success re-reads truth and toasts', async () => {
  const { toast } = await import('sonner');
  const member = {
    version: 1 as const,
    userId: '55555555-5555-4555-8555-555555555555',
    name: 'Siti Rahmawati Ningsih',
    email: 'siti@example.test',
    role: 'member' as const,
  };
  let fail = true;
  const fake = adapter({
    list: vi.fn(async () => ({ grants: [] })),
    add: vi.fn(async () => {
      if (fail) throw new Error('offline');
    }),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
        searchMembers={async () => [member]}
      />,
    ),
  );
  await settleUntil(
    () =>
      document.body.querySelector(
        'input[aria-label="Add people by name or email"]',
      ) !== null,
  );
  await type(
    document.body.querySelector(
      'input[aria-label="Add people by name or email"]',
    )!,
    'Siti',
  );
  await settleUntil(
    () => document.body.textContent?.includes('siti@example.test') === true,
  );
  await click(
    [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Siti Rahmawati Ningsih'),
    )!,
  );
  const add = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Add',
  )!;
  await click(add);
  await settleUntil(
    () => document.body.querySelector('[role="alert"]') !== null,
  );
  expect(document.body.textContent).toContain('Siti Rahmawati Ningsih');
  expect(document.body.textContent).not.toContain('People with access');
  fail = false;
  await click(
    [...document.body.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Add',
    )!,
  );
  await settleUntil(
    () => (toast.success as ReturnType<typeof vi.fn>).mock.calls.length > 0,
  );
  expect(
    (fake.list as ReturnType<typeof vi.fn>).mock.calls.length,
  ).toBeGreaterThanOrEqual(2);
  expect(fake.add).toHaveBeenCalledWith(member.userId, 'viewer');
  await view.unmount();
});

test('add busy state keeps a stable button width and blocks repeat submission', async () => {
  const member = {
    version: 1 as const,
    userId: '55555555-5555-4555-8555-555555555555',
    name: 'Siti Rahmawati Ningsih',
    email: 'siti@example.test',
    role: 'member' as const,
  };
  let finishAdd!: () => void;
  const fake = adapter({
    list: vi.fn(async () => ({ grants: [] })),
    add: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishAdd = resolve;
        }),
    ),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
        searchMembers={async () => [member]}
      />,
    ),
  );
  await settleUntil(
    () =>
      document.body.querySelector(
        'input[aria-label="Add people by name or email"]',
      ) !== null,
  );
  await type(
    document.body.querySelector(
      'input[aria-label="Add people by name or email"]',
    )!,
    'Siti',
  );
  await settleUntil(
    () => document.body.textContent?.includes('siti@example.test') === true,
  );
  await click(
    [...document.body.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Siti Rahmawati Ningsih'),
    )!,
  );
  const add = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Add',
  )!;
  expect(add.className).toContain('w-28');
  await click(add);
  await settleUntil(() =>
    [...document.body.querySelectorAll('button')].some(
      (button) => button.textContent?.trim() === 'Adding…',
    ),
  );
  const busyAdd = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'Adding…',
  )!;
  expect(busyAdd.className).toContain('w-28');
  expect(busyAdd.querySelector('[data-slot="spinner"]')).not.toBeNull();
  await click(busyAdd);
  expect(fake.add).toHaveBeenCalledTimes(1);
  finishAdd();
  await settleUntil(
    () => (fake.list as ReturnType<typeof vi.fn>).mock.calls.length >= 2,
  );
  await view.unmount();
});

test('concurrent removes of two rows both settle to server truth', async () => {
  const andiGrant = {
    ...grant,
    userId: '55555555-5555-4555-8555-555555555555',
    name: 'Eko Prasetyo',
    email: 'eko-prasetyo@example.test',
  };
  let rows = [grant, andiGrant];
  const finishers = new Map<string, () => void>();
  const fake = adapter({
    list: vi.fn(async () => ({ grants: rows })),
    remove: vi.fn(
      (userId) =>
        new Promise<void>((resolve) => {
          finishers.set(userId, () => {
            rows = rows.filter((row) => row.userId !== userId);
            resolve();
          });
        }),
    ),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Eko Prasetyo') === true,
  );
  await click(
    document.body.querySelector('[aria-label="Remove Dewi Lestari"]')!,
  );
  await click(
    document.body.querySelector('[aria-label="Remove Eko Prasetyo"]')!,
  );
  expect(fake.remove).toHaveBeenCalledTimes(2);
  for (const finish of finishers.values()) finish();
  await settleUntil(
    () =>
      !document.body.textContent?.includes('Dewi Lestari') &&
      !document.body.textContent?.includes('Eko Prasetyo'),
  );
  expect(
    (fake.list as ReturnType<typeof vi.fn>).mock.calls.length,
  ).toBeGreaterThanOrEqual(3);
  await view.unmount();
});

test('Escape is ignored while a mutation is in flight', async () => {
  let finishRemove!: () => void;
  const onOpenChange = vi.fn();
  const fake = adapter({
    remove: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRemove = resolve;
        }),
    ),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={onOpenChange}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  await click(
    document.body.querySelector('[aria-label="Remove Dewi Lestari"]')!,
  );
  await act(async () => {
    document.body
      .querySelector('[role="dialog"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
  });
  await settle();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  finishRemove();
  await settleUntil(
    () => (fake.list as ReturnType<typeof vi.fn>).mock.calls.length >= 2,
  );
  await view.unmount();
});

test('long recipient names clamp to two lines and emails truncate with a title', async () => {
  const longGrant = {
    ...grant,
    name: 'Siti Rahmawati Ningsih',
    email: 'siti.rahmawati.ningsih@hukum-nusantara.example.test',
  };
  const fake = adapter({
    list: vi.fn(async () => ({ grants: [longGrant] })),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () =>
      document.body.textContent?.includes('Siti Rahmawati Ningsih') === true,
  );
  const row = [...document.body.querySelectorAll('[data-share-row]')].find(
    (element) => element.textContent?.includes('Siti Rahmawati Ningsih'),
  )!;
  const name = [...row.querySelectorAll('span')].find((element) =>
    element.textContent?.includes('Siti Rahmawati Ningsih'),
  )!;
  const email = [...row.querySelectorAll('span')].find((element) =>
    element.textContent?.includes('siti.rahmawati.ningsih'),
  )!;
  expect(name.className).toContain('line-clamp-2');
  expect(email.className).toContain('truncate');
  expect(email.getAttribute('title')).toBe(longGrant.email);
  await view.unmount();
});

test('a stale role mutation re-reads the list and shows refresh-oriented copy', async () => {
  const fake = adapter({
    setRole: vi.fn(async () => {
      throw { status: 409 };
    }),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  await click(
    document.body.querySelector('[aria-label="Role for Dewi Lestari"]')!,
  );
  await click(
    [...document.body.querySelectorAll('[role="option"]')].find(
      (option) => option.textContent === 'Editor',
    )!,
  );
  await settleUntil(
    () =>
      document.body.textContent?.includes('list has been refreshed') === true,
  );
  expect(document.body.textContent).toContain('Dewi Lestari');
  expect(
    (fake.list as ReturnType<typeof vi.fn>).mock.calls.length,
  ).toBeGreaterThanOrEqual(2);
  await view.unmount();
});

test('a stale role mutation whose row disappeared shows refresh copy without a phantom row', async () => {
  let rows = [grant];
  const fake = adapter({
    list: vi.fn(async () => ({ grants: rows })),
    setRole: vi.fn(async () => {
      rows = [];
      throw { status: 404 };
    }),
  });
  const view = await render(
    tree(
      <ShareDialog
        adapter={fake}
        scope={scope}
        open
        onOpenChange={() => undefined}
      />,
    ),
  );
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  await click(
    document.body.querySelector('[aria-label="Role for Dewi Lestari"]')!,
  );
  await click(
    [...document.body.querySelectorAll('[role="option"]')].find(
      (option) => option.textContent === 'Editor',
    )!,
  );
  await settleUntil(
    () =>
      document.body.textContent?.includes('list has been refreshed') === true,
  );
  expect(document.body.textContent).not.toContain('Dewi Lestari');
  await view.unmount();
});

test('closing returns focus to finalFocus and the open dialog has no serious axe violations', async () => {
  const trigger = document.createElement('button');
  document.body.append(trigger);
  const finalFocus = { current: trigger };
  const fake = adapter();
  function Stateful() {
    const [open, setOpen] = useState(true);
    return (
      <ShareDialog
        adapter={fake}
        scope={scope}
        open={open}
        onOpenChange={setOpen}
        finalFocus={finalFocus}
      />
    );
  }
  const view = await render(tree(<Stateful />));
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  const results = await axe.run(document.body, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(
    results.violations.filter((violation) =>
      ['serious', 'critical'].includes(violation.impact ?? ''),
    ),
  ).toEqual([]);
  await click(
    [...document.body.querySelectorAll('button')].find(
      (button) => button.textContent === 'Done',
    )!,
  );
  await settle();
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
  await view.unmount();
});
