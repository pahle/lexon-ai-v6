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
  FileIcon,
  MoveIcon,
  FileTextIcon,
  ExternalLinkIcon,
  PenLineIcon,
  RotateCcwIcon,
  TrashIcon,
  UploadIcon,
} from 'lucide-react';
import type { DocumentSummary } from '@lexon/contracts';
import {
  MoveToDialog,
  type MoveExecutionResult,
  type MoveItem,
} from '@/components/folders/move-to-dialog';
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
  FloatingActionBar,
  DataTableCard,
  RowMenu,
  type DataColumn,
  type RowMenuItem,
} from '@/components/data-views';
import type { DocumentsApi } from '@/lib/documents-api';
import { DocumentStatus, enrichmentStatus } from './document-status';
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
  const now = new Date();
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDelta = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (dayDelta === 0)
    return date.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  if (dayDelta === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// F7.1 task 13 — the type labels widen with conversion: the r20 drawings
// name PDF, DOCX, DOC, PNG, JPEG, and TIFF in the type column.
function mediaLabel(mediaType: string): string {
  switch (mediaType) {
    case 'application/pdf':
      return 'PDF';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'DOCX';
    case 'application/msword':
      return 'DOC';
    case 'image/png':
      return 'PNG';
    case 'image/jpeg':
      return 'JPEG';
    case 'image/tiff':
      return 'TIFF';
    default:
      return 'PDF';
  }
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
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [moveOpen, setMoveOpen] = useState(false);

  const canMutate = access !== 'viewer';

  const rows = page?.items ?? [];
  const moveItems = (ids: readonly string[]): MoveItem[] =>
    rows
      .filter((row) => ids.includes(row.id))
      .map((row) => ({ type: 'document', id: row.id, name: row.displayName }));
  const executeMove = async (
    targetFolderId: string | null,
    moving: MoveItem[],
  ): Promise<MoveExecutionResult> => {
    const ids = moving.map((item) => item.id);
    const result = await client.moveDocuments(projectId, {
      ids,
      targetFolderId,
    });
    invalidate();
    if (result.refused.length === 0) setSelectedIds(new Set());
    else setSelectedIds(new Set(result.refused.map((entry) => entry.id)));
    return {
      succeeded: result.succeeded.map((id) => ({ type: 'document', id })),
      refused: result.refused.map((entry) => ({
        type: 'document',
        id: entry.id,
        reason: entry.reason,
      })),
    };
  };

  const menuItems = (row: DocumentSummary): RowMenuItem[] => {
    const items: RowMenuItem[] = [];
    const status = row.currentVersion?.status;
    if (status === 'ready' && row.currentVersion) {
      items.push({
        label: 'Open',
        icon: ExternalLinkIcon,
        onSelect: () => {
          window.location.href = `/matters/${projectId}/documents/${row.id}`;
        },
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
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full">
            {row.currentVersion?.mediaType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ? (
              <FileTextIcon className="size-3.5" aria-hidden />
            ) : (
              <FileIcon className="size-3.5" aria-hidden />
            )}
          </span>
          <span className="truncate font-medium">{row.displayName}</span>
        </span>
      ),
      wrap: true,
    },
    {
      key: 'type',
      header: 'Type',
      width: '84px',
      cell: (row) =>
        row.currentVersion ? mediaLabel(row.currentVersion.mediaType) : '—',
      muted: true,
    },
    {
      key: 'size',
      header: 'Size',
      width: '86px',
      cell: (row) =>
        row.currentVersion ? formatSize(row.currentVersion.sizeBytes) : '—',
      muted: true,
    },
    {
      key: 'uploadedBy',
      header: 'Uploaded by',
      width: '128px',
      cell: (row) => row.uploadedByName ?? 'Former member',
      muted: true,
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      width: '104px',
      sortable: true,
      cell: (row) =>
        row.currentVersion ? formatUploaded(row.currentVersion.createdAt) : '—',
      muted: true,
    },
    {
      key: 'version',
      header: 'Version',
      width: '76px',
      cell: (row) =>
        row.currentVersion ? (
          <span className="bg-muted inline-flex h-5 items-center rounded px-1.5 text-xs font-medium">
            v{row.currentVersion.versionNumber}
          </span>
        ) : (
          '—'
        ),
      muted: true,
    },
    {
      key: 'status',
      header: 'Status',
      width: '180px',
      cell: (row) =>
        row.currentVersion ? (
          (() => {
            const enrichment = enrichmentStatus({
              version: row.currentVersion,
              canMutate,
              onRetryOcr: () => {
                void client
                  .retryOcr(projectId, row.id, row.currentVersion!.id)
                  .then(invalidate);
              },
              onRetryPreview: () => {
                void client
                  .retryPreview(projectId, row.id, row.currentVersion!.id)
                  .then(invalidate);
              },
            });
            if (enrichment !== null) return enrichment;
            return (
              <DocumentStatus
                status={row.currentVersion.status}
                stage={row.currentVersion.stage}
                reasonCode={row.currentVersion.reasonCode}
                {...(row.currentVersion.status === 'ready' &&
                row.currentVersion.lowTextPages.length > 0
                  ? {
                      note: `No text on ${row.currentVersion.lowTextPages.length} ${
                        row.currentVersion.lowTextPages.length === 1
                          ? 'page'
                          : 'pages'
                      }`,
                    }
                  : {})}
                {...(row.currentVersion.status === 'failed' && canMutate
                  ? {
                      onRetry: () => {
                        void client
                          .retry(projectId, row.id, {})
                          .then(invalidate);
                      },
                    }
                  : {})}
              />
            );
          })()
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
            Upload documents
          </Button>
        ) : undefined
      }
      footer={
        rows.length > 0 ? (
          <div className="border-border text-muted-foreground border-t py-2.5 pl-5 pr-4 text-[13px]">
            {rows.length} {rows.length === 1 ? 'document' : 'documents'}
          </div>
        ) : undefined
      }
    >
      {empty ? (
        <div className="flex flex-col items-center gap-1.5 px-5 pt-10 pb-11 text-center">
          <span className="bg-muted text-muted-foreground flex size-10 items-center justify-center rounded-[10px]">
            <FileIcon className="size-4" aria-hidden />
          </span>
          <p className="text-[15px] font-semibold">No documents yet</p>
          <p className="text-muted-foreground max-w-[360px] text-[13px] leading-normal">
            Upload PDF, DOCX, DOC, PNG, JPEG, or TIFF files — contracts,
            evidence, reference — to keep them with this matter. Lexon scans
            every file for malware before anyone can open it.
          </p>
          {canMutate && (
            <Button
              type="button"
              className="mt-2"
              onClick={() => setUploadOpen(true)}
            >
              <UploadIcon className="size-4" aria-hidden />
              Upload documents
            </Button>
          )}
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          {...(canMutate
            ? {
                selection: { selectedIds, onSelectedIdsChange: setSelectedIds },
                rowLabel: (row: DocumentSummary) => `Select ${row.displayName}`,
              }
            : {})}
          sort={{ key: 'uploaded', direction: 'descending' }}
          mobileRow={(row) => ({
            lead: (
              <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full">
                <FileIcon className="size-3.5" aria-hidden />
              </span>
            ),
            title: <span className="font-medium">{row.displayName}</span>,
            sub: row.currentVersion
              ? `${mediaLabel(row.currentVersion.mediaType)} · ${formatSize(row.currentVersion.sizeBytes)}`
              : undefined,
            meta: row.currentVersion
              ? `${row.uploadedByName ?? 'Former member'} · ${formatUploaded(row.currentVersion.createdAt)} · v${row.currentVersion.versionNumber}`
              : undefined,
            badge: row.currentVersion
              ? (enrichmentStatus({
                  version: row.currentVersion,
                  canMutate,
                  onRetryOcr: () => {
                    void client
                      .retryOcr(projectId, row.id, row.currentVersion!.id)
                      .then(invalidate);
                  },
                  onRetryPreview: () => {
                    void client
                      .retryPreview(projectId, row.id, row.currentVersion!.id)
                      .then(invalidate);
                  },
                }) ?? (
                  <DocumentStatus
                    status={row.currentVersion.status}
                    stage={row.currentVersion.stage}
                    reasonCode={row.currentVersion.reasonCode}
                    {...(row.currentVersion.status === 'ready' &&
                    row.currentVersion.lowTextPages.length > 0
                      ? {
                          note: `No text on ${row.currentVersion.lowTextPages.length} ${
                            row.currentVersion.lowTextPages.length === 1
                              ? 'page'
                              : 'pages'
                          }`,
                        }
                      : {})}
                  />
                ))
              : undefined,
            trailing: canMutate ? (
              <RowMenu
                items={menuItems(row)}
                label={`Actions for ${row.displayName}`}
              />
            ) : undefined,
          })}
        />
      )}
      <FloatingActionBar
        selectedIds={[...selectedIds]}
        onClear={() => setSelectedIds(new Set())}
        actions={
          canMutate
            ? [
                {
                  label: 'Move to…',
                  icon: MoveIcon,
                  onSelect: () => setMoveOpen(true),
                },
              ]
            : []
        }
      />
      <MoveToDialog
        open={moveOpen}
        onOpenChange={setMoveOpen}
        items={moveItems([...selectedIds])}
        containerLabel="Matter documents"
        currentFolderId={undefined}
        loadLevel={(folderId, signal) =>
          client.folderTree(
            projectId,
            { ...(folderId ? { folderId } : {}), limit: 100 },
            signal,
          )
        }
        createFolder={(input) => client.createFolder(projectId, input)}
        onMove={executeMove}
      />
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
            ? `“${deleting.displayName}” and all its versions will be permanently deleted. This cannot be undone.`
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
          ...(row.currentVersion
            ? {
                versionNumber: row.currentVersion.versionNumber,
                status: row.currentVersion.status,
              }
            : {}),
        }))}
        onComplete={() => {
          invalidate();
          setUploadOpen(false);
        }}
      />
    </DataTableCard>
  );
};
