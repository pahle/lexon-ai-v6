// F7 task 12 / prototype r19 — the document detail page: PDFs render in
// the pdfjs viewer, DOCX shows the preview-unavailable panel, the
// versions table tags the current version, and deleted or inaccessible
// documents land on the not-found panel.
'use client';

import { useEffect, useState, type FC } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { FileQuestionIcon } from 'lucide-react';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states/page-states';
import { Button } from '@/components/ui/button';
import { DocxPending } from './docx-pending';
import {
  loadPdfDocument,
  PdfViewer,
  type PdfDocumentHandle,
} from './pdf-viewer';
import { VersionList } from './version-list';

export const DocumentPage: FC<{
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  loadDocument?: (src: string) => Promise<PdfDocumentHandle>;
}> = ({ client, projectId, documentId, loadDocument = loadPdfDocument }) => {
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

  if (detail.isError) {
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
  if (!detail.data) return <LoadingState message="Preparing the document…" />;
  const document = detail.data;
  const current = document.currentVersion;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-baseline gap-3">
        <h1 className="text-lg font-medium">{document.displayName}</h1>
      </header>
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
      {versions.data && (
        <VersionList
          versions={versions.data.items}
          currentVersionId={current?.id ?? null}
          downloadUrl={(versionNumber) =>
            client.downloadUrl(projectId, documentId, versionNumber)
          }
          canDownload
        />
      )}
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
