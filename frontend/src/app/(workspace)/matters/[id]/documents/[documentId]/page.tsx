'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { DocumentPage } from '@/components/matters/documents/document-page';
import { createDocumentsClient } from '@/lib/documents-api';

export default function DocumentRoute() {
  const { identity } = useWorkspace();
  const { documentId } = useParams<{ documentId: string }>();
  const { id } = useParams<{ id: string }>();
  const client = useMemo(() => createDocumentsClient({ baseUrl: '/api' }), []);
  if (!identity) return <LoadingState message="Verifying your workspace…" />;
  return (
    <DocumentPage client={client} projectId={id} documentId={documentId} />
  );
}
