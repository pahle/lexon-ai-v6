'use client';

import { useMemo } from 'react';
import type { LibraryKind, LibraryScope } from '@lexon/contracts';
import { LibraryPage } from '@/components/library/library-page';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { createLibraryClient } from '@/lib/library-api';

export function LibraryCollectionClient({
  libraryScope,
  kind,
}: {
  libraryScope: LibraryScope;
  kind: LibraryKind;
}) {
  const { identity } = useWorkspace();
  const client = useMemo(() => createLibraryClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return (
    <LibraryPage
      client={client}
      tenantKey={`${identity.organization.id}:${identity.user.id}`}
      libraryScope={libraryScope}
      kind={kind}
      organizationKind={identity.organization.kind}
      organizationName={identity.organization.name}
      userName={identity.user.name}
      orgRole={identity.organization.role}
    />
  );
}
