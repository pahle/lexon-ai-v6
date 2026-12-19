'use client';

import { useMemo } from 'react';
import type { LibraryKind, LibraryScope } from '@lexon/contracts';
import { LibraryPage } from '@/components/library/library-page';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { createDocumentsClient } from '@/lib/documents-api';
import { createLibraryClient } from '@/lib/library-api';
import { createMattersClient } from '@/lib/matters-api';

export function LibraryCollectionClient({
  libraryScope,
  kind,
}: {
  libraryScope: LibraryScope;
  kind: LibraryKind;
}) {
  const { identity } = useWorkspace();
  const client = useMemo(() => createLibraryClient({ baseUrl: '/api' }), []);
  const mattersClient = useMemo(
    () => createMattersClient({ baseUrl: '/api' }),
    [],
  );
  const documentsClient = useMemo(
    () => createDocumentsClient({ baseUrl: '/api' }),
    [],
  );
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
      userId={identity.user.id}
      orgRole={identity.organization.role}
      mattersClient={mattersClient}
      documentsClient={documentsClient}
    />
  );
}
