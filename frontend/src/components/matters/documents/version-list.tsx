// F7 task 12 / prototype r19 — the versions table on the document page:
// every version with its status, the current version tagged, and a
// download action for ready versions.
'use client';

import type { FC } from 'react';
import {
  DownloadIcon,
  ExternalLinkIcon,
  PencilIcon,
  RotateCcwIcon,
  TrashIcon,
} from 'lucide-react';
import type { DocumentVersionSummary } from '@lexon/contracts';
import {
  DataTable,
  DataTableCard,
  type DataColumn,
} from '@/components/data-views';
import { RowMenu } from '@/components/data-views';
import { DocumentStatus } from './document-status';

export const VersionList: FC<{
  versions: readonly DocumentVersionSummary[];
  currentVersionId: string | null;
  downloadUrl: (versionNumber: number) => string;
  canDownload: boolean;
  canManage?: boolean;
  onRestore?: (version: DocumentVersionSummary) => void;
  onRename?: (version: DocumentVersionSummary) => void;
  onDelete?: (version: DocumentVersionSummary) => void;
  onOpen?: (version: DocumentVersionSummary) => void;
}> = ({
  versions,
  currentVersionId,
  downloadUrl,
  canDownload,
  canManage = false,
  onRestore,
  onRename,
  onDelete,
  onOpen,
}) => {
  const rowActions = (row: DocumentVersionSummary) => {
    const items = [];
    if (row.status === 'ready' && onOpen)
      items.push({
        label: 'Open',
        icon: ExternalLinkIcon,
        onSelect: () => onOpen(row),
      });
    if (canDownload && row.status === 'ready')
      items.push({
        label: 'Download',
        icon: DownloadIcon,
        onSelect: () =>
          window.open(downloadUrl(row.versionNumber), '_blank', 'noopener'),
      });
    if (canManage && row.status === 'ready' && row.id !== currentVersionId)
      items.push({
        label: 'Restore',
        icon: RotateCcwIcon,
        onSelect: () => onRestore?.(row),
      });
    if (canManage)
      items.push({
        label: 'Rename',
        icon: PencilIcon,
        onSelect: () => onRename?.(row),
      });
    if (canManage && row.id !== currentVersionId && versions.length > 1)
      items.push({
        label: 'Delete',
        icon: TrashIcon,
        destructive: true,
        separatorBefore: true,
        onSelect: () => onDelete?.(row),
      });
    return items;
  };
  const columns: Array<DataColumn<DocumentVersionSummary>> = [
    {
      key: 'version',
      header: 'Version',
      cell: (row) => (
        <span className="inline-flex items-center gap-2">
          <span className="font-medium">v{row.versionNumber}</span>
          {row.id === currentVersionId && (
            <span className="bg-muted inline-flex h-5 items-center rounded px-1.5 text-xs font-medium">
              Current
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'uploader',
      header: 'Uploaded by',
      width: '150px',
      muted: true,
      cell: (row) => row.uploadedByName ?? 'Former member',
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      width: '130px',
      muted: true,
      cell: (row) =>
        new Date(row.createdAt).toLocaleString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
    },
    {
      key: 'size',
      header: 'Size',
      width: '90px',
      muted: true,
      cell: (row) =>
        row.sizeBytes < 1024 * 1024
          ? `${(row.sizeBytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`
          : `${(row.sizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`,
    },
    {
      key: 'status',
      header: 'Status',
      width: '170px',
      cell: (row) => (
        <DocumentStatus
          status={row.status}
          stage={row.stage}
          reasonCode={row.reasonCode}
        />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      hideHeader: true,
      width: '56px',
      cell: (row) => {
        const items = rowActions(row);
        return items.length > 0 ? (
          <RowMenu
            label={`Actions for version ${row.versionNumber}`}
            items={items}
          />
        ) : null;
      },
    },
  ];
  const formatSize = (sizeBytes: number) =>
    sizeBytes < 1024 * 1024
      ? `${(sizeBytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`
      : `${(sizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
  const formatDate = (createdAt: string) =>
    new Date(createdAt).toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  return (
    <DataTableCard
      title="Versions"
      count={versions.length}
      footer={
        <div className="border-border text-muted-foreground border-t py-2.5 pl-5 pr-4 text-[13px]">
          {versions.length} {versions.length === 1 ? 'version' : 'versions'}
          {versions.length === 1
            ? ' · deletion never removes the last version'
            : ''}
        </div>
      }
    >
      <DataTable
        columns={columns}
        rows={[...versions]}
        getRowId={(row) => row.id}
        mobileRow={(row) => ({
          title: `v${row.versionNumber}${row.id === currentVersionId ? ' · Current' : ''}`,
          meta: `${row.uploadedByName ?? 'Former member'} · ${formatDate(row.createdAt)} · ${formatSize(row.sizeBytes)}`,
          badge: (
            <DocumentStatus
              status={row.status}
              stage={row.stage}
              reasonCode={row.reasonCode}
            />
          ),
          trailing: (() => {
            const items = rowActions(row);
            return items.length > 0 ? (
              <RowMenu
                label={`Actions for version ${row.versionNumber}`}
                items={items}
              />
            ) : undefined;
          })(),
        })}
      />
    </DataTableCard>
  );
};
