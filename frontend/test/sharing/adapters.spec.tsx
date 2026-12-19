import { expect, test, vi } from 'vitest';
import type { SkillDetail, SkillsApi } from '../../src/lib/skills-api';
import { skillShareAdapter } from '../../src/components/sharing/adapters/skill';

const skill: SkillDetail = {
  key: 'custom:33333333-3333-4333-8333-333333333333',
  id: '33333333-3333-4333-8333-333333333333',
  scope: 'organization',
  visibility: 'private',
  name: 'ringkas-akta',
  description: 'Summarize deeds.',
  license: null,
  compatibility: null,
  metadata: null,
  body: 'Summarize accurately.',
  enabled: true,
  enabledInOrg: true,
  references: [],
  shares: [],
  role: 'owner',
  canEdit: true,
  canDelete: true,
  canManageShares: true,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
};

test('skill adapter re-reads visibility instead of serving the stale mount-time value', async () => {
  const client = {
    listShares: vi.fn(async () => ({ shares: [] })),
    read: vi.fn(async () => ({
      ...skill,
      visibility: 'organization' as const,
    })),
  } as unknown as SkillsApi;
  const adapter = skillShareAdapter({ client, skill, owner: null });
  const truth = await adapter.list();
  expect(client.read).toHaveBeenCalledWith(skill.key);
  expect(truth.visibility?.value).toBe('organization');
});
