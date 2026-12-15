'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { SkillDetailPage } from '@/components/skills/skill-detail-page';
import { createSkillsClient } from '@/lib/skills-api';
import { createMattersClient } from '@/lib/matters-api';

export default function SkillDetailRoute() {
  const params = useParams<{ key: string }>();
  const { identity } = useWorkspace();
  const client = useMemo(() => createSkillsClient({ baseUrl: '/api' }), []);
  const mattersClient = useMemo(
    () => createMattersClient({ baseUrl: '/api' }),
    [],
  );
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return (
    <SkillDetailPage
      client={client}
      scope={{
        orgId: identity.organization.id,
        userId: identity.user.id,
        orgKind: identity.organization.kind,
      }}
      skillKey={decodeURIComponent(params.key)}
      searchMembers={(q, signal) => mattersClient.searchMembers({ q }, signal)}
    />
  );
}
