// F7 task 12 / prototype r19 — the shared document topbar content: matter
// chip › document title on the left, Download + role-gated overflow menu on
// the right. Both the document viewer page and the versions view register
// the same header into the shell.
'use client';

import type { ReactNode } from 'react';
import { toast } from 'sonner';
import Link from 'next/link';
import {
  DownloadIcon,
  HistoryIcon,
  PenLineIcon,
  RotateCcwIcon,
  TrashIcon,
} from 'lucide-react';
import type { DocumentDetail, DocumentVersionSummary } from '@lexon/contracts';
import type { DocumentsApi } from '@/lib/documents-api';
import { Button } from '@/components/ui/button';
import { RowMenu, type RowMenuItem } from '@/components/data-views';
import type { DocumentAccess } from './documents-card';

/** The header content shared by the document viewer and the versions view.
 * Menu actions are callbacks — each page owns its dialog/navigation state. */
export function documentHeaderContent({
  client,
  projectId,
  documentId,
  document: doc,
  matterName,
  access,
  userId,
  current,
  onRename,
  onDelete,
  onRetried,
  onVersions,
}: {
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  document: DocumentDetail;
  matterName: string;
  access: DocumentAccess;
  userId: string | undefined;
  current: DocumentVersionSummary | null;
  onRename: () => void;
  onDelete: () => void;
  onRetried: () => void;
  onVersions: () => void;
}): ReactNode {
  const ready = current !== null && current.status === 'ready';
  const canMutate = access !== 'viewer';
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
  items.push({ label: 'Versions', icon: HistoryIcon, onSelect: onVersions });
  if (current !== null && current.status === 'failed' && canMutate)
    items.push({
      label: 'Retry',
      icon: RotateCcwIcon,
      onSelect: () => {
        void client
          .retry(projectId, documentId, {})
          .then(onRetried)
          .catch(() =>
            toast.error('Processing could not be restarted. Please try again.'),
          );
      },
    });
  if (canMutate)
    items.push({ label: 'Rename', icon: PenLineIcon, onSelect: onRename });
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
      onSelect: onDelete,
    });
  return (
    <>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
        <Link
          href={`/matters/${projectId}`}
          className="border-border text-foreground hover:bg-accent inline-flex max-w-[130px] flex-none items-center gap-1.5 truncate rounded-full border px-2.5 py-[3px] text-[13px] no-underline md:max-w-[300px]"
        >
          <span className="truncate">{matterName}</span>
        </Link>
        <span aria-hidden="true" className="text-muted-foreground flex-none">
          ›
        </span>
        <h1 className="text-foreground min-w-0 flex-1 truncate">
          {doc.displayName}
        </h1>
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
            <RowMenu items={items} label={`Actions for ${doc.displayName}`} />
          )}
        </span>
      </div>
    </>
  );
}
