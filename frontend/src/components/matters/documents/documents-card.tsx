// F7 task 11 / prototype r19 — the documents card on the matter page: a
// full-width data table below the chats/instructions split. Columns:
// Name, Type, Size, Uploaded, Version, Status, row menu. Processing rows
// spin with the pipeline stage; failed rows name the reason and expose
// Retry; blocked rows show the shield and offer no open/download/retry
// path. The viewer variant drops the upload action and all row menus.
'use client';

import { useEffect, useRef, useState, type FC, type FormEvent } from 'react';
import {
  DownloadIcon,
  FileIcon,
  FolderIcon,
  MoveIcon,
  FileTextIcon,
  ExternalLinkIcon,
  PenLineIcon,
  RotateCcwIcon,
  ScaleIcon,
  TrashIcon,
  UploadIcon,
} from 'lucide-react';
import type {
  DocumentSummary,
  Folder,
  LegalHoldRecordContract,
} from '@lexon/contracts';
import {
  DocumentsDeleteDialog,
  FolderDeleteDialog,
} from '@/components/folders/delete-dialogs';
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
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  DataTable,
  DataStates,
  DataToolbar,
  FloatingActionBar,
  DataTableCard,
  RowMenu,
  type DataColumn,
  type RowMenuItem,
} from '@/components/data-views';
import type { DocumentsApi } from '@/lib/documents-api';
import { lifecycleApi } from '@/lib/lifecycle-api';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { DocumentStatus, enrichmentStatus } from './document-status';
import {
  useDocumentPolling,
  useFolderTreePolling,
} from './use-document-polling';
import { UploadDialog } from './upload-dialog';
import { resolveListState } from '@/components/states';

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

type CardRow =
  | { type: 'folder'; id: string; folder: Folder }
  | { type: 'document'; id: string; document: DocumentSummary };

export const DocumentsCard: FC<{
  client: DocumentsApi;
  projectId: string;
  orgId?: string | undefined;
  access: DocumentAccess;
  userId?: string;
  initialFolderId?: string | undefined;
  onFolderChange?: ((folderId: string | undefined) => void) | undefined;
}> = ({
  client,
  projectId,
  orgId,
  access,
  userId,
  initialFolderId,
  onFolderChange,
}) => {
  const treeCapable = typeof client.folderTree === 'function';
  const [currentFolderId, setCurrentFolderIdState] = useState<
    string | undefined
  >(initialFolderId);
  useEffect(() => {
    setCurrentFolderIdState(initialFolderId);
  }, [initialFolderId]);
  const setCurrentFolderId = (folderId: string | undefined) => {
    setCurrentFolderIdState(folderId);
    onFolderChange?.(folderId);
  };
  const [documentQuery, setDocumentQuery] = useState('');
  const searchQuery = documentQuery.trim();
  const searching = searchQuery.length > 0;
  const legacy = useDocumentPolling(
    client,
    projectId,
    !treeCapable || searching,
    searching ? searchQuery : undefined,
  );
  const tree = useFolderTreePolling(
    client,
    projectId,
    currentFolderId,
    treeCapable && !searching,
  );
  const page = legacy.page;
  const useTreeLevel = treeCapable && !searching;
  const loading = useTreeLevel ? tree.loading : legacy.loading;
  const listError = useTreeLevel ? tree.error : legacy.error;
  const invalidate = useTreeLevel ? tree.invalidate : legacy.invalidate;
  const retryList = useTreeLevel ? tree.retry : legacy.retry;
  const resetDocumentQuery = () => setDocumentQuery('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [deleting, setDeleting] = useState<DocumentSummary | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<Folder | null>(null);
  const [renaming, setRenaming] = useState<DocumentSummary | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState('');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [moveOpen, setMoveOpen] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [legalHolds, setLegalHolds] = useState<LegalHoldRecordContract[]>([]);
  const [legalHoldsVersion, setLegalHoldsVersion] = useState(0);
  const [holdTarget, setHoldTarget] = useState<DocumentSummary | null>(null);
  const [holdBasisNote, setHoldBasisNote] = useState('');
  const [holdPending, setHoldPending] = useState(false);
  const [holdError, setHoldError] = useState('');

  const router = useRouter();
  const canMutate = access !== 'viewer';
  const canManageDocumentHolds = access === 'owner' && orgId !== undefined;
  useEffect(() => {
    if (!canManageDocumentHolds) {
      setLegalHolds([]);
      return;
    }
    let active = true;
    void lifecycleApi
      .legalHolds(orgId, { projectId })
      .then((result) => {
        if (active) setLegalHolds(result.items);
      })
      .catch(() => {
        if (active) setLegalHolds([]);
      });
    return () => {
      active = false;
    };
  }, [canManageDocumentHolds, legalHoldsVersion, orgId, projectId]);
  const projectHold = legalHolds.find(
    (hold) => hold.resourceType === 'project' && hold.resourceId === projectId,
  );
  const documentHolds = new Map(
    legalHolds
      .filter((hold) => hold.resourceType === 'document')
      .map((hold) => [hold.resourceId, hold]),
  );

  const documentRows = (
    useTreeLevel ? (tree.level?.documents.items ?? []) : (page?.items ?? [])
  ) as DocumentSummary[];
  const folderRows = useTreeLevel ? (tree.level?.folders ?? []) : [];
  const rows: CardRow[] = [
    ...folderRows.map((folder) => ({
      type: 'folder' as const,
      id: `folder-${folder.id}`,
      folder,
    })),
    ...documentRows.map((document) => ({
      type: 'document' as const,
      id: `document-${document.id}`,
      document,
    })),
  ];
  const moveItems = (ids: readonly string[]): MoveItem[] =>
    rows.flatMap<MoveItem>((row) => {
      if (!ids.includes(row.id)) return [];
      if (row.type === 'folder')
        return [
          {
            type: 'folder' as const,
            id: row.folder.id,
            name: row.folder.name,
          },
        ];
      return [
        {
          type: 'document' as const,
          id: row.document.id,
          name: row.document.displayName,
        },
      ];
    });
  const dragItemRef = useRef<MoveItem | null>(null);
  const executeMove = async (
    targetFolderId: string | null,
    moving: MoveItem[],
  ): Promise<MoveExecutionResult> => {
    const aggregate: MoveExecutionResult = { succeeded: [], refused: [] };
    for (const type of ['document', 'folder'] as const) {
      const ids = moving
        .filter((item) => item.type === type)
        .map((item) => item.id);
      if (!ids.length) continue;
      const result =
        type === 'document'
          ? await client.moveDocuments(projectId, { ids, targetFolderId })
          : await client.moveFolders(projectId, { ids, targetFolderId });
      aggregate.succeeded.push(...result.succeeded.map((id) => ({ type, id })));
      aggregate.refused.push(
        ...result.refused.map((entry) => ({
          type,
          id: entry.id,
          reason: entry.reason,
        })),
      );
    }
    invalidate();
    if (aggregate.refused.length === 0) setSelectedIds(new Set());
    else
      setSelectedIds(
        new Set(aggregate.refused.map((entry) => `${entry.type}-${entry.id}`)),
      );
    return aggregate;
  };

  const announceMoveOutcome = async (
    move: Promise<MoveExecutionResult>,
    moving: MoveItem[],
  ) => {
    try {
      const result = await move;
      if (result.refused.length > 0)
        toast.error(
          `${result.refused.length} ${result.refused.length === 1 ? 'item' : 'items'} could not be moved. ${moving.length === 1 ? 'Review the item and try again.' : 'Review the selected items and try again.'}`,
        );
    } catch {
      toast.error('The move could not be completed. Please try again.');
    }
  };

  const openDocument = (row: DocumentSummary) => {
    router.push(`/matters/${projectId}/documents/${row.id}`);
  };

  const retryProcessing = (row: DocumentSummary) => {
    void client
      .retry(projectId, row.id, {})
      .then(invalidate)
      .catch(() =>
        toast.error('Processing could not be retried. Please try again.'),
      );
  };

  const retryEnrichment = (row: DocumentSummary, kind: 'ocr' | 'preview') => {
    if (!row.currentVersion) return;
    const request =
      kind === 'ocr'
        ? client.retryOcr(projectId, row.id, row.currentVersion.id)
        : client.retryPreview(projectId, row.id, row.currentVersion.id);
    void request
      .then(invalidate)
      .catch(() =>
        toast.error(
          kind === 'ocr'
            ? 'OCR could not be restarted. Please try again.'
            : 'The preview could not be restarted. Please try again.',
        ),
      );
  };

  const menuItems = (row: DocumentSummary): RowMenuItem[] => {
    const items: RowMenuItem[] = [];
    const status = row.currentVersion?.status;
    if (status === 'ready' && row.currentVersion) {
      items.push({
        label: 'Open',
        icon: ExternalLinkIcon,
        onSelect: () => openDocument(row),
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
        onSelect: () => retryProcessing(row),
      });
    if (canMutate)
      items.push({
        label: 'Rename',
        icon: PenLineIcon,
        onSelect: () => {
          setRenameValue(row.displayName);
          setRenameError('');
          setRenaming(row);
        },
      });
    if (canManageDocumentHolds) {
      const directHold = documentHolds.get(row.id);
      if (directHold) {
        items.push({
          label: 'Lift legal hold',
          icon: ScaleIcon,
          onSelect: () => {
            void lifecycleApi
              .liftLegalHold(orgId, directHold.id)
              .then(() => setLegalHoldsVersion((version) => version + 1))
              .catch(() =>
                toast.error('Unable to lift legal hold. Please try again.'),
              );
          },
        });
      } else if (!projectHold) {
        items.push({
          label: 'Set legal hold',
          icon: ScaleIcon,
          onSelect: () => {
            setHoldBasisNote('');
            setHoldError('');
            setHoldTarget(row);
          },
        });
      }
    }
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

  const columns: Array<DataColumn<CardRow>> = [
    {
      key: 'name',
      header: 'Name',
      cell: (row) =>
        row.type === 'folder' ? (
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="bg-lexon-tint/70 text-lexon-red-text flex size-8 shrink-0 items-center justify-center rounded-full">
              <FolderIcon className="size-3.5" aria-hidden />
            </span>
            <span className="truncate font-medium">{row.folder.name}</span>
          </span>
        ) : (
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full">
              {row.document.currentVersion?.mediaType ===
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ? (
                <FileTextIcon className="size-3.5" aria-hidden />
              ) : (
                <FileIcon className="size-3.5" aria-hidden />
              )}
            </span>
            <span className="truncate font-medium">
              {row.document.displayName}
            </span>
            {documentHolds.has(row.document.id) || projectHold ? (
              <Badge>Legal hold</Badge>
            ) : null}
          </span>
        ),
      wrap: true,
    },
    {
      key: 'type',
      header: 'Type',
      width: '84px',
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion
          ? mediaLabel(row.document.currentVersion.mediaType)
          : '—',
      muted: true,
    },
    {
      key: 'size',
      header: 'Size',
      width: '86px',
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion
          ? formatSize(row.document.currentVersion.sizeBytes)
          : '—',
      muted: true,
    },
    {
      key: 'uploadedBy',
      header: 'Uploaded by',
      width: '128px',
      cell: (row) =>
        row.type === 'document'
          ? (row.document.uploadedByName ?? 'Former member')
          : '—',
      muted: true,
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      width: '104px',
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion
          ? formatUploaded(row.document.currentVersion.createdAt)
          : '—',
      muted: true,
    },
    {
      key: 'version',
      header: 'Version',
      width: '76px',
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion ? (
          <span className="bg-muted inline-flex h-5 items-center rounded px-1.5 text-xs font-medium">
            v{row.document.currentVersion.versionNumber}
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
      cell: (row) => {
        if (row.type === 'folder')
          return (
            <span className="text-muted-foreground">
              {row.folder.directDocumentCount} direct document
              {row.folder.directDocumentCount === 1 ? '' : 's'}
            </span>
          );
        const document = row.document;
        return document.currentVersion ? (
          (() => {
            const enrichment = enrichmentStatus({
              version: document.currentVersion,
              canMutate,
              onRetryOcr: () => retryEnrichment(document, 'ocr'),
              onRetryPreview: () => retryEnrichment(document, 'preview'),
            });
            if (enrichment !== null) return enrichment;
            return (
              <DocumentStatus
                status={document.currentVersion.status}
                stage={document.currentVersion.stage}
                reasonCode={document.currentVersion.reasonCode}
                {...(document.currentVersion.status === 'ready' &&
                document.currentVersion.lowTextPages.length > 0
                  ? {
                      note: `No text on ${document.currentVersion.lowTextPages.length} ${
                        document.currentVersion.lowTextPages.length === 1
                          ? 'page'
                          : 'pages'
                      }`,
                    }
                  : {})}
                {...(document.currentVersion.status === 'failed' && canMutate
                  ? {
                      onRetry: () => retryProcessing(document),
                    }
                  : {})}
              />
            );
          })()
        ) : (
          <span className="text-muted-foreground">No version yet</span>
        );
      },
    },
    {
      key: 'menu',
      header: 'Actions',
      hideHeader: true,
      width: '56px',
      cell: (row: CardRow) => {
        if (row.type === 'folder') {
          if (!canMutate) return null;
          return (
            <RowMenu
              items={[
                {
                  label: 'Delete folder',
                  icon: TrashIcon,
                  destructive: true,
                  onSelect: () => setDeletingFolder(row.folder),
                },
              ]}
              label={`Actions for ${row.folder.name}`}
            />
          );
        }
        const items = menuItems(row.document);
        return items.length > 0 ? (
          <RowMenu
            items={items}
            label={`Actions for ${row.document.displayName}`}
          />
        ) : null;
      },
    } satisfies DataColumn<CardRow>,
  ];

  const listState = resolveListState({
    isPending: loading,
    isError: listError !== null,
    itemCount: rows.length,
    filtered: searching,
  });
  const deletingDirectHold = deleting
    ? documentHolds.get(deleting.id)
    : undefined;
  const deletingHold = deletingDirectHold ?? projectHold;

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
      toolbar={
        <DataToolbar
          query={documentQuery}
          onQuery={setDocumentQuery}
          onReset={resetDocumentQuery}
          placeholder="Search documents"
          minLength={1}
        />
      }
      footer={
        rows.length > 0 ? (
          <div className="border-border text-muted-foreground border-t py-2.5 pl-5 pr-4 text-[13px]">
            {folderRows.length} {folderRows.length === 1 ? 'folder' : 'folders'}{' '}
            · {documentRows.length}{' '}
            {documentRows.length === 1 ? 'document' : 'documents'}
          </div>
        ) : undefined
      }
    >
      {treeCapable ? (
        <nav
          aria-label="Matter folder breadcrumbs"
          data-matter-folders
          className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 px-4 pb-1 text-[13px] md:px-5"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setCurrentFolderId(undefined);
              setSelectedIds(new Set());
            }}
            className="h-6 rounded px-1 text-[13px] font-medium"
          >
            Documents
          </Button>
          {(tree.level?.breadcrumbs ?? []).map((crumb, index, all) => (
            <span key={crumb.id} className="flex min-w-0 items-center gap-1">
              <span aria-hidden="true">/</span>
              {index === all.length - 1 ? (
                <span
                  aria-current="page"
                  className="text-foreground truncate px-1 font-medium"
                >
                  {crumb.name}
                </span>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCurrentFolderId(crumb.id)}
                  className="h-6 max-w-40 truncate rounded px-1 text-[13px] font-medium"
                >
                  {crumb.name}
                </Button>
              )}
            </span>
          ))}
        </nav>
      ) : null}
      {treeCapable && tree.level?.notice === 'folder_not_found' ? (
        <div
          role="status"
          className="border-border bg-muted/40 text-muted-foreground border-y px-4 py-2.5 text-[13px] md:px-5"
        >
          That folder is no longer available. Showing the matter root.
        </div>
      ) : null}
      {listState !== 'ready' ? (
        <DataStates
          status={listState}
          pageSize={5}
          onRetry={() => retryList()}
          onReset={resetDocumentQuery}
          query={searchQuery}
          thing="documents"
          emptyTitle="No documents yet"
          emptyText="Upload PDF, DOCX, DOC, PNG, JPEG, or TIFF files — contracts, evidence, reference — to keep them with this matter. Lexon scans every file for malware before anyone can open it."
          emptyIcon={FileIcon}
          emptyAction={
            canMutate ? (
              <Button type="button" onClick={() => setUploadOpen(true)}>
                <UploadIcon className="size-4" aria-hidden />
                Upload documents
              </Button>
            ) : undefined
          }
        />
      ) : (
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          onOpen={(row) => {
            if (row.type === 'folder') {
              setCurrentFolderId(row.folder.id);
              setSelectedIds(new Set());
            } else {
              openDocument(row.document);
            }
          }}
          isOpenable={(row) =>
            row.type === 'folder' ||
            row.document.currentVersion?.status === 'ready'
          }
          openLabel={(row) =>
            row.type === 'folder'
              ? `Open ${row.folder.name}`
              : `Open ${row.document.displayName}`
          }
          rowAttributes={(row) => ({ 'data-row-id': row.id })}
          rowClassName={(row) =>
            dropTarget === row.id
              ? 'bg-lexon-tint/55 shadow-[inset_3px_0_0_var(--color-lexon-red-text)]'
              : row.type === 'folder'
                ? 'bg-muted/45'
                : undefined
          }
          rowDnd={(row) => ({
            draggable: canMutate,
            onDragStart: (event) => {
              if (!canMutate) return;
              dragItemRef.current =
                row.type === 'folder'
                  ? { type: 'folder', id: row.folder.id, name: row.folder.name }
                  : {
                      type: 'document',
                      id: row.document.id,
                      name: row.document.displayName,
                    };
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', row.id);
            },
            onDragEnd: () => {
              dragItemRef.current = null;
              setDropTarget(null);
            },
            ...(row.type === 'folder'
              ? {
                  onDragOver: (event) => {
                    if (!dragItemRef.current) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    setDropTarget(row.id);
                  },
                  onDragLeave: () =>
                    setDropTarget((current) =>
                      current === row.id ? null : current,
                    ),
                  onDrop: (event) => {
                    const item = dragItemRef.current;
                    if (!item) return;
                    event.preventDefault();
                    dragItemRef.current = null;
                    setDropTarget(null);
                    void announceMoveOutcome(
                      executeMove(row.folder.id, [item]),
                      [item],
                    );
                  },
                }
              : {}),
          })}
          {...(canMutate
            ? {
                selection: { selectedIds, onSelectedIdsChange: setSelectedIds },
                rowLabel: (row: CardRow) =>
                  row.type === 'folder'
                    ? `Select folder ${row.folder.name}`
                    : `Select ${row.document.displayName}`,
              }
            : {})}
          sort={{ key: 'uploaded', direction: 'descending' }}
          mobileRow={(row) => {
            if (row.type === 'folder')
              return {
                lead: (
                  <span className="bg-lexon-tint/70 text-lexon-red-text flex size-8 shrink-0 items-center justify-center rounded-full">
                    <FolderIcon className="size-3.5" aria-hidden />
                  </span>
                ),
                title: <span className="font-medium">{row.folder.name}</span>,
                sub: `${row.folder.directDocumentCount} direct documents`,
                ...(canMutate
                  ? {
                      trailing: (
                        <RowMenu
                          items={[
                            {
                              label: 'Delete folder',
                              icon: TrashIcon,
                              destructive: true,
                              onSelect: () => setDeletingFolder(row.folder),
                            },
                          ]}
                          label={`Actions for ${row.folder.name}`}
                        />
                      ),
                    }
                  : {}),
              };
            const document = row.document;
            const version = document.currentVersion;
            return {
              lead: (
                <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full">
                  <FileIcon className="size-3.5" aria-hidden />
                </span>
              ),
              title: (
                <span className="flex min-w-0 items-center gap-2 font-medium">
                  <span className="truncate">{document.displayName}</span>
                  {documentHolds.has(document.id) || projectHold ? (
                    <Badge>Legal hold</Badge>
                  ) : null}
                </span>
              ),
              ...(version
                ? {
                    sub: `${mediaLabel(version.mediaType)} · ${formatSize(version.sizeBytes)}`,
                    meta: `${document.uploadedByName ?? 'Former member'} · ${formatUploaded(version.createdAt)} · v${version.versionNumber}`,
                    badge: enrichmentStatus({
                      version,
                      canMutate,
                      onRetryOcr: () => retryEnrichment(document, 'ocr'),
                      onRetryPreview: () =>
                        retryEnrichment(document, 'preview'),
                    }) ?? (
                      <DocumentStatus
                        status={version.status}
                        stage={version.stage}
                        reasonCode={version.reasonCode}
                        {...(version.status === 'ready' &&
                        version.lowTextPages.length > 0
                          ? {
                              note: `No text on ${version.lowTextPages.length} ${
                                version.lowTextPages.length === 1
                                  ? 'page'
                                  : 'pages'
                              }`,
                            }
                          : {})}
                      />
                    ),
                  }
                : {}),
              ...(() => {
                const items = menuItems(document);
                return items.length > 0
                  ? {
                      trailing: (
                        <RowMenu
                          items={items}
                          label={`Actions for ${document.displayName}`}
                        />
                      ),
                    }
                  : {};
              })(),
            };
          }}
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
        currentFolderId={currentFolderId ?? null}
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
          if (!next) {
            setRenaming(null);
            setRenameError('');
          }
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
              setRenameError('');
              void client
                .rename(projectId, renaming.id, {
                  displayName: renameValue.trim(),
                })
                .then(() => {
                  setRenaming(null);
                  invalidate();
                })
                .catch(() =>
                  setRenameError(
                    'The document could not be renamed. Please try again.',
                  ),
                )
                .finally(() => setRenamePending(false));
            }}
          >
            <Field>
              <FieldLabel htmlFor="document-rename-input">Name</FieldLabel>
              <Input
                id="document-rename-input"
                value={renameValue}
                onChange={(event) => {
                  setRenameValue(event.target.value);
                  setRenameError('');
                }}
                disabled={renamePending}
                aria-invalid={renameError ? true : undefined}
              />
            </Field>
            {renameError ? (
              <p role="alert" className="text-destructive mt-3 text-sm">
                {renameError}
              </p>
            ) : null}
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRenaming(null);
                  setRenameError('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={renamePending || renameValue.trim() === ''}
              >
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {holdTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !holdPending) setHoldTarget(null);
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>Set legal hold</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <p className="text-[13px] leading-[1.6] text-muted-foreground">
                This document cannot be deleted manually or by retention while
                the hold is active. Matter owners and organization owners/admins
                can lift it.
              </p>
              <Field>
                <FieldLabel htmlFor="document-legal-hold-basis">
                  Basis note (optional, visible in product)
                </FieldLabel>
                <Textarea
                  id="document-legal-hold-basis"
                  aria-label="Basis note (optional, visible in product)"
                  rows={3}
                  maxLength={500}
                  value={holdBasisNote}
                  onChange={(event) => setHoldBasisNote(event.target.value)}
                  disabled={holdPending}
                />
              </Field>
              {holdError ? (
                <p role="alert" className="text-sm text-destructive">
                  {holdError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={holdPending}
                  onClick={() => setHoldTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={holdPending}
                  onClick={() => {
                    if (!orgId) return;
                    setHoldPending(true);
                    setHoldError('');
                    void lifecycleApi
                      .setLegalHold(orgId, {
                        resourceType: 'document',
                        resourceId: holdTarget.id,
                        ...(holdBasisNote.trim()
                          ? { basisNote: holdBasisNote.trim() }
                          : {}),
                      })
                      .then(() => {
                        setHoldTarget(null);
                        setLegalHoldsVersion((version) => version + 1);
                      })
                      .catch(() =>
                        setHoldError(
                          'Unable to set legal hold. Check your access and try again.',
                        ),
                      )
                      .finally(() => setHoldPending(false));
                  }}
                >
                  {holdPending ? 'Setting hold…' : 'Set hold'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {deleting ? (
        <DocumentsDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleting(null);
          }}
          documents={[
            {
              id: deleting.id,
              name: deleting.displayName,
              ...(deletingHold
                ? {
                    legalHold: {
                      basisNote: deletingHold.basisNote,
                      setAt: deletingHold.setAt,
                      inheritedFromMatter: deletingDirectHold === undefined,
                    },
                  }
                : {}),
            },
          ]}
          deleteDocuments={async (ids, signal) => {
            if (typeof client.deleteDocuments === 'function')
              return client.deleteDocuments(projectId, { ids }, signal);
            await client.delete(projectId, ids[0]!);
            return { succeeded: ids, refused: [] };
          }}
          onDeleted={() => {
            setDeleting(null);
            invalidate();
          }}
        />
      ) : null}
      {deletingFolder ? (
        <FolderDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeletingFolder(null);
          }}
          folderName={deletingFolder.name}
          loadCounts={(signal) =>
            client.folderDeleteCounts(projectId, deletingFolder.id, signal)
          }
          deleteFolder={(counts, signal) =>
            client.deleteFolder(projectId, deletingFolder.id, counts, signal)
          }
          onDeleted={() => {
            setDeletingFolder(null);
            if (currentFolderId === deletingFolder.id)
              setCurrentFolderId(undefined);
            invalidate();
          }}
        />
      ) : null}
      <UploadDialog
        client={client}
        projectId={projectId}
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        documents={documentRows.map((row) => ({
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
