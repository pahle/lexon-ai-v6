'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { DocumentVersionsPage } from '@/components/matters/documents/document-versions-page';
import { createDocumentsClient } from '@/lib/documents-api';
import { createMattersClient } from '@/lib/matters-api';

export default function DocumentVersionsRoute() {
  const { identity } = useWorkspace();
  const { documentId } = useParams<{ documentId: string }>();
  const { id } = useParams<{ id: string }>();
  const client = useMemo(() => createDocumentsClient({ baseUrl: '/api' }), []);
  const matters = useMemo(() => createMattersClient({ baseUrl: '/api' }), []);
  const matter = useQuery({
    queryKey: ['matters', id, 'detail'],
    queryFn: () => matters.detail(id),
    retry: false,
  });
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return (
    <DocumentVersionsPage
      client={client}
      projectId={id}
      documentId={documentId}
      {...(matter.data
        ? {
            matter: { name: matter.data.name, access: matter.data.myRole },
          }
        : {})}
      userId={identity.user.id}
    />
  );
}
