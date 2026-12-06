// F7 task 12 / prototype r19 — the document detail page: the r19 breadcrumb
// (matter chip › document title) registers into the shell topbar with the
// Download action and the role-gated overflow menu; PDFs render in the
// pdfjs viewer, DOCX shows the preview-unavailable panel, the versions
// table tags the current version, and deleted or inaccessible documents
// land on the not-found panel.
'use client';

import { useContext, useEffect, useState, type FC } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { FileQuestionIcon } from 'lucide-react';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states/page-states';
import { Button } from '@/components/ui/button';
import { ShellHeaderContext } from '@/components/shell/shell-header-context';
import { documentHeaderContent } from './document-header';
import { useDocumentActionDialogs } from './document-action-dialogs';
import { useRouter } from 'next/navigation';
import { DocxPending } from './docx-pending';
import {
  loadPdfDocument,
  PdfViewer,
  type PdfDocumentHandle,
} from './pdf-viewer';
import type { DocumentAccess } from './documents-card';

export const DocumentPage: FC<{
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  /** Matter name + the caller's access, for the breadcrumb chip and the
   * role-gated header menu. */
  matter?: { name: string; access: DocumentAccess };
  userId?: string;
  loadDocument?: (src: string) => Promise<PdfDocumentHandle>;
}> = ({
  client,
  projectId,
  documentId,
  matter,
  userId,
  loadDocument = loadPdfDocument,
}) => {
  const detail = useQuery({
    queryKey: ['documents', projectId, documentId, 'detail'],
    queryFn: () => client.detail(projectId, documentId),
    retry: false,
  });

  const setHeader = useContext(ShellHeaderContext);
  const router = useRouter();
  const actionDialogs = useDocumentActionDialogs({
    client,
    projectId,
    documentId,
    displayName: detail.data?.displayName ?? '',
    onRenamed: () => void detail.refetch(),
  });

  const document = detail.data;
  const current = document?.currentVersion ?? null;
  const access = matter?.access ?? 'viewer';
  const canMutate = access !== 'viewer';

  // The r19 topbar: matter chip › document title on the left, Download +
  // overflow menu on the right. Registered into the shell header and
  // cleared on unmount or when the document identity changes.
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
    canMutate,
    client,
    projectId,
    documentId,
    setHeader,
  ]);

  if (detail.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <span className="bg-muted text-muted-foreground flex size-14 items-center justify-center rounded-[14px]">
          <FileQuestionIcon className="size-6" aria-hidden />
        </span>
        <h1 className="font-serif text-[32px] font-normal">
          Document not found
        </h1>
        <p className="text-muted-foreground max-w-md text-[15px] leading-[1.55]">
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
  if (!document) return <LoadingState message="Preparing the document…" />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {current !== null &&
        current.status === 'ready' &&
        current.mediaType === 'application/pdf' && (
          <PdfViewerLoader
            src={client.contentUrl(
              projectId,
              documentId,
              current.versionNumber,
            )}
            lowTextPages={current.lowTextPages}
            loadDocument={loadDocument}
          />
        )}
      {current !== null &&
        current.status === 'ready' &&
        current.mediaType !== 'application/pdf' && (
          <DocxPending
            projectId={projectId}
            displayName={document.displayName}
            downloadUrl={client.downloadUrl(
              projectId,
              documentId,
              current.versionNumber,
            )}
          />
        )}
      {current !== null && current.status !== 'ready' && (
        <p className="text-muted-foreground border-border bg-background rounded-[12px] border px-6 py-10 text-center text-sm">
          {current.status === 'blocked'
            ? 'This file was blocked by the malware scan and cannot be viewed.'
            : 'This version is still processing — the preview appears when it is ready.'}
        </p>
      )}
      {actionDialogs.dialogs}
    </div>
  );
};

/** Loads the pdfjs document lazily — the heavy library never enters the
 * initial bundle path for non-PDF states. */
const PdfViewerLoader: FC<{
  src: string;
  lowTextPages: readonly number[];
  loadDocument: (src: string) => Promise<PdfDocumentHandle>;
}> = ({ src, lowTextPages, loadDocument }) => {
  const [handle, setHandle] = useState<PdfDocumentHandle | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let loaded: PdfDocumentHandle | null = null;
    void (async () => {
      try {
        loaded = await loadDocument(src);
        if (cancelled) {
          await loaded.destroy();
          return;
        }
        setHandle(loaded);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (loaded) void loaded.destroy();
    };
  }, [src, loadDocument]);
  if (failed)
    return (
      <p className="text-muted-foreground border-border bg-background rounded-[12px] border px-6 py-10 text-center text-sm">
        The preview could not be loaded — download the file instead.
      </p>
    );
  if (!handle) return <LoadingState message="Preparing the preview…" />;
  return <PdfViewer document={handle} lowTextPages={lowTextPages} />;
};
