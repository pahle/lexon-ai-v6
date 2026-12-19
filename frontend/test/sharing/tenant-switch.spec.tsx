import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { expect, test, vi } from 'vitest';
import type { OrgMemberSummary } from '@lexon/contracts';
import { transitionTenant } from '../../src/lib/tenant-queries';
import type { ShareAdapter } from '../../src/components/sharing/share-adapter';
import { ShareDialog } from '../../src/components/sharing/share-dialog';
import { render, settle, settleUntil } from '../render';

const orgA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const orgB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const userId = '33333333-3333-4333-8333-333333333333';
const dewiA: OrgMemberSummary = {
  version: 1,
  userId: '44444444-4444-4444-8444-444444444444',
  name: 'Dewi Lestari',
  email: 'dewi-a@example.test',
  role: 'member',
};
const dewiB: OrgMemberSummary = {
  ...dewiA,
  userId: '55555555-5555-4555-8555-555555555555',
  email: 'dewi-b@example.test',
};
const organization = (id: string, name: string) => ({
  version: 1 as const,
  id,
  name,
  slug: name.toLowerCase(),
  kind: 'team' as const,
  state: 'active' as const,
  role: 'owner' as const,
  require2fa: false,
  createdAt: '2026-12-19T00:00:00.000Z',
});
const adapter: ShareAdapter = {
  resourceKey: 'resource',
  noun: 'workflow',
  title: 'Share “Workflow”',
  explanation: 'Only members of this organization can be added.',
  roles: ['viewer'],
  owner: null,
  list: vi.fn(async () => ({ grants: [] })),
  add: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
};
function tree(node: ReactNode, client: QueryClient) {
  if (!client.getQueryData(['identity']))
    client.setQueryData(['identity'], {
      user: { id: userId },
      organization: { id: orgA },
    });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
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

test('switching tenants discards the prior tenant search and reloads fresh people without duplicates', async () => {
  const client = new QueryClient();
  let tenant = orgA;
  const search = vi.fn(async (query: string) => [
    tenant === orgA ? dewiA : dewiB,
  ]);
  const scope = (orgId: string) => ({ orgId, userId });
  const dialog = (orgId: string) => (
    <ShareDialog
      adapter={adapter}
      scope={scope(orgId)}
      open
      onOpenChange={() => undefined}
      searchMembers={search}
    />
  );
  const view = await render(tree(dialog(orgA), client));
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
    'Dewi',
  );
  await settleUntil(
    () => document.body.textContent?.includes('dewi-a@example.test') === true,
  );
  tenant = orgB;
  await transitionTenant(client, organization(orgB, 'org-b'));
  expect(
    client.getQueryData(['tenant', orgA, 'member-search', userId, 'Dewi']),
  ).toBeUndefined();
  await view.unmount();
  const next = await render(tree(dialog(orgB), client));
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
    'Dewi',
  );
  await settleUntil(
    () => document.body.textContent?.includes('dewi-b@example.test') === true,
  );
  expect(document.body.textContent).not.toContain('dewi-a@example.test');
  expect(
    client.getQueryData(['tenant', orgB, 'member-search', userId, 'Dewi']),
  ).toBeDefined();
  await next.unmount();
  await settle();
});

test('a mutation that finishes after tenant switch cannot repopulate the old tenant share cache', async () => {
  const client = new QueryClient();
  client.setQueryData(['identity'], {
    user: { id: userId },
    organization: { id: orgA },
  });
  let finishAdd!: () => void;
  const pendingAdd = new Promise<void>((resolve) => {
    finishAdd = resolve;
  });
  const slowAdapter: ShareAdapter = {
    ...adapter,
    list: vi.fn(async () => ({ grants: [] })),
    add: vi.fn(() => pendingAdd),
  };
  const scope = { orgId: orgA, userId };
  const view = await render(
    tree(
      <ShareDialog
        adapter={slowAdapter}
        scope={scope}
        open
        onOpenChange={() => undefined}
        searchMembers={async () => [dewiA]}
      />,
      client,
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
    'Dewi',
  );
  await settleUntil(
    () => document.body.textContent?.includes('dewi-a@example.test') === true,
  );
  await act(async () => {
    [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Dewi Lestari'))!
      .click();
  });
  await settleUntil(() =>
    [...document.body.querySelectorAll('button')].some(
      (button) => button.textContent?.trim() === 'Add',
    ),
  );
  await act(async () => {
    [...document.body.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Add')!
      .click();
  });
  await settleUntil(
    () => (slowAdapter.add as ReturnType<typeof vi.fn>).mock.calls.length === 1,
  );
  await transitionTenant(client, organization(orgB, 'org-b'));
  // The shell replaces the workspace tree on an organization switch. Unmount
  // before the late mutation settles so the assertion isolates the mutation
  // write rather than an active observer recreating the removed query.
  await view.unmount();
  const shareKey = ['tenant', orgA, 'share', 'workflow', 'resource'];
  expect(client.getQueryData(shareKey)).toBeUndefined();
  const listCallsBeforeFinish = (slowAdapter.list as ReturnType<typeof vi.fn>)
    .mock.calls.length;
  finishAdd();
  await settle();
  await settle();
  expect(client.getQueryData(shareKey)).toBeUndefined();
  expect((slowAdapter.list as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
    listCallsBeforeFinish,
  );
});
