'use client';

import { TrashIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { BulkDeleteResult, FolderDeleteCounts } from '@lexon/contracts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Spinner } from '@/components/ui/spinner';
import { formatDayMonthYear } from '@/lib/date-time';

export type DeleteDocumentItem = {
  id: string;
  name: string;
  legalHold?: {
    basisNote: string | null;
    setAt: string;
    inheritedFromMatter: boolean;
  };
};

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

function impact(counts: FolderDeleteCounts) {
  return `${plural(counts.folderCount, 'folder')}, ${plural(counts.documentCount, 'document')}`;
}

function isConflict(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: unknown }).status === 409
  );
}

/** Fresh-count folder cascade confirmation. The confirmed counts are the exact
 * body sent to the backend; a 409 refreshes them instead of deleting partially. */
export function FolderDeleteDialog({
  open,
  onOpenChange,
  folderName,
  loadCounts,
  deleteFolder,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folderName: string;
  loadCounts: (signal?: AbortSignal) => Promise<FolderDeleteCounts>;
  deleteFolder: (
    counts: FolderDeleteCounts,
    signal?: AbortSignal,
  ) => Promise<void>;
  onDeleted?: () => void | Promise<void>;
}) {
  const [counts, setCounts] = useState<FolderDeleteCounts | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fresh = await loadCounts(new AbortController().signal);
      setCounts(fresh);
      return fresh;
    } catch {
      setCounts(null);
      setError('The deletion impact could not be loaded. Try again.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [loadCounts]);

  useEffect(() => {
    if (!open) {
      setCounts(null);
      setStale(false);
      setError(null);
      setPending(false);
      return;
    }
    setCounts(null);
    setStale(false);
    void refresh();
  }, [open, refresh]);

  const confirm = async () => {
    if (!counts) return;
    const confirmed = counts;
    setPending(true);
    setError(null);
    try {
      await deleteFolder(confirmed, new AbortController().signal);
      onOpenChange(false);
      await onDeleted?.();
    } catch (cause) {
      if (isConflict(cause)) {
        setStale(true);
        await refresh();
      } else {
        setError('The folder could not be deleted. Try again.');
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <TrashIcon aria-hidden="true" />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete “{folderName}”?</AlertDialogTitle>
          <AlertDialogDescription>
            This folder and everything beneath it will be permanently deleted.
            There is no trash. The counts below are enumerated again at the
            moment this dialog opens and are verified again by the server when
            you confirm.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div
          data-folder-delete-impact
          className="border-border rounded-[10px] border px-3 py-2.5 text-sm"
        >
          {loading && !counts ? (
            <span className="text-muted-foreground inline-flex items-center gap-2">
              <Spinner aria-label="Loading deletion impact" /> Counting affected
              items…
            </span>
          ) : counts ? (
            <>
              <b>{impact(counts)}</b>
              <span className="text-muted-foreground">
                {' '}
                will be permanently deleted.
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">
              The impact count is unavailable.
            </span>
          )}
        </div>
        {stale ? (
          <div role="alert" className="text-destructive text-sm">
            The counts changed while this dialog was open. Review the refreshed
            impact and confirm again.
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={!counts || loading || pending}
            onClick={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            {pending ? <Spinner aria-hidden="true" /> : null}
            Delete permanently
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function refusalText(reason: string) {
  if (reason === 'legal_hold')
    return 'it is on legal hold; a matter owner or organization owner/admin can lift the hold before deletion';
  if (reason === 'forbidden') return 'you do not have permission to delete it';
  return 'it is no longer available';
}

/** Exact selected-count document deletion. The backend confirms each explicit
 * id transactionally and returns per-item stale/permission refusals. */
export function DocumentsDeleteDialog({
  open,
  onOpenChange,
  documents,
  deleteDocuments,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documents: DeleteDocumentItem[];
  deleteDocuments: (
    ids: string[],
    signal?: AbortSignal,
  ) => Promise<BulkDeleteResult>;
  onDeleted?: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkDeleteResult | null>(null);
  const [viewingHold, setViewingHold] = useState(false);

  useEffect(() => {
    if (!open) {
      setResult(null);
      setError(null);
      setPending(false);
      setViewingHold(false);
    }
  }, [open]);

  const execute = async (ids: string[]) => {
    setPending(true);
    setError(null);
    try {
      const next = await deleteDocuments(ids, new AbortController().signal);
      setResult(next);
      if (!next.refused.length) {
        onOpenChange(false);
        await onDeleted?.();
      } else {
        const removed = new Set(next.succeeded);
        if (removed.size) await onDeleted?.();
      }
    } catch {
      setError('The delete could not be completed. Try again.');
    } finally {
      setPending(false);
    }
  };

  const count = documents.length;
  const single = count === 1;
  const legalHoldBlocked =
    single &&
    result?.succeeded.length === 0 &&
    result.refused.length === 1 &&
    result.refused[0]?.reason === 'legal_hold';
  const hold = documents[0]?.legalHold;
  const viewingHoldDetails = legalHoldBlocked && viewingHold;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          {legalHoldBlocked ? null : (
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <TrashIcon aria-hidden="true" />
            </AlertDialogMedia>
          )}
          <AlertDialogTitle>
            {viewingHoldDetails
              ? 'Legal hold'
              : legalHoldBlocked
                ? 'Legal hold prevents deletion'
                : single
                  ? 'Delete this document?'
                  : `Delete ${count} documents?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {viewingHoldDetails
              ? `“${documents[0]?.name ?? 'Selected document'}” cannot be deleted manually or by retention while this hold is active.`
              : legalHoldBlocked
                ? `“${documents[0]?.name ?? 'Selected document'}” is on legal hold. A matter owner or organization owner/admin can lift the hold before deletion.`
                : single
                  ? `“${documents[0]?.name ?? 'Selected document'}” and all its versions will be permanently deleted. There is no trash.`
                  : `${plural(count, 'document')} and all their versions will be permanently deleted. There is no trash.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {viewingHoldDetails ? (
          <div className="border-border rounded-[10px] border px-3 py-2.5 text-sm">
            <div>
              <b>Basis note</b>
              <p className="text-muted-foreground mt-1">
                {hold?.basisNote?.trim() || 'No basis note recorded.'}
              </p>
            </div>
            <div className="mt-3">
              <b>Set</b>
              <p className="text-muted-foreground mt-1">
                {hold
                  ? formatDayMonthYear(hold.setAt)
                  : 'The hold date is unavailable.'}
              </p>
            </div>
            {hold?.inheritedFromMatter ? (
              <p className="text-muted-foreground mt-3">
                This hold is inherited from the matter.
              </p>
            ) : null}
          </div>
        ) : legalHoldBlocked ? null : (
          <div className="border-border rounded-[10px] border px-3 py-2.5 text-sm">
            <b>{plural(count, 'document')}</b>
            <span className="text-muted-foreground">
              {' '}
              selected for deletion.
            </span>
          </div>
        )}
        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
          </div>
        ) : null}
        {result && !legalHoldBlocked ? (
          <div
            role="status"
            className="border-border rounded-[10px] border px-3 py-2 text-sm"
          >
            <b>
              {result.succeeded.length} deleted · {result.refused.length}{' '}
              refused
            </b>
            {result.refused.length ? (
              <ul className="mt-1 flex flex-col gap-1">
                {result.refused.map((refusal) => (
                  <li key={refusal.id} className="text-muted-foreground">
                    {documents.find((item) => item.id === refusal.id)?.name ??
                      'Selected document'}
                    : {refusalText(refusal.reason)}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <AlertDialogFooter>
          {legalHoldBlocked ? (
            <>
              <AlertDialogCancel disabled={pending}>Close</AlertDialogCancel>
              {viewingHoldDetails ? null : (
                <AlertDialogAction
                  disabled={pending}
                  onClick={(event) => {
                    event.preventDefault();
                    setViewingHold(true);
                  }}
                >
                  View hold
                </AlertDialogAction>
              )}
            </>
          ) : (
            <>
              <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
              {result?.refused.length ? (
                <AlertDialogAction
                  variant="outline"
                  disabled={pending}
                  onClick={(event) => {
                    event.preventDefault();
                    void execute(result.refused.map((entry) => entry.id));
                  }}
                >
                  Retry refused
                </AlertDialogAction>
              ) : null}
              <AlertDialogAction
                variant="destructive"
                disabled={!count || pending}
                onClick={(event) => {
                  event.preventDefault();
                  void execute(documents.map((item) => item.id));
                }}
              >
                {pending ? <Spinner aria-hidden="true" /> : null}
                {single ? 'Delete document' : 'Delete documents'}
              </AlertDialogAction>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
