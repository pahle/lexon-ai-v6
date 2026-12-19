'use client';

import { useMemo } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from '@/components/shell/workspace-provider';
import { LoadingState } from '@/components/states/page-states';
import { ListFailure } from '@/components/states/list-failure';
import { DocumentPage } from '@/components/matters/documents/document-page';
import { createDocumentsClient } from '@/lib/documents-api';
import { errorStatus } from '@/lib/error-status';
import { createMattersClient } from '@/lib/matters-api';

function numeric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseCitationAnchor(page: number, raw: string | null) {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const bboxRaw = parsed.bbox;
    const bbox =
      bboxRaw && typeof bboxRaw === 'object'
        ? {
            x: numeric((bboxRaw as Record<string, unknown>).x) ?? 0,
            y: numeric((bboxRaw as Record<string, unknown>).y) ?? 0,
            width: numeric((bboxRaw as Record<string, unknown>).width) ?? 0,
            height: numeric((bboxRaw as Record<string, unknown>).height) ?? 0,
          }
        : null;
    return {
      page,
      ...(bbox && bbox.width > 0 && bbox.height > 0
        ? { bbox }
        : { bbox: null }),
    };
  } catch {
    return { page, bbox: null };
  }
}

export default function DocumentRoute() {
  const { identity } = useWorkspace();
  const { documentId } = useParams<{ documentId: string }>();
  const { id } = useParams<{ id: string }>();
  const client = useMemo(() => createDocumentsClient({ baseUrl: '/api' }), []);
  const matters = useMemo(() => createMattersClient({ baseUrl: '/api' }), []);
  const searchParams = useSearchParams();
  const page = Math.max(
    1,
    Number.parseInt(searchParams.get('page') ?? '1', 10) || 1,
  );
  const citationAnchor = parseCitationAnchor(page, searchParams.get('anchor'));
  const focusEditId = searchParams.get('focusEdit');
  const requestedVersion = Number.parseInt(
    searchParams.get('version') ?? '',
    10,
  );
  // The breadcrumb chip and the role-gated header menu read the matter's
  // name and the caller's access; the document itself carries neither.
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
    <DocumentPage
      client={client}
      projectId={id}
      documentId={documentId}
      {...(matter.data
        ? {
            matter: { name: matter.data.name, access: matter.data.myRole },
          }
        : {})}
      userId={identity.user.id}
      authorName={identity.user.name}
      {...(focusEditId ? { focusEditId } : {})}
      initialPage={page}
      {...(Number.isFinite(requestedVersion) && requestedVersion > 0
        ? { versionNumber: requestedVersion }
        : {})}
      {...(citationAnchor ? { citationAnchor } : {})}
    />
  );
}
