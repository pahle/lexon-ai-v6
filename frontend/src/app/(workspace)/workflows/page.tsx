'use client';

import { useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { WorkflowsPage } from '@/components/workflows/workflows-page';
import { createWorkflowsClient } from '@/lib/workflows-api';

export default function WorkflowsRoute() {
  const { identity } = useWorkspace();
  const client = useMemo(() => createWorkflowsClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  const scope = {
    orgId: identity.organization.id,
    userId: identity.user.id,
    orgKind: identity.organization.kind,
  };
  return <WorkflowsPage client={client} scope={scope} />;
}
