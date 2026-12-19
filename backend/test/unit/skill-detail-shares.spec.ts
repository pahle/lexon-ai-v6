import { randomUUID } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { beginTestSession } from '../../src/infrastructure/db/testing/provision.js';
import { SkillsService } from '../../src/modules/skills/skills.service.js';

const orgId = randomUUID();
const userId = randomUUID();
const targetId = randomUUID();
const skillId = randomUUID();
const ctx = { orgId, userId, role: 'owner' as const };
const row = {
  id: skillId,
  scope: 'personal' as const,
  visibility: 'private' as const,
  ownerUserId: userId,
  name: 'ringkas-akta',
  description: 'Summarize deeds.',
  license: null,
  compatibility: null,
  metadata: null,
  body: '## Instructions\n\nSummarize accurately.',
  enabledInOrg: true,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
};

test('skill detail keeps share entries minimal even though owner-only share summaries carry profile facts', async () => {
  const client = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) };
  const tx = beginTestSession(
    client as never,
    { orgId, userId } as never,
    {} as never,
  );
  const database = {
    withTenant: async (
      _scope: unknown,
      work: (tx: unknown) => Promise<unknown>,
    ) => work(tx),
  };
  const repository = {
    skillAccess: vi.fn(async () => 'owner'),
    byId: vi.fn(async () => row),
    listReferences: vi.fn(async () => []),
    listShares: vi.fn(async () => [
      {
        userId: targetId,
        email: 'dewi@example.test',
        displayName: 'Dewi Lestari',
        role: 'viewer' as const,
      },
    ]),
    getPreference: vi.fn(async () => null),
  };
  const service = new SkillsService(database as never, repository as never);

  const detail = await service.get(ctx, `custom:${skillId}`);

  expect(detail.shares).toEqual([{ userId: targetId, role: 'viewer' }]);
});
