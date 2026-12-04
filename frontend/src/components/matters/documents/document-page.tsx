// F7 task 12 / prototype r19 — the document detail page: PDFs render in
// the pdfjs viewer, DOCX shows the preview-unavailable panel, the
// versions table tags the current version, and deleted or inaccessible
// documents land on the not-found panel.
'use client';

import { useEffect, useState, type FC } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileQuestionIcon } from 'lucide-react';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states/page-states';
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
      <div className="border-border bg-background flex flex-col items-center gap-3 rounded-[12px] border px-6 py-16 text-center">
        <FileQuestionIcon
          className="text-muted-foreground size-8"
          aria-hidden
        />
        <p className="text-sm font-medium">Document not found</p>
        <p className="text-muted-foreground max-w-md text-sm">
          This document was deleted or you no longer have access to it. If it
          should exist, ask the matter owner to check your access.
        </p>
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
