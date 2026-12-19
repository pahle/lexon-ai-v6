import { expect, it, vi } from 'vitest';
import { createMattersClient } from '../src/lib/matters-api';

const summary = {
  version: 1,
  id: '00000000-0000-4000-8000-000000000101',
  name: 'Acme v. Globex',
  matterNumber: null,
  practiceArea: null,
  owner: {
    userId: '00000000-0000-4000-8000-000000000001',
    name: 'Amara Wijaya',
  },
  myRole: 'owner',
  memberCount: 0,
  chatCount: 0,
  lastActivityAt: '2026-11-20T09:00:00.000Z',
  createdAt: '2026-11-20T09:00:00.000Z',
} as const;

it('matters api: create accepts the server project-summary response', async () => {
  const fetchImpl = vi.fn(
    async () =>
      new Response(JSON.stringify(summary), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
  ) as unknown as typeof fetch;
  const created = await createMattersClient({
    baseUrl: '/api',
    fetch: fetchImpl,
  }).create({
    id: '00000000-0000-4000-8000-000000000199',
    name: 'Acme v. Globex',
  });
  expect(created).toEqual(summary);
  const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
  expect(JSON.parse(String((init as RequestInit).body))).toEqual({
    id: '00000000-0000-4000-8000-000000000199',
    name: 'Acme v. Globex',
  });
});
