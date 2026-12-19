// F7 task 12 / prototype r19 — the document detail page: the r19 breadcrumb
// (matter chip › document title) registers into the shell topbar with the
// Download action and the role-gated overflow menu; PDFs render in the
// pdfjs viewer, DOCX shows the preview-unavailable panel, the versions
// table tags the current version, and deleted or inaccessible documents
// land on the not-found panel.
'use client';

import { useContext, useEffect, useMemo, useState, type FC } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import Link from 'next/link';
import { FileQuestionIcon } from 'lucide-react';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states/page-states';
import { ListFailure } from '@/components/states/list-failure';
import { Button } from '@/components/ui/button';
import { ShellHeaderContext } from '@/components/shell/shell-header-context';
import { documentHeaderContent } from './document-header';
import { useDocumentActionDialogs } from './document-action-dialogs';
import { useRouter } from 'next/navigation';
import {
  loadPdfDocument,
  PdfViewer,
  type PdfDocumentHandle,
} from './pdf-viewer';
import type { DocumentAccess } from './documents-card';
import { DocxEditorShell } from '@/modules/docx-editor/editor-shell';
import { PreviewPreparing, PreviewUnavailable } from './docx-pending';
import type { EditorApi } from '@/modules/docx-editor/types';

function bindEditorApi(
  client: DocumentsApi,
  projectId: string,
  documentId: string,
): EditorApi {
  return {
    openEditor: () => client.openEditor(projectId, documentId),
    downloadDraftBytes: () => client.downloadEditorDraft(projectId, documentId),
    fetchBytes: async (url) => {
      const response = await fetch(url, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok)
        throw Object.assign(new Error('Document bytes unavailable'), {
          status: response.status,
        });
      return new Uint8Array(await response.arrayBuffer());
    },
    contentUrl: (version) => client.contentUrl(projectId, documentId, version),
    saveDraft: (input) => client.saveEditorDraft(projectId, documentId, input),
    saveVersion: (input) =>
      client.saveEditorVersion(projectId, documentId, input),
    acquireLock: () => client.acquireEditorLock(projectId, documentId),
    heartbeatLock: (leaseToken) =>
      client.heartbeatEditorLock(projectId, documentId, leaseToken),
    releaseLock: (leaseToken) =>
      client.releaseEditorLock(projectId, documentId, leaseToken),
    forceReleaseLock: () =>
      client.forceReleaseEditorLock(projectId, documentId),
    exportUrl: (format) =>
      client.editorExportUrl(projectId, documentId, format),
    listEdits: () => client.listEditorEdits(projectId, documentId),
    decideEdit: (editId, input) =>
      client.decideEditorEdit(projectId, documentId, editId, input),
  };
}

export const DocumentPage: FC<{
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  /** Matter name + the caller's access, for the breadcrumb chip and the
   * role-gated header menu. */
  matter?: { name: string; access: DocumentAccess };
  userId?: string;
  authorName?: string;
  focusEditId?: string;
  loadDocument?: (src: string) => Promise<PdfDocumentHandle>;
  initialPage?: number;
  /** Inspects an immutable older version instead of the current one. */
  versionNumber?: number;
  citationAnchor?: {
    readonly page: number;
    readonly bbox: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    } | null;
  };
}> = ({
  client,
  projectId,
  documentId,
  matter,
  userId,
  authorName,
  focusEditId,
  loadDocument = loadPdfDocument,
  initialPage,
  versionNumber,
  citationAnchor,
}) => {
  const detail = useQuery({
    queryKey: ['documents', projectId, documentId, 'detail'],
    queryFn: () => client.detail(projectId, documentId),
    retry: false,
    // F7.1 task 13 — the viewer follows post-ready enrichment: while OCR is
    // queued/waiting/running or the preview prepares, refetch on a slow
    // cadence (4s, never a hot loop); terminal states stop the timer.
    refetchInterval: (query) => {
      const version = query.state.data?.currentVersion;
      if (!version) return false;
      if (version.status !== 'ready')
        return version.status === 'failed' || version.status === 'blocked'
          ? false
          : 4000;
      const ocrLive =
        version.ocrState === 'queued' ||
        version.ocrState === 'waiting_capacity' ||
        version.ocrState === 'running';
      return ocrLive || version.previewState === 'preparing' ? 4000 : false;
    },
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

  const editorClient = useMemo(
    () => bindEditorApi(client, projectId, documentId),
    [client, projectId, documentId],
  );

  const [processingRetryError, setProcessingRetryError] = useState(false);

  const versions = useQuery({
    queryKey: ['documents', projectId, documentId, 'versions'],
    queryFn: () => client.versions(projectId, documentId),
    enabled: detail.isSuccess && versionNumber !== undefined,
    retry: false,
  });
  const document = detail.data;
  const current = document?.currentVersion ?? null;
  const inspected =
    versionNumber === undefined
      ? current
      : (versions.data?.items.find(
          (version) => version.versionNumber === versionNumber,
        ) ?? null);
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
    const status =
      typeof detail.error === 'object' &&
      detail.error !== null &&
      'status' in detail.error &&
      typeof detail.error.status === 'number'
        ? detail.error.status
        : undefined;
    if (status === 403 || status === 404)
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
    // A network or server failure is never evidence of absence: it stays a
    // retryable load failure, per the honesty rule in PRODUCT.md.
    return (
      <div className="flex flex-1 items-center justify-center px-6 py-16">
        <ListFailure
          thing="the document"
          onRetry={() => void detail.refetch()}
          className="w-full max-w-xl"
        />
      </div>
    );
  }
  if (!document) return <LoadingState message="Preparing the document…" />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {versionNumber !== undefined && versions.isError ? (
        <div className="flex flex-1 items-center justify-center px-6 py-16">
          <ListFailure
            thing="the versions"
            onRetry={() => void versions.refetch()}
            className="w-full max-w-xl"
          />
        </div>
      ) : null}
      {versionNumber !== undefined && versions.data && inspected === null ? (
        <p className="text-muted-foreground border-border bg-background m-4 rounded-[12px] border px-6 py-10 text-center text-sm">
          Version {versionNumber} is not available.
        </p>
      ) : null}
      {inspected !== null &&
        inspected.status === 'ready' &&
        (() => {
          const isPdf = inspected.mediaType === 'application/pdf';
          const isWord =
            inspected.mediaType ===
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
            inspected.mediaType === 'application/msword';
          const isImage =
            inspected.mediaType === 'image/png' ||
            inspected.mediaType === 'image/jpeg' ||
            inspected.mediaType === 'image/tiff';
          if (
            inspected.mediaType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          ) {
            return (
              <DocxEditorShell
                key={inspected.id}
                client={editorClient}
                author={authorName ?? userId ?? 'Lexon user'}
                userId={userId ?? ''}
                initialVersionNumber={inspected.versionNumber}
                {...(focusEditId ? { focusEditId } : {})}
                onVersions={() =>
                  router.push(
                    `/matters/${projectId}/documents/${documentId}/versions`,
                  )
                }
                onVersionSaved={() => void detail.refetch()}
                onReloadLatest={() => void detail.refetch()}
              />
            );
          }
          if (inspected.mediaType === 'application/msword') {
            const downloadUrl = client.downloadUrl(
              projectId,
              documentId,
              inspected.versionNumber,
            );
            if (inspected.previewState === 'preparing')
              return (
                <PreviewPreparing
                  projectId={projectId}
                  displayName={document.displayName}
                  downloadUrl={downloadUrl}
                />
              );
            if (inspected.previewState === 'unavailable')
              return (
                <PreviewUnavailable
                  projectId={projectId}
                  displayName={document.displayName}
                  downloadUrl={downloadUrl}
                  {...(canMutate
                    ? {
                        onRetry: () => {
                          void client
                            .retryPreview(projectId, documentId, inspected.id)
                            .then(() => detail.refetch())
                            .catch(() =>
                              toast.error(
                                'The preview could not be restarted. Please try again.',
                              ),
                            );
                        },
                      }
                    : {})}
                />
              );
          }
          // Source selection: the OCR artifact is the best reading copy
          // whenever one exists (lossless plus text layer); otherwise Word
          // and image content views through the server-resolved rendition;
          // plain PDFs open the original. Downloads never use this lane —
          // they are always the original.
          const source = inspected.ocrArtifactAvailable
            ? ('ocr' as const)
            : isPdf
              ? undefined
              : ('rendition' as const);
          if (!isPdf && !isWord && !isImage)
            return (
              <div className="border-border bg-background m-4 flex flex-col items-center gap-3 rounded-[12px] border px-6 py-10 text-center">
                <p className="text-muted-foreground text-sm">
                  A preview is not available for this file type. Download the
                  original file to inspect it.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <a
                      href={client.downloadUrl(
                        projectId,
                        documentId,
                        inspected.versionNumber,
                      )}
                    />
                  }
                >
                  Download
                </Button>
              </div>
            );
          // The r20 notices. running carries page progress; failed and
          // over-limit pages compose the not-read copy; low-confidence pages
          // name themselves. The legacy low-text notice only renders for
          // versions OCR has never reached (not_needed).
          const notices = [];
          if (
            inspected.ocrState === 'running' &&
            inspected.ocrPagesTotal !== null
          )
            notices.push({
              kind: 'running' as const,
              done: inspected.ocrPagesDone ?? 0,
              total: inspected.ocrPagesTotal,
            });
          const overLimit = inspected.ocrPageLimitTotal ?? 0;
          const failedPages =
            inspected.ocrState === 'failed'
              ? Math.max(
                  0,
                  (inspected.ocrPagesTotal ?? 0) -
                    (inspected.ocrPagesDone ?? 0),
                )
              : 0;
          if (
            (inspected.ocrState === 'failed' ||
              inspected.ocrState === 'done_partial') &&
            failedPages + overLimit > 0
          )
            notices.push({
              kind: 'not-read' as const,
              failedPages,
              overLimitPages: overLimit,
            });
          if (
            (inspected.ocrState === 'done' ||
              inspected.ocrState === 'done_partial') &&
            inspected.ocrLowConfidencePages.length > 0
          )
            notices.push({
              kind: 'lowconf' as const,
              pages: inspected.ocrLowConfidencePages,
            });
          return (
            <PdfViewerLoader
              src={client.contentUrl(
                projectId,
                documentId,
                inspected.versionNumber,
                source,
              )}
              lowTextPages={
                inspected.ocrState === 'not_needed'
                  ? inspected.lowTextPages
                  : []
              }
              ocrNotice={notices}
              renditionNotice={source === 'rendition'}
              singleImage={isImage && (inspected.pageCount ?? 1) === 1}
              {...(canMutate && inspected.ocrState === 'failed'
                ? {
                    onRetryOcr: () => {
                      void client
                        .retryOcr(projectId, documentId, inspected.id)
                        .then(() => detail.refetch())
                        .catch(() =>
                          toast.error(
                            'OCR could not be restarted. Please try again.',
                          ),
                        );
                    },
                  }
                : {})}
              loadDocument={loadDocument}
              {...(initialPage !== undefined ? { initialPage } : {})}
              {...(citationAnchor !== undefined ? { citationAnchor } : {})}
            />
          );
        })()}
      {inspected !== null && inspected.status !== 'ready' && (
        <div className="text-muted-foreground border-border bg-background m-4 rounded-[12px] border px-6 py-10 text-center text-sm">
          {inspected.status === 'blocked' ? (
            'This file was blocked by the malware scan and cannot be viewed.'
          ) : inspected.status === 'failed' ? (
            <div className="flex flex-col items-center gap-3">
              <p>
                This version could not be processed
                {inspected.reasonCode
                  ? ` — ${inspected.reasonCode.replaceAll('_', ' ')}`
                  : ''}
                . The original file is unchanged.
              </p>
              {canMutate ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setProcessingRetryError(false);
                    void client
                      .retry(projectId, documentId, {})
                      .then(() => detail.refetch())
                      .catch(() => setProcessingRetryError(true));
                  }}
                >
                  Retry
                </Button>
              ) : null}
              {processingRetryError ? (
                <p role="alert" className="text-destructive text-xs">
                  Processing could not be restarted. Please try again.
                </p>
              ) : null}
            </div>
          ) : (
            'This version is still processing — the preview appears when it is ready.'
          )}
        </div>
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
  ocrNotice?: import('./pdf-viewer').PdfOcrNotice[];
  onRetryOcr?: () => void;
  renditionNotice?: boolean;
  singleImage?: boolean;
  initialPage?: number;
  /** Inspects an immutable older version instead of the current one. */
  versionNumber?: number;
  citationAnchor?: {
    readonly page: number;
    readonly bbox: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    } | null;
  };
}> = ({
  src,
  lowTextPages,
  loadDocument,
  ocrNotice,
  onRetryOcr,
  renditionNotice = false,
  singleImage = false,
  initialPage,
  citationAnchor,
}) => {
  const [handle, setHandle] = useState<PdfDocumentHandle | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let loaded: PdfDocumentHandle | null = null;
    setFailed(false);
    setHandle(null);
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
  }, [src, loadDocument, attempt]);
  if (failed)
    return (
      <div className="text-muted-foreground border-border bg-background m-4 flex flex-col items-center gap-3 rounded-[12px] border px-6 py-10 text-center text-sm">
        <p>The preview could not be loaded. You can try again.</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setAttempt((count) => count + 1)}
        >
          Try again
        </Button>
      </div>
    );
  if (!handle) return <LoadingState message="Preparing the preview…" />;
  return (
    <PdfViewer
      document={handle}
      lowTextPages={lowTextPages}
      {...(ocrNotice !== undefined ? { ocrNotice } : {})}
      {...(onRetryOcr !== undefined ? { onRetryOcr } : {})}
      renditionNotice={renditionNotice}
      singleImage={singleImage}
      {...(initialPage !== undefined ? { initialPage } : {})}
      {...(citationAnchor !== undefined ? { citationAnchor } : {})}
    />
  );
};
