'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { ListFailure } from '@/components/states/list-failure';
import { DocumentVersionsPage } from '@/components/matters/documents/document-versions-page';
import { createDocumentsClient } from '@/lib/documents-api';
import { errorStatus } from '@/lib/error-status';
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
  // Matter metadata decides both the shell chrome and the caller's mutation
  // role. Never degrade either silently to viewer while that query is still
  // unresolved, and never render the document as if a metadata failure were
  // absence of access.
  if (matter.isPending) return <LoadingState message="Preparing the matter…" />;
  if (matter.isError) {
    const status = errorStatus(matter.error);
    const hiddenMatter = status === 403 || status === 404;
    if (!hiddenMatter)
      return (
        <div className="flex flex-1 items-center justify-center px-6 py-16">
          <ListFailure
            thing="the matter"
            onRetry={() => void matter.refetch()}
            className="w-full max-w-xl"
          />
        </div>
      );
  }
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
