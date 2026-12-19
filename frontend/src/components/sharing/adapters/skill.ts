import type { SkillDetail, SkillsApi } from '@/lib/skills-api';
import { skillDisplayName } from '../../skills/skill-display';
import type { ShareAdapter, SharePerson } from '../share-adapter';

export function skillShareAdapter({
  client,
  skill,
  owner,
}: {
  client: SkillsApi;
  skill: SkillDetail;
  owner: SharePerson | null;
}): ShareAdapter {
  return {
    resourceKey: skill.key,
    noun: 'skill',
    title: `Share “${skillDisplayName(skill.name)}”`,
    explanation:
      'Only members of this organization can be added. Editors can update this skill.',
    roles: ['viewer', 'editor'],
    owner,
    async list() {
      const [truth, currentSkill] = await Promise.all([
        client.listShares(skill.key),
        client.read(skill.key),
      ]);
      return {
        visibility: {
          value: currentSkill.visibility,
          ...(skill.scope === 'personal'
            ? {
                organizationDisabledReason:
                  'Personal skills cannot be visible to everyone in the organization. Duplicate the skill to the organization for team-wide use.',
              }
            : {}),
        },
        grants: truth.shares.map((share) => ({
          userId: share.userId,
          name: share.displayName ?? share.email,
          email: share.email,
          role: share.role === 'editor' ? 'editor' : 'viewer',
          ...(share.displayName === null
            ? { restriction: 'No longer a member of this organization.' }
            : {}),
        })),
      };
    },
    async add(userId, role) {
      await client.putShare(skill.key, { userId, role: role ?? 'viewer' });
    },
    async setRole(userId, role) {
      await client.putShare(skill.key, { userId, role });
    },
    async remove(userId) {
      await client.deleteShare(skill.key, userId);
    },
    async setVisibility(value) {
      await client.update(skill.key, { visibility: value });
    },
  };
}
