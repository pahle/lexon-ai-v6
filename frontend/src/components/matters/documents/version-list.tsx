// F7 task 12 / prototype r19 — the versions table on the document page:
// every version with its status, the current version tagged, and a
// download action for ready versions.
'use client';

import type { FC } from 'react';
import { DownloadIcon } from 'lucide-react';
import type { DocumentVersionSummary } from '@lexon/contracts';
import {
  DataTable,
  DataTableCard,
  type DataColumn,
} from '@/components/data-views';
import { Button } from '@/components/ui/button';
import { DocumentStatus } from './document-status';

export const VersionList: FC<{
  versions: readonly DocumentVersionSummary[];
  currentVersionId: string | null;
  downloadUrl: (versionNumber: number) => string;
  canDownload: boolean;
}> = ({ versions, currentVersionId, downloadUrl, canDownload }) => {
  const columns: Array<DataColumn<DocumentVersionSummary>> = [
    {
      key: 'version',
      header: 'Version',
      cell: (row) => (
        <span className="inline-flex items-center gap-2">
          <span className="font-medium">v{row.versionNumber}</span>
          {row.id === currentVersionId && (
            <span className="bg-muted inline-flex h-5 items-center rounded px-1.5 text-xs font-medium">
              current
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
      sortable: true,
      muted: true,
      cell: (row) =>
        new Date(row.createdAt).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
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
      cell: (row) =>
        canDownload && row.status === 'ready' ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Download version ${row.versionNumber}`}
            onClick={() =>
              window.open(downloadUrl(row.versionNumber), '_blank', 'noopener')
            }
          >
            <DownloadIcon className="size-4" aria-hidden />
          </Button>
        ) : null,
    },
  ];
  return (
    <DataTableCard title="Versions" count={versions.length}>
      <DataTable
        columns={columns}
        rows={[...versions]}
        getRowId={(row) => row.id}
      />
    </DataTableCard>
  );
};
