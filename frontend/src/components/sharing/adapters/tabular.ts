import type { TabularApi } from '@/lib/tabular-api';
import type { ShareAdapter, SharePerson } from '../share-adapter';

export function tabularShareAdapter({
  client,
  review,
  owner,
}: {
  client: TabularApi;
  review: { id: string; name: string };
  owner: SharePerson | null;
}): ShareAdapter {
  return {
    resourceKey: review.id,
    noun: 'tabular review',
    title: `Share “${review.name}”`,
    explanation:
      'Viewers can inspect cells and citations and export XLSX; editors can configure columns and start runs.',
    roles: ['viewer', 'editor'],
    owner,
    async list() {
      return {
        grants: (await client.listShares(review.id)).map((share) => ({
          userId: share.userId,
          name: share.displayName ?? share.email,
          email: share.email,
          role: share.role,
          ...(share.displayName === null
            ? { restriction: 'No longer a member of this organization.' }
            : {}),
        })),
      };
    },
    async add(userId, role) {
      await client.grantShare(review.id, { userId, role: role ?? 'viewer' });
    },
    async setRole(userId, role) {
      await client.updateShare(review.id, userId, { role });
    },
    async remove(userId) {
      await client.removeShare(review.id, userId);
    },
  };
}
