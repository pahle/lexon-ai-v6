'use client';

import type { OrgMemberSummary } from '@lexon/contracts';
import type { SkillDetail, SkillsApi } from '@/lib/skills-api';
import { skillDisplayName } from './skill-display';
import {
  ResourceShareDialog,
  type ResourceShareRow,
} from '../workflows/resource-share-dialog';

export function SkillShareDialog({
  client,
  skill,
  orgId,
  open,
  onOpenChange,
  onSaved,
  searchMembers,
}: {
  client: SkillsApi;
  skill: SkillDetail;
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  searchMembers: (
    q: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
}) {
  return (
    <ResourceShareDialog
      orgId={orgId}
      resourceKey={skill.key}
      title={skillDisplayName(skill.name)}
      noun="skill"
      initialVisibility={skill.visibility}
      organizationDisabled={skill.scope === 'personal'}
      open={open}
      onOpenChange={onOpenChange}
      onSaved={onSaved}
      searchMembers={searchMembers}
      loadShares={async () => {
        const current = await client.listShares(skill.key);
        return {
          visibility: skill.visibility,
          shares: current.shares.map((share) => ({
            userId: share.userId,
            role: share.role,
          })),
        };
      }}
      saveShares={async (visibility, rows: ResourceShareRow[]) => {
        const current = await client.listShares(skill.key);
        if (visibility !== skill.visibility)
          await client.update(skill.key, { visibility });
        const before = new Map(
          current.shares.map((row) => [row.userId, row.role]),
        );
        const after = new Map(rows.map((row) => [row.userId, row.role]));
        for (const [userId, role] of after)
          if (
            role !== 'owner' &&
            (!before.has(userId) || before.get(userId) !== role)
          )
            await client.putShare(skill.key, { userId, role });
        for (const userId of before.keys())
          if (!after.has(userId)) await client.deleteShare(skill.key, userId);
      }}
    />
  );
}
