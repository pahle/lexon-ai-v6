import { expect, test } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { transitionTenant } from '../src/lib/tenant-queries';
test('tenant transition cancels and removes old state before publishing new selection', async () => {
  const client = new QueryClient();
  client.setQueryData(['tenant', 'old', 'documents'], ['Private old content']);
  let finish: (value: string[]) => void = () => {};
  const late = client
    .fetchQuery({
      queryKey: ['tenant', 'old', 'late'],
      queryFn: () =>
        new Promise<string[]>((resolve) => {
          finish = resolve;
        }),
    })
    .catch(() => undefined);
  await transitionTenant(client, {
    version: 1,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Next',
    slug: 'next',
    kind: 'team',
    state: 'active',
    role: 'member',
    require2fa: false,
    createdAt: '2026-11-01T00:00:00Z',
  });
  finish(['Late old content']);
  await late;
  expect(client.getQueriesData({ queryKey: ['tenant', 'old'] })).toEqual([]);
  expect(client.getQueryData(['active-organization'])).toMatchObject({
    name: 'Next',
  });
});

test('tenant transition removes legacy non-global families and preserves global families', async () => {
  const client = new QueryClient();
  client.setQueryData(['matters', 'old-org', 'list'], ['matter']);
  client.setQueryData(['skills', 'old-org', 'list'], ['skill']);
  client.setQueryData(['org-member-search', 'old-org', 'Dewi'], ['person']);
  client.setQueryData(['identity'], { user: { id: 'user' } });
  client.setQueryData(['account', 'security'], { ok: true });
  client.setQueryData(['organizations'], ['org']);
  client.setQueryData(['platform', 'accounts'], ['account']);
  await transitionTenant(client, {
    version: 1,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'Next',
    slug: 'next',
    kind: 'team',
    state: 'active',
    role: 'member',
    require2fa: false,
    createdAt: '2026-11-01T00:00:00Z',
  });
  expect(client.getQueryData(['matters', 'old-org', 'list'])).toBeUndefined();
  expect(client.getQueryData(['skills', 'old-org', 'list'])).toBeUndefined();
  expect(
    client.getQueryData(['org-member-search', 'old-org', 'Dewi']),
  ).toBeUndefined();
  expect(client.getQueryData(['identity'])).toBeDefined();
  expect(client.getQueryData(['account', 'security'])).toBeDefined();
  expect(client.getQueryData(['organizations'])).toBeDefined();
  expect(client.getQueryData(['platform', 'accounts'])).toBeDefined();
});
