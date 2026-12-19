import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import type { OrgMemberSummary } from '@lexon/contracts';
import { MemberSearch } from '../../src/components/sharing/member-search';
import { render, settle, settleUntil } from '../render';

const scope = {
  orgId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
};
const dewi: OrgMemberSummary = {
  version: 1,
  userId: '33333333-3333-4333-8333-333333333333',
  name: 'Dewi Lestari',
  email: 'dewi@example.test',
  role: 'member',
};
const andi: OrgMemberSummary = {
  ...dewi,
  userId: '44444444-4444-4444-8444-444444444444',
  name: 'Andi Pratama',
  email: 'andi@example.test',
};

function tree(node: ReactNode, client = new QueryClient()) {
  return {
    client,
    node: <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  };
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function advance(ms = 30) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
  await settle();
}
afterEach(() => {
  document.body.innerHTML = '';
});

test('debounces rapid typing, uses the tenant key, and excludes listed members', async () => {
  const search = vi.fn(async () => [dewi, andi]);
  const onPick = vi.fn();
  const { client, node } = tree(
    <MemberSearch
      scope={scope}
      query=""
      onQueryChange={() => undefined}
      searchMembers={search}
      excludeUserIds={new Set([andi.userId])}
      onPick={onPick}
      debounceMs={10}
    />,
  );
  const view = await render(node);
  const input = view.container.querySelector('input')!;
  await type(input, 'D');
  await type(input, 'De');
  await type(input, 'Dewi');
  await advance(25);
  await settleUntil(
    () => document.body.textContent?.includes('Dewi Lestari') === true,
  );
  expect(search).toHaveBeenCalledTimes(1);
  expect((search.mock.calls[0] as unknown[] | undefined)?.[0]).toBe('Dewi');
  expect(document.body.textContent).toContain('Dewi Lestari');
  expect(document.body.textContent).not.toContain('Andi Pratama');
  expect(
    client
      .getQueryCache()
      .findAll()
      .map((query) => query.queryKey),
  ).toContainEqual([
    'tenant',
    scope.orgId,
    'member-search',
    scope.userId,
    'Dewi',
  ]);
  const candidate = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent?.includes('Dewi Lestari'),
  )!;
  await act(async () => {
    candidate.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(onPick).toHaveBeenCalledWith(dewi);
  await view.unmount();
});

test('aborts a superseded search so a late result cannot overwrite the newer query', async () => {
  const signals: AbortSignal[] = [];
  const search = vi.fn(async (_query: string, signal?: AbortSignal) => {
    if (signal) signals.push(signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    return [dewi];
  });
  const view = await render(
    tree(
      <MemberSearch
        scope={scope}
        query=""
        onQueryChange={() => undefined}
        searchMembers={search}
        excludeUserIds={new Set()}
        onPick={() => undefined}
        debounceMs={1}
      />,
    ).node,
  );
  const input = view.container.querySelector('input')!;
  await type(input, 'de');
  await advance(5);
  expect(search).toHaveBeenCalledTimes(1);
  await type(input, 'dewi');
  await advance(5);
  expect(search).toHaveBeenCalledTimes(2);
  expect(signals[0]?.aborted).toBe(true);
  expect(signals[1]?.aborted).toBe(false);
  await view.unmount();
});

test('ArrowDown moves through candidates, Enter picks, and long names clamp', async () => {
  const siti: OrgMemberSummary = {
    ...dewi,
    name: 'Siti Rahmawati Ningsih',
    email: 'siti.rahmawati.ningsih@hukum-nusantara.example.test',
  };
  const onPick = vi.fn();
  const view = await render(
    tree(
      <MemberSearch
        scope={scope}
        query=""
        onQueryChange={() => undefined}
        searchMembers={async () => [siti, andi]}
        excludeUserIds={new Set()}
        onPick={onPick}
        debounceMs={1}
      />,
    ).node,
  );
  const input = view.container.querySelector('input')!;
  await type(input, 'Siti');
  await advance(10);
  await settleUntil(
    () =>
      document.body.textContent?.includes('Siti Rahmawati Ningsih') === true,
  );
  const candidates = [
    ...document.body.querySelectorAll<HTMLButtonElement>(
      '[data-member-candidate]',
    ),
  ];
  expect(candidates).toHaveLength(2);
  expect(candidates[0]?.querySelector('span')?.className).toContain(
    'line-clamp-2',
  );
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(candidates[0]);
  await act(async () => {
    candidates[0]!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
  });
  expect(document.activeElement).toBe(candidates[1]);
  input.focus();
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
  });
  expect(onPick).toHaveBeenCalledWith(siti);
  await view.unmount();
});

test('renders empty and failure states with retry while preserving the draft', async () => {
  let fail = true;
  const search = vi.fn(async () => {
    if (fail) throw new Error('offline');
    return [];
  });
  const view = await render(
    tree(
      <MemberSearch
        scope={scope}
        query=""
        onQueryChange={() => undefined}
        searchMembers={search}
        excludeUserIds={new Set()}
        onPick={() => undefined}
        debounceMs={1}
      />,
    ).node,
  );
  const input = view.container.querySelector('input')!;
  await type(input, 'Siti Rahmawati Ningsih');
  await advance(10);
  await settleUntil(
    () => document.body.querySelector('[role="alert"]') !== null,
  );
  expect(input.value).toBe('Siti Rahmawati Ningsih');
  expect(document.body.textContent).toContain(
    'could not load organization members',
  );
  fail = false;
  const retry = [...document.body.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Try again'),
  )!;
  await act(async () => {
    retry.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await settleUntil(
    () => document.body.textContent?.includes('No members found') === true,
  );
  expect(input.value).toBe('Siti Rahmawati Ningsih');
  await view.unmount();
});
