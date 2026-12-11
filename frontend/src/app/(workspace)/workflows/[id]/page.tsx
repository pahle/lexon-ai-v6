'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { WorkflowDetailPage } from '@/components/workflows/workflow-detail-page';
import { createWorkflowsClient } from '@/lib/workflows-api';
import { createMattersClient } from '@/lib/matters-api';

export default function WorkflowDetailRoute() {
  const { identity } = useWorkspace();
  const { id } = useParams<{ id: string }>();
  const client = useMemo(() => createWorkflowsClient({ baseUrl: '/api' }), []);
  const mattersClient = useMemo(
    () => createMattersClient({ baseUrl: '/api' }),
    [],
  );
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  const scope = {
    orgId: identity.organization.id,
    userId: identity.user.id,
    orgKind: identity.organization.kind,
  };
  return (
    <WorkflowDetailPage
      client={client}
      mattersClient={mattersClient}
      scope={scope}
      workflowId={id}
    />
  );
}
