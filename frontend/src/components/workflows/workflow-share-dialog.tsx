'use client';

import type { WorkflowDetail } from '@lexon/contracts';
import type { OrgMemberSummary } from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
import {
  ResourceShareDialog,
  type ResourceShareRow,
} from './resource-share-dialog';

export function WorkflowShareDialog({
  client,
  workflow,
  orgId,
  open,
  onOpenChange,
  onSaved,
  searchMembers,
}: {
  client: WorkflowsApi;
  workflow: WorkflowDetail;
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
      resourceKey={workflow.id}
      title={workflow.title}
      noun="workflow"
      initialVisibility={workflow.visibility}
      open={open}
      onOpenChange={onOpenChange}
      onSaved={onSaved}
      searchMembers={searchMembers}
      loadShares={async () => {
        const current = await client.listShares(workflow.id);
        return {
          visibility: current.visibility,
          shares: current.shares.map((share) => ({
            userId: share.userId,
            role: share.role,
            email: share.email,
            displayName: share.displayName ?? undefined,
          })),
        };
      }}
      saveShares={async (visibility, rows: ResourceShareRow[]) => {
        await client.putShares(workflow.id, {
          visibility,
          shares: rows
            .filter((row) => row.role !== 'owner')
            .map((row) => ({
              userId: row.userId,
              role: row.role === 'owner' ? 'viewer' : row.role,
            })),
        });
      }}
    />
  );
}
