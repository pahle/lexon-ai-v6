'use client';

import {
  BriefcaseIcon,
  CopyIcon,
  FileTextIcon,
  ImportIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LibraryPreset } from '@lexon/contracts';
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

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

function formatChecksum(sha256: string) {
  return `${sha256.slice(0, 12)}…${sha256.slice(-8)}`;
}

function PresetMetadataDialog({
  preset,
  open,
  onOpenChange,
}: {
  preset: LibraryPreset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{preset?.title ?? 'Preset metadata'}</DialogTitle>
          <DialogDescription>
            Metadata supplied by the bundled preset catalog. Importing creates
            an independent copy; content byte preview/download is not exposed by
            the current backend wire contract.
          </DialogDescription>
        </DialogHeader>
        {preset ? (
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">File</dt>
            <dd className="truncate font-medium">{preset.fileName}</dd>
            <dt className="text-muted-foreground">Type</dt>
            <dd>Word (.docx)</dd>
            <dt className="text-muted-foreground">Size</dt>
            <dd>{formatSize(preset.sizeBytes)}</dd>
            <dt className="text-muted-foreground">sha256</dt>
            <dd className="font-mono text-xs break-all">{preset.sha256}</dd>
          </dl>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportLibraryDialog({
  preset,
  open,
  onOpenChange,
  client,
  canImportFirm,
  onImported,
}: {
  preset: LibraryPreset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: LibraryApi;
  canImportFirm: boolean;
  onImported: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState<null | 'personal' | 'firm'>(null);
  const [error, setError] = useState<string | null>(null);
  const execute = async (scope: 'personal' | 'firm') => {
    if (!preset) return;
    setPending(scope);
    setError(null);
    try {
      await client.importPreset(
        preset.id,
        { targetLibraryScope: scope, targetLibraryKind: 'templates' },
        new AbortController().signal,
      );
      onOpenChange(false);
      await onImported();
    } catch {
      setError('The preset could not be imported. Try again.');
    } finally {
      setPending(null);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Import preset</DialogTitle>
          <DialogDescription>
            Import “{preset?.title ?? 'this preset'}” as an independent template
            copy. Later edits never alter the catalog original.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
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
          <Button
            type="button"
            disabled={pending !== null}
            onClick={() => void execute('personal')}
          >
            {pending === 'personal' ? <Spinner aria-hidden="true" /> : null}
            Import to personal Templates
          </Button>
          {canImportFirm ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending !== null}
              onClick={() => void execute('firm')}
            >
              {pending === 'firm' ? <Spinner aria-hidden="true" /> : null}
              Import to firm Templates
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyPresetMatterDialog({
  preset,
  open,
  onOpenChange,
  client,
  mattersClient,
}: {
  preset: LibraryPreset | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client: LibraryApi;
  mattersClient: MattersApi;
}) {
  const [query, setQuery] = useState('');
  const [matterId, setMatterId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setMatterId(null);
    setError(null);
  }, [open]);
  const matters = useQuery({
    queryKey: ['preset-copy-matters', query],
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
  const execute = async () => {
    if (!preset || !matterId) return;
    setPending(true);
    setError(null);
    try {
      await client.importPreset(
        preset.id,
        { targetProjectId: matterId },
        new AbortController().signal,
      );
      onOpenChange(false);
    } catch {
      setError('The preset could not be copied. Try again.');
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy preset to a matter</DialogTitle>
          <DialogDescription>
            The matter receives an independent copy as version 1, then Lexon
            scans and prepares it like an upload.
          </DialogDescription>
        </DialogHeader>
        <input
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
            const selected = item.id === matterId;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                aria-disabled={disabled}
                data-copy-matter-row={item.id}
                onClick={() => {
                  if (!disabled) setMatterId(item.id);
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
                    {item.matterNumber}
                  </small>
                </span>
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
        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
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
          <Button
            type="button"
            disabled={!matterId || pending}
            onClick={() => void execute()}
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

export function PresetCatalog({
  client,
  canImportFirm,
  mattersClient,
  onImported,
}: {
  client: LibraryApi;
  canImportFirm: boolean;
  mattersClient?: MattersApi | undefined;
  documentsClient?: DocumentsApi | undefined;
  onImported: () => void | Promise<void>;
}) {
  const presets = useQuery({
    queryKey: ['library-presets'],
    retry: false,
    queryFn: ({ signal }) => client.presets(signal),
  });
  const [filter, setFilter] = useState('');
  const [preview, setPreview] = useState<LibraryPreset | null>(null);
  const [importing, setImporting] = useState<LibraryPreset | null>(null);
  const [copying, setCopying] = useState<LibraryPreset | null>(null);
  const items = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const all = presets.data?.items ?? [];
    if (!needle) return all;
    return all.filter((item) =>
      `${item.title} ${item.fileName}`.toLowerCase().includes(needle),
    );
  }, [filter, presets.data]);
  return (
    <div data-library-presets>
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3 md:px-5">
        <input
          aria-label="Search preset catalog"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Search preset catalog"
          className="border-input focus-visible:ring-ring/50 h-9 min-w-56 rounded-[8px] border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
        />
        <span className="text-muted-foreground text-[13px]">
          Publisher: Lexon open catalog · Type: Word
        </span>
      </div>
      {presets.isPending ? (
        <div className="text-muted-foreground px-4 py-8 text-sm md:px-5">
          <Spinner aria-label="Loading preset catalog" /> Loading preset
          catalog…
        </div>
      ) : presets.isError ? (
        <div className="px-4 py-8 text-sm md:px-5" role="alert">
          The preset catalog could not be loaded.
        </div>
      ) : (
        <ul className="divide-border divide-y">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5"
            >
              <FileTextIcon
                className="text-muted-foreground size-4 flex-none"
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="truncate text-sm font-medium">{item.title}</b>
                <small className="text-muted-foreground truncate text-xs">
                  {item.fileName} · Word · {formatSize(item.sizeBytes)} ·{' '}
                  {formatChecksum(item.sha256)}
                </small>
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPreview(item)}
              >
                Preview
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setImporting(item)}
              >
                <ImportIcon aria-hidden="true" /> Import
              </Button>
              {mattersClient ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCopying(item)}
                >
                  <CopyIcon aria-hidden="true" /> Copy to matter
                </Button>
              ) : null}
            </li>
          ))}
          {!items.length ? (
            <li className="text-muted-foreground px-4 py-8 text-sm md:px-5">
              No presets match.
            </li>
          ) : null}
        </ul>
      )}
      <PresetMetadataDialog
        preset={preview}
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
      />
      <ImportLibraryDialog
        preset={importing}
        open={importing !== null}
        onOpenChange={(open) => {
          if (!open) setImporting(null);
        }}
        client={client}
        canImportFirm={canImportFirm}
        onImported={onImported}
      />
      {mattersClient ? (
        <CopyPresetMatterDialog
          preset={copying}
          open={copying !== null}
          onOpenChange={(open) => {
            if (!open) setCopying(null);
          }}
          client={client}
          mattersClient={mattersClient}
        />
      ) : null}
    </div>
  );
}
