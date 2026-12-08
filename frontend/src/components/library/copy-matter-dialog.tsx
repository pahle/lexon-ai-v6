'use client';

import { BriefcaseIcon, CopyIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type {
  LibraryCopyRefusalReason,
  LibraryCopyResult,
  LibraryKind,
  LibraryScope,
  ProjectSummary,
} from '@lexon/contracts';
import { FolderTreePicker } from '@/components/folders/move-to-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import type { DocumentsApi } from '@/lib/documents-api';
import type { LibraryApi } from '@/lib/library-api';
import type { MattersApi } from '@/lib/matters-api';
import { cn } from '@/lib/utils';

export type CopyDocumentItem = { id: string; name: string };

function copyReason(reason: LibraryCopyRefusalReason) {
  switch (reason) {
    case 'target_not_accessible':
      return 'the target matter is not accessible';
    case 'folder_not_found':
      return 'the target folder is no longer available';
    case 'source_not_ready':
      return 'the source document is still being prepared';
    default:
      return 'the source document is no longer available';
  }
}

export function CopyMatterDialog({
  open,
  onOpenChange,
  documents,
  libraryScope,
  kind,
  libraryClient,
  mattersClient,
  documentsClient,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documents: CopyDocumentItem[];
  libraryScope: LibraryScope;
  kind: LibraryKind;
  libraryClient: LibraryApi;
  mattersClient: MattersApi;
  documentsClient: DocumentsApi;
}) {
  const [query, setQuery] = useState('');
  const [matter, setMatter] = useState<ProjectSummary | null>(null);
  const [targetFolderId, setTargetFolderId] = useState<
    string | null | undefined
  >(undefined);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LibraryCopyResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setMatter(null);
    setTargetFolderId(undefined);
    setResult(null);
    setError(null);
  }, [open]);

  const matters = useQuery({
    queryKey: ['library-copy-matters', query],
    enabled: open,
    retry: false,
    queryFn: ({ signal }) =>
      mattersClient.list(
        {
          ...(query.trim() ? { q: query.trim() } : {}),
          sort: 'name',
          limit: 20,
        },
        signal,
      ),
  });

  const execute = async (ids: string[]) => {
    if (!matter || targetFolderId === undefined) return;
    setPending(true);
    setError(null);
    try {
      const input = {
        documentIds: ids,
        targetProjectId: matter.id,
        ...(targetFolderId === null ? {} : { targetFolderId }),
      };
      const next = await libraryClient.copyDocuments(libraryScope, kind, input);
      setResult(next);
      if (next.refused.length === 0) onOpenChange(false);
    } catch {
      setError('The copy could not be completed. Try again.');
    } finally {
      setPending(false);
    }
  };

  const copyLabel =
    documents.length === 1 ? '1 document' : `${documents.length} documents`;
  const refused = result?.refused ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>Copy {copyLabel} to a matter</DialogTitle>
          <DialogDescription>
            The original stays in the library. The matter receives an
            independent copy as version 1, then Lexon scans and prepares it like
            an upload.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_226px]">
          <div className="flex min-w-0 flex-col gap-2">
            <label
              className="text-muted-foreground text-xs font-medium"
              htmlFor="copy-matter-search"
            >
              Matter
            </label>
            <input
              id="copy-matter-search"
              aria-label="Search matters"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search matters"
              className="border-input focus-visible:ring-ring/50 h-9 rounded-[8px] border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
            />
            <div
              className="border-border max-h-56 overflow-y-auto rounded-[10px] border"
              role="listbox"
              aria-label="Matters"
            >
              {(matters.data?.items ?? []).map((item) => {
                const disabled = item.myRole === 'viewer';
                const selected = matter?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    aria-disabled={disabled}
                    data-copy-matter-row={item.id}
                    onClick={() => {
                      if (disabled) return;
                      setMatter(item);
                      setTargetFolderId(undefined);
                    }}
                    className={cn(
                      'border-border flex min-h-10 w-full items-center gap-2 border-b px-2.5 py-1.5 text-left text-sm last:border-b-0',
                      selected && 'bg-lexon-tint/60 text-lexon-red-text',
                      disabled && 'bg-muted cursor-not-allowed opacity-60',
                    )}
                  >
                    <BriefcaseIcon
                      className="text-muted-foreground size-3.5 flex-none"
                      aria-hidden="true"
                    />
                    <span className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="truncate">{item.name}</span>
                      <small className="text-muted-foreground truncate text-xs">
                        {[
                          item.matterNumber,
                          item.myRole === 'viewer' ? 'Viewer' : 'Editor',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                    {disabled ? (
                      <span className="bg-muted rounded px-1.5 text-xs">
                        Viewer
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {matters.isPending ? (
                <div className="text-muted-foreground px-3 py-4 text-sm">
                  <Spinner aria-label="Loading matters" />
                </div>
              ) : null}
              {!matters.isPending && !matters.data?.items.length ? (
                <div className="text-muted-foreground px-3 py-4 text-sm">
                  No matters match.
                </div>
              ) : null}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              Target folder
            </span>
            {matter ? (
              <FolderTreePicker
                compact
                rowDataAttribute="data-copy-folder-row"
                rootLabel="Matter root"
                selected={targetFolderId}
                onSelect={setTargetFolderId}
                loadLevel={(folderId, signal) =>
                  documentsClient.folderTree(
                    matter.id,
                    { ...(folderId ? { folderId } : {}), limit: 100 },
                    signal,
                  )
                }
              />
            ) : (
              <div className="border-border text-muted-foreground rounded-[10px] border px-3 py-4 text-sm">
                Choose a matter first.
              </div>
            )}
          </div>
        </div>
        <div className="bg-muted text-muted-foreground flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px]">
          <span>Copy destination</span>
          <b className="text-foreground truncate font-medium">
            {matter
              ? `${matter.name}${targetFolderId === null ? ' / Matter root' : targetFolderId ? ' / Selected folder' : ''}`
              : 'Choose a matter'}
          </b>
        </div>
        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
          </div>
        ) : null}
        {result ? (
          <div
            role="status"
            className="border-border rounded-[10px] border px-3 py-2 text-sm"
          >
            <b>
              {result.succeeded.length} copied · {result.refused.length} refused
            </b>
            {refused.length ? (
              <ul className="mt-1 flex flex-col gap-1">
                {refused.map((refusal) => (
                  <li
                    key={refusal.documentId}
                    className="text-muted-foreground"
                  >
                    {documents.find((doc) => doc.id === refusal.documentId)
                      ?.name ?? 'Selected document'}
                    : {copyReason(refusal.reason)}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          {refused.length ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void execute(refused.map((entry) => entry.documentId))
              }
            >
              Retry refused
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!matter || targetFolderId === undefined || pending}
            onClick={() => void execute(documents.map((doc) => doc.id))}
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <CopyIcon aria-hidden="true" />
            )}
            Copy to matter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
