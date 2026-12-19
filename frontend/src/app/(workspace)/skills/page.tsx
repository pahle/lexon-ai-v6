'use client';

import { useMemo } from 'react';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states';
import { SkillsPage } from '@/components/skills/skills-page';
import { createSkillsClient } from '@/lib/skills-api';

export default function SkillsRoute() {
  const { identity } = useWorkspace();
  const client = useMemo(() => createSkillsClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState label="Verifying your workspace…" />;
  return (
    <SkillsPage
      client={client}
      scope={{
        orgId: identity.organization.id,
        userId: identity.user.id,
        orgKind: identity.organization.kind,
      }}
    />
  );
}
