// F7 task 12 / prototype r19 — the document detail page: the r19 breadcrumb
// (matter chip › document title) registers into the shell topbar with the
// Download action and the role-gated overflow menu; PDFs render in the
// pdfjs viewer, DOCX shows the preview-unavailable panel, the versions
// table tags the current version, and deleted or inaccessible documents
// land on the not-found panel.
'use client';

import { useContext, useEffect, useState, type FC, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import {
  DownloadIcon,
  FileQuestionIcon,
  PenLineIcon,
  RotateCcwIcon,
  TrashIcon,
} from 'lucide-react';
import type { DocumentDetail } from '@lexon/contracts';
import type { DocumentsApi } from '@/lib/documents-api';
import { LoadingState } from '@/components/states/page-states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, RowMenu, type RowMenuItem } from '@/components/data-views';
import { ShellHeaderContext } from '@/components/shell/shell-header-context';
import { DocxPending } from './docx-pending';
import {
  loadPdfDocument,
  PdfViewer,
  type PdfDocumentHandle,
} from './pdf-viewer';
import { VersionList } from './version-list';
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
  const versions = useQuery({
    queryKey: ['documents', projectId, documentId, 'versions'],
    queryFn: () => client.versions(projectId, documentId),
    enabled: detail.isSuccess,
    retry: false,
  });

  const setHeader = useContext(ShellHeaderContext);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renamePending, setRenamePending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletePending, setDeletePending] = useState(false);

  const document = detail.data;
  const current = document?.currentVersion ?? null;
  const access = matter?.access ?? 'viewer';
  const canMutate = access !== 'viewer';

  // The r19 topbar: matter chip › document title on the left, Download +
  // overflow menu on the right. Registered into the shell header and
  // cleared on unmount or when the document identity changes.
  useEffect(() => {
    if (!document || !matter) return;
    const doc: DocumentDetail = document;
    const ready = current !== null && current.status === 'ready';
    const download = () => {
      if (!current) return;
      window.open(
        client.downloadUrl(projectId, documentId, current.versionNumber),
        '_blank',
        'noopener',
      );
    };
    const items: RowMenuItem[] = [];
    if (ready)
      items.push({ label: 'Download', icon: DownloadIcon, onSelect: download });
    if (
      current !== null &&
      current.status === 'failed' &&
      canMutate
    )
      items.push({
        label: 'Retry',
        icon: RotateCcwIcon,
        onSelect: () => {
          void client.retry(projectId, documentId, {}).then(() =>
            detail.refetch(),
          );
        },
      });
    if (canMutate)
      items.push({
        label: 'Rename',
        icon: PenLineIcon,
        onSelect: () => {
          setRenameValue(doc.displayName);
          setRenaming(true);
        },
      });
    const canDelete =
      access === 'owner' ||
      (access === 'editor' &&
        userId !== undefined &&
        doc.uploadedByUserId === userId);
    if (canDelete)
      items.push({
        label: 'Delete',
        icon: TrashIcon,
        destructive: true,
        separatorBefore: true,
        onSelect: () => setDeleting(true),
      });
    setHeader(
      <>
        <span
          aria-hidden="true"
          className="h-4 w-px shrink-0 bg-border"
        />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
          <Link
            href={`/matters/${projectId}`}
            className="border-border text-foreground hover:bg-accent inline-flex max-w-[130px] flex-none items-center gap-1.5 truncate rounded-full border px-2.5 py-[3px] text-[13px] no-underline md:max-w-[300px]"
          >
            <span className="truncate">{matter.name}</span>
          </Link>
          <span aria-hidden="true" className="text-muted-foreground flex-none">
            ›
          </span>
          <span className="text-foreground min-w-0 flex-1 truncate">
            {doc.displayName}
          </span>
          <span className="flex flex-none items-center gap-2">
            {ready && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Download document"
                onClick={download}
              >
                <DownloadIcon className="size-4" aria-hidden />
              </Button>
            )}
            {items.length > 0 && (
              <RowMenu
                items={items}
                label={`Actions for ${doc.displayName}`}
              />
            )}
          </span>
        </div>
      </>,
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
      <Dialog
        open={renaming}
        onOpenChange={(next) => {
          if (!next) setRenaming(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename document</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (renameValue.trim() === '') return;
              setRenamePending(true);
              void client
                .rename(projectId, documentId, {
                  displayName: renameValue.trim(),
                })
                .then(() => {
                  setRenaming(false);
                  void detail.refetch();
                })
                .finally(() => setRenamePending(false));
            }}
          >
            <Field>
              <FieldLabel htmlFor="document-rename-input">Name</FieldLabel>
              <Input
                id="document-rename-input"
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                disabled={renamePending}
              />
            </Field>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRenaming(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={renamePending}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(false);
        }}
        title="Delete this document?"
        description={`“${document.displayName}” and all its versions will be permanently deleted. This cannot be undone.`}
        confirmLabel="Delete document"
        icon={TrashIcon}
        destructive
        pending={deletePending}
        onConfirm={() => {
          setDeletePending(true);
          void client
            .delete(projectId, documentId)
            .then(() => {
              window.location.href = `/matters/${projectId}`;
            })
            .finally(() => setDeletePending(false));
        }}
      />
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
