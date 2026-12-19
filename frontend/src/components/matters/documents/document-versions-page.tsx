// F7 task 12 / prototype r19 — the versions view: the document's versions
// table as the main content (r19 docVersions), centered at the prototype's
// 920px with the count footer, under the same document topbar the viewer
// registers. Reached from the document overflow menu's Versions entry.
'use client';

import { useContext, useEffect, type FC } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileQuestionIcon } from 'lucide-react';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { ShellHeaderContext } from '@/components/shell/shell-header-context';
import { documentHeaderContent } from './document-header';
import { useDocumentActionDialogs } from './document-action-dialogs';
import { useVersionActionDialogs } from './version-action-dialogs';
import { VersionList } from './version-list';
import type { DocumentAccess } from './documents-card';

export const DocumentVersionsPage: FC<{
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  matter?: { name: string; access: DocumentAccess };
  userId?: string;
}> = ({ client, projectId, documentId, matter, userId }) => {
  const router = useRouter();
  const setHeader = useContext(ShellHeaderContext);
  const detail = useQuery({
    queryKey: ['documents', projectId, documentId, 'detail'],
    queryFn: () => client.detail(projectId, documentId),
    retry: false,
  });
  const versions = useQuery({
    queryKey: ['documents', projectId, documentId, 'versions'],
    queryFn: () => client.versions(projectId, documentId),
    enabled: detail.isSuccess,
    retry: false,
  });
  const document = detail.data;
  const current = document?.currentVersion ?? null;
  const access = matter?.access ?? 'viewer';
  const actionDialogs = useDocumentActionDialogs({
    client,
    projectId,
    documentId,
    displayName: document?.displayName ?? '',
    onRenamed: () => void detail.refetch(),
  });
  const versionDialogs = useVersionActionDialogs({
    client,
    projectId,
    documentId,
    onChanged: () => {
      void detail.refetch();
      void versions.refetch();
    },
  });

  useEffect(() => {
    if (!document || !matter) return;
    setHeader(
      documentHeaderContent({
        client,
        projectId,
        documentId,
        document,
        matterName: matter.name,
        access,
        userId,
        current,
        onRename: actionDialogs.openRename,
        onDelete: actionDialogs.openDelete,
        onRetried: () => detail.refetch(),
        onVersions: () =>
          router.push(`/matters/${projectId}/documents/${documentId}/versions`),
      }),
    );
    return () => setHeader(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    document,
    matter,
    access,
    userId,
    client,
    projectId,
    documentId,
    setHeader,
  ]);

  if (detail.isError) {
    const status =
      typeof detail.error === 'object' &&
      detail.error !== null &&
      'status' in detail.error &&
      typeof detail.error.status === 'number'
        ? detail.error.status
        : undefined;
    if (status !== 403 && status !== 404)
      return (
        <div className="flex flex-1 items-center justify-center px-6 py-16">
          <ErrorState
            layout="list"
            thing="the document"
            onRetry={() => void detail.refetch()}
            className="w-full max-w-xl"
          />
        </div>
      );
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
        <span className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
          <FileQuestionIcon className="size-6" aria-hidden />
        </span>
        <h1 className="mt-1 text-lg font-medium">Document not found</h1>
        <p className="text-muted-foreground max-w-md text-sm">
          This document was deleted, or you do not have access to it. Ask the
          matter owner if you expected to see it.
        </p>
        <Button
          size="lg"
          className="mt-3"
          nativeButton={false}
          render={<Link href={`/matters/${projectId}`} />}
        >
          Back to the matter
        </Button>
      </div>
    );
  }
  if (versions.isError)
    return (
      <div className="flex flex-1 items-center justify-center px-6 py-16">
        <ErrorState
          layout="list"
          thing="the versions"
          onRetry={() => void versions.refetch()}
          className="w-full max-w-xl"
        />
      </div>
    );
  if (!document || !versions.data)
    return <LoadingState label="Preparing the versions…" />;

  // r19 docVersions: the versions card is the main content, centered at
  // 920px — not a panel under the viewer.
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-[920px] flex-1 px-4 py-5 md:px-6">
        <VersionList
          versions={versions.data.items}
          currentVersionId={current?.id ?? null}
          downloadUrl={(versionNumber) =>
            client.downloadUrl(projectId, documentId, versionNumber)
          }
          canDownload
          canManage={access === 'owner' || access === 'editor'}
          onRestore={versionDialogs.openRestore}
          onRename={versionDialogs.openRename}
          onDelete={versionDialogs.openDelete}
          onOpen={(version) =>
            router.push(
              `/matters/${projectId}/documents/${documentId}?version=${version.versionNumber}`,
            )
          }
        />
        {actionDialogs.dialogs}
        {versionDialogs.dialogs}
      </div>
    </div>
  );
};
