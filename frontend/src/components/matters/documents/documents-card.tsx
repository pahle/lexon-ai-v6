// F7 task 11 / prototype r19 — the documents card on the matter page: a
// full-width data table below the chats/instructions split. Columns:
// Name, Type, Size, Uploaded, Version, Status, row menu. Processing rows
// spin with the pipeline stage; failed rows name the reason and expose
// Retry; blocked rows show the shield and offer no open/download/retry
// path. The viewer variant drops the upload action and all row menus.
'use client';

import { useState, type FC, type FormEvent } from 'react';
import {
  DownloadIcon,
  ExternalLinkIcon,
  PenLineIcon,
  RotateCcwIcon,
  TrashIcon,
  UploadIcon,
} from 'lucide-react';
import type { DocumentSummary } from '@lexon/contracts';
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
import {
  ConfirmDialog,
  DataTable,
  DataTableCard,
  RowMenu,
  type DataColumn,
  type RowMenuItem,
} from '@/components/data-views';
import type { DocumentsApi } from '@/lib/documents-api';
import { DocumentStatus } from './document-status';
import { useDocumentPolling } from './use-document-polling';
import { UploadDialog } from './upload-dialog';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

function formatUploaded(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function mediaLabel(mediaType: string): string {
  return mediaType === 'application/pdf' ? 'PDF' : 'DOCX';
}

export type DocumentAccess = 'owner' | 'editor' | 'viewer';

export const DocumentsCard: FC<{
  client: DocumentsApi;
  projectId: string;
  access: DocumentAccess;
  userId?: string;
}> = ({ client, projectId, access, userId }) => {
  const { page, loading, invalidate } = useDocumentPolling(client, projectId);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleting, setDeleting] = useState<DocumentSummary | null>(null);
  const [renaming, setRenaming] = useState<DocumentSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamePending, setRenamePending] = useState(false);
  const [deletePending, setDeletePending] = useState(false);

  const canMutate = access !== 'viewer';

  const rows = page?.items ?? [];

  const menuItems = (row: DocumentSummary): RowMenuItem[] => {
    const items: RowMenuItem[] = [];
    const status = row.currentVersion?.status;
    if (status === 'ready' && row.currentVersion) {
      items.push({
        label: 'Open',
        icon: ExternalLinkIcon,
        onSelect: () =>
          window.open(
            client.contentUrl(
              projectId,
              row.id,
              row.currentVersion!.versionNumber,
            ),
            '_blank',
            'noopener',
          ),
      });
      items.push({
        label: 'Download',
        icon: DownloadIcon,
        onSelect: () =>
          window.open(
            client.downloadUrl(
              projectId,
              row.id,
              row.currentVersion!.versionNumber,
            ),
            '_blank',
            'noopener',
          ),
      });
    }
    if (status === 'failed' && canMutate)
      items.push({
        label: 'Retry',
        icon: RotateCcwIcon,
        onSelect: () => {
          void client.retry(projectId, row.id, {}).then(invalidate);
        },
      });
    items.push({
      label: 'Rename',
      icon: PenLineIcon,
      onSelect: () => {
        setRenameValue(row.displayName);
        setRenaming(row);
      },
    });
    // Delete authority mirrors the server's M1 rule: owners delete any
    // document, editors only their own uploads — the wire carries the
    // uploader identity so the menu never offers a doomed action. The
    // server-side 403 stays authoritative.
    const canDelete =
      access === 'owner' ||
      (access === 'editor' &&
        userId !== undefined &&
        row.uploadedByUserId === userId);
    if (canDelete)
      items.push({
        label: 'Delete',
        icon: TrashIcon,
        destructive: true,
        separatorBefore: true,
        onSelect: () => setDeleting(row),
      });
    return items;
  };

  const columns: Array<DataColumn<DocumentSummary>> = [
    {
      key: 'name',
      header: 'Name',
      cell: (row) => row.displayName,
      wrap: true,
    },
    {
      key: 'type',
      header: 'Type',
      cell: (row) =>
        row.currentVersion ? mediaLabel(row.currentVersion.mediaType) : '—',
      muted: true,
    },
    {
      key: 'size',
      header: 'Size',
      numeric: true,
      cell: (row) =>
        row.currentVersion ? formatSize(row.currentVersion.sizeBytes) : '—',
      muted: true,
    },
    {
      key: 'uploadedBy',
      header: 'Uploaded by',
      cell: (row) => row.uploadedByName ?? 'Former member',
      muted: true,
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      cell: (row) =>
        row.currentVersion ? formatUploaded(row.currentVersion.createdAt) : '—',
      muted: true,
    },
    {
      key: 'version',
      header: 'Version',
      numeric: true,
      cell: (row) =>
        row.currentVersion ? `v${row.currentVersion.versionNumber}` : '—',
      muted: true,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (row) =>
        row.currentVersion ? (
          <DocumentStatus
            status={row.currentVersion.status}
            stage={row.currentVersion.stage}
            reasonCode={row.currentVersion.reasonCode}
          />
        ) : (
          <span className="text-muted-foreground">No version yet</span>
        ),
    },
    ...(canMutate
      ? [
          {
            key: 'menu',
            header: 'Actions',
            hideHeader: true,
            cell: (row: DocumentSummary) => (
              <RowMenu
                items={menuItems(row)}
                label={`Actions for ${row.displayName}`}
              />
            ),
          } satisfies DataColumn<DocumentSummary>,
        ]
      : []),
  ];

  const empty = !loading && rows.length === 0;

  return (
    <DataTableCard
      title="Documents"
      {...(rows.length > 0 ? { count: rows.length } : {})}
      actions={
        canMutate ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setUploadOpen(true)}
          >
            <UploadIcon className="size-3.5" aria-hidden />
            Upload
          </Button>
        ) : undefined
      }
    >
      {empty ? (
        <div className="text-muted-foreground px-5 py-10 text-center text-sm">
          <p className="font-medium">No documents yet</p>
          <p className="mx-auto mt-1 max-w-md">
            Upload PDF or DOCX files to ask questions grounded in them. Every
            file passes a malware scan before it becomes searchable, so the
            first upload can take a moment to appear as ready.
          </p>
        </div>
      ) : (
        <DataTable columns={columns} rows={rows} getRowId={(row) => row.id} />
      )}
      <Dialog
        open={renaming !== null}
        onOpenChange={(next) => {
          if (!next) setRenaming(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename document</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              if (!renaming || renameValue.trim() === '') return;
              setRenamePending(true);
              void client
                .rename(projectId, renaming.id, {
                  displayName: renameValue.trim(),
                })
                .then(() => {
                  setRenaming(null);
                  invalidate();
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
                onClick={() => setRenaming(null)}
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
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete this document?"
        description={
          deleting
            ? `“${deleting.displayName}” will be permanently deleted for everyone in this matter. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete document"
        icon={TrashIcon}
        destructive
        pending={deletePending}
        onConfirm={() => {
          if (!deleting) return;
          setDeletePending(true);
          void client
            .delete(projectId, deleting.id)
            .then(() => {
              setDeleting(null);
              invalidate();
            })
            .finally(() => setDeletePending(false));
        }}
      />
      <UploadDialog
        client={client}
        projectId={projectId}
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        documents={rows.map((row) => ({
          id: row.id,
          displayName: row.displayName,
        }))}
        onComplete={() => {
          invalidate();
          setUploadOpen(false);
        }}
      />
    </DataTableCard>
  );
};
