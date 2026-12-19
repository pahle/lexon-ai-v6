import type { WorkflowDetail } from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
import type { ShareAdapter, SharePerson } from '../share-adapter';

export function workflowShareAdapter({
  client,
  workflow,
  owner,
}: {
  client: WorkflowsApi;
  workflow: WorkflowDetail;
  owner: SharePerson | null;
}): ShareAdapter {
  return {
    resourceKey: workflow.id,
    noun: 'workflow',
    title: `Share “${workflow.title}”`,
    explanation:
      'Only members of this organization can be added. Editors can update and run this workflow.',
    roles: ['viewer', 'editor'],
    owner,
    async list() {
      const truth = await client.listShares(workflow.id);
      return {
        visibility: { value: truth.visibility },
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
      await client.upsertShare(workflow.id, userId, { role: role ?? 'viewer' });
    },
    async setRole(userId, role) {
      await client.upsertShare(workflow.id, userId, { role });
    },
    async remove(userId) {
      await client.deleteShare(workflow.id, userId);
    },
    async setVisibility(value) {
      await client.setVisibility(workflow.id, { visibility: value });
    },
  };
}
