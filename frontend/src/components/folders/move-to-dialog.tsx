'use client';

import {
  CheckIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  MoveIcon,
  XIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type {
  Folder,
  FolderTreeLevel,
  MoveRefusalCode,
} from '@lexon/contracts';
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
import { cn } from '@/lib/utils';

export type MoveItem = {
  type: 'document' | 'folder';
  id: string;
  name: string;
};
export type MoveItemRef = Pick<MoveItem, 'type' | 'id'>;
export type MoveExecutionResult = {
  succeeded: MoveItemRef[];
  refused: Array<MoveItemRef & { reason: MoveRefusalCode }>;
};
export type FolderLevelLoader = (
  folderId?: string,
  signal?: AbortSignal,
) => Promise<FolderTreeLevel>;

const keyFor = (folderId: string | null) => folderId ?? 'root';
const rowDomId = (prefix: string, key: string) => `${prefix}-${key}`;

type PickerRow = {
  key: string;
  folder: Folder | null;
  depth: number;
  disabled: boolean;
  expandable: boolean;
  expanded: boolean;
};

export function FolderTreePicker({
  loadLevel,
  rootLabel,
  selected,
  onSelect,
  currentFolderId,
  unavailableFolderIds,
  compact = false,
  rowDataAttribute = 'data-folder-picker-row',
}: {
  loadLevel: FolderLevelLoader;
  rootLabel: string;
  selected: string | null | undefined;
  onSelect: (folderId: string | null) => void;
  currentFolderId?: string | null | undefined;
  unavailableFolderIds?: ReadonlySet<string> | undefined;
  compact?: boolean;
  rowDataAttribute?: string;
}) {
  const prefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [levels, setLevels] = useState<Record<string, Folder[]>>({});
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(
    new Set(['root']),
  );
  const [activeKey, setActiveKey] = useState('root');
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(
    async (folderId: string | null) => {
      const key = keyFor(folderId);
      setLoading((old) => new Set(old).add(key));
      try {
        const level = await loadLevel(folderId ?? undefined);
        setLevels((old) => ({ ...old, [key]: level.folders }));
      } finally {
        setLoading((old) => {
          const next = new Set(old);
          next.delete(key);
          return next;
        });
      }
    },
    [loadLevel],
  );

  useEffect(() => {
    if (!levels.root) void load(null);
  }, [levels.root, load]);

  const flattened = useMemo(() => {
    const rows: PickerRow[] = [];
    const disabledFor = (folder: Folder | null) =>
      folder !== null &&
      (folder.id === currentFolderId ||
        unavailableFolderIds?.has(folder.id) === true);
    const append = (folder: Folder | null, depth: number): PickerRow => {
      const key = folder?.id ?? 'root';
      const children = levels[key] ?? [];
      const expandable = folder === null || children.length > 0 || !levels[key];
      const expanded = expandedKeys.has(key);
      const row = {
        key,
        folder,
        depth,
        disabled: disabledFor(folder),
        expandable,
        expanded,
      };
      rows.push(row);
      if (expanded) for (const child of children) append(child, depth + 1);
      return row;
    };
    append(null, 0);
    return rows;
  }, [currentFolderId, expandedKeys, levels, unavailableFolderIds]);

  const rows = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return flattened;
    return flattened.filter(
      (row) =>
        row.folder !== null && row.folder.name.toLowerCase().includes(query),
    );
  }, [filter, flattened]);

  useEffect(() => {
    if (rows.length && !rows.some((row) => row.key === activeKey))
      setActiveKey(rows[0]!.key);
  }, [activeKey, rows]);

  const expand = (row: PickerRow) => {
    if (!row.expandable) return;
    setExpandedKeys((old) => new Set(old).add(row.key));
    if (!levels[row.key]) void load(row.key === 'root' ? null : row.key);
  };
  const collapse = (row: PickerRow) => {
    if (row.key === 'root') return;
    setExpandedKeys((old) => {
      const next = new Set(old);
      next.delete(row.key);
      return next;
    });
  };
  const choose = (row: PickerRow) => {
    setActiveKey(row.key);
    if (!row.disabled) onSelect(row.key === 'root' ? null : row.key);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    const index = Math.max(
      0,
      rows.findIndex((row) => row.key === activeKey),
    );
    const row = rows[index]!;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = rows[(index + delta + rows.length) % rows.length]!;
      setActiveKey(next.key);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      expand(row);
      return;
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      collapse(row);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(row);
      return;
    }
    if (event.key.length === 1 && /\S/.test(event.key)) {
      const needle = event.key.toLowerCase();
      const ordered = [...rows.slice(index + 1), ...rows.slice(0, index + 1)];
      const match = ordered.find((candidate) =>
        (candidate.folder?.name ?? rootLabel).toLowerCase().startsWith(needle),
      );
      if (match) {
        event.preventDefault();
        setActiveKey(match.key);
      }
    }
  };

  const activeId = rowDomId(prefix, activeKey);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <input
        aria-label="Filter folders"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Filter folders"
        className="border-input focus-visible:ring-ring/50 h-9 rounded-[8px] border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
      />
      <div
        role="tree"
        tabIndex={0}
        aria-label="Folder picker"
        aria-activedescendant={activeId}
        onKeyDown={onKeyDown}
        className={cn(
          'border-border bg-background focus-visible:ring-ring/50 overflow-hidden rounded-[10px] border outline-none focus-visible:ring-3',
          compact ? 'max-h-56 overflow-y-auto' : 'max-h-62 overflow-y-auto',
        )}
      >
        {rows.map((row) => {
          const label = row.folder?.name ?? rootLabel;
          const active = row.key === activeKey;
          const selectedRow =
            selected !== undefined &&
            selected === (row.key === 'root' ? null : row.key);
          return (
            <div
              key={row.key}
              id={rowDomId(prefix, row.key)}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.expandable ? row.expanded : undefined}
              aria-selected={selectedRow}
              aria-disabled={row.disabled || undefined}
              {...{ [rowDataAttribute]: row.key }}
              onClick={() => choose(row)}
              className={cn(
                'border-border flex min-h-9.5 w-full cursor-pointer items-center gap-2 border-b px-2.5 py-1.5 text-sm last:border-b-0',
                active && 'bg-accent',
                selectedRow &&
                  'bg-lexon-tint/60 text-lexon-red-text shadow-[inset_2px_0_0_currentColor]',
                row.disabled && 'bg-muted cursor-not-allowed opacity-60',
              )}
              style={{ paddingLeft: `${10 + row.depth * 18}px` }}
            >
              {row.expandable ? (
                <span
                  aria-hidden="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (row.expanded) collapse(row);
                    else expand(row);
                  }}
                  className="text-muted-foreground flex size-4 items-center justify-center"
                >
                  <ChevronRightIcon
                    className={cn(
                      'size-3.5 transition-transform',
                      row.expanded && 'rotate-90',
                    )}
                  />
                </span>
              ) : (
                <span className="size-4" aria-hidden="true" />
              )}
              <FolderIcon
                className="text-muted-foreground size-3.5 flex-none"
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate">{label}</span>
                <small className="text-muted-foreground truncate text-xs">
                  {row.folder
                    ? row.folder.directDocumentCount === 0
                      ? 'Empty folder'
                      : `${row.folder.directDocumentCount} direct document${row.folder.directDocumentCount === 1 ? '' : 's'}`
                    : 'Library root'}
                </small>
              </span>
              {row.disabled && row.key === currentFolderId ? (
                <span className="bg-muted text-muted-foreground rounded px-1.5 text-xs">
                  Current location
                </span>
              ) : null}
              {loading.has(row.key) ? (
                <Spinner aria-label="Loading folders" />
              ) : null}
              {selectedRow ? (
                <CheckIcon className="size-3.5 flex-none" aria-hidden="true" />
              ) : null}
            </div>
          );
        })}
        {!rows.length ? (
          <div className="text-muted-foreground px-3 py-4 text-sm">
            No loaded folders match.
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function moveReason(reason: MoveRefusalCode) {
  switch (reason) {
    case 'target_not_accessible':
      return 'the target folder is not accessible';
    case 'move_cross_container':
      return 'items cannot move across containers';
    case 'folder_depth_exceeded':
      return 'the target would exceed the folder depth limit';
    case 'move_cycle':
      return 'a folder cannot move inside itself';
    case 'forbidden':
      return 'you do not have permission to move it';
    default:
      return 'it is no longer available';
  }
}

export function MoveToDialog({
  open,
  onOpenChange,
  items,
  containerLabel,
  currentFolderId,
  loadLevel,
  createFolder,
  onMove,
  unavailableFolderIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: MoveItem[];
  containerLabel: string;
  currentFolderId: string | null | undefined;
  loadLevel: FolderLevelLoader;
  createFolder?: (input: {
    name: string;
    parentId?: string;
  }) => Promise<Folder>;
  onMove: (
    targetFolderId: string | null,
    itemsToMove: MoveItem[],
  ) => Promise<MoveExecutionResult>;
  unavailableFolderIds?: ReadonlySet<string> | undefined;
}) {
  const [selected, setSelected] = useState<string | null | undefined>(
    undefined,
  );
  const [folderById, setFolderById] = useState<ReadonlyMap<string, Folder>>(
    new Map(),
  );
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MoveExecutionResult | null>(null);
  const [lastTarget, setLastTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelected(undefined);
    setCreating(false);
    setResult(null);
    setError(null);
  }, [open]);

  const rememberLevel = useCallback(
    async (folderId?: string, signal?: AbortSignal) => {
      const level = await loadLevel(folderId, signal);
      setFolderById((old) => {
        const next = new Map(old);
        for (const folder of level.folders) next.set(folder.id, folder);
        return next;
      });
      return level;
    },
    [loadLevel],
  );

  const pathFor = (folderId: string | null | undefined) => {
    if (folderId === undefined) return 'Choose a folder';
    if (folderId === null) return containerLabel;
    const parts: string[] = [];
    const seen = new Set<string>();
    let current = folderById.get(folderId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      parts.unshift(current.name);
      current = current.parentId ? folderById.get(current.parentId) : undefined;
    }
    return [containerLabel, ...parts].join(' / ');
  };

  const execute = async (target: string | null, subset?: MoveItem[]) => {
    const moving = subset ?? items;
    setPending(true);
    setError(null);
    try {
      const next = await onMove(target, moving);
      setResult(next);
      setLastTarget(target);
      if (next.refused.length === 0) onOpenChange(false);
    } catch {
      setError('The move could not be completed. Try again.');
    } finally {
      setPending(false);
    }
  };

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!createFolder || selected === undefined) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    if (!name) return;
    setPending(true);
    setError(null);
    try {
      const created = await createFolder({
        name,
        ...(selected === null ? {} : { parentId: selected }),
      });
      setFolderById((old) => new Map(old).set(created.id, created));
      setCreating(false);
      setSelected(created.id);
      if (selected !== null) await rememberLevel(selected);
      else await rememberLevel(undefined);
    } catch {
      setError('The folder could not be created. Try again.');
    } finally {
      setPending(false);
    }
  };

  const titleCount = `${items.length} item${items.length === 1 ? '' : 's'}`;
  const refusedItems =
    result?.refused
      .map((refusal) => ({
        refusal,
        item: items.find(
          (item) => item.id === refusal.id && item.type === refusal.type,
        ),
      }))
      .filter((entry) => entry.item) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="md:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Move {titleCount} to…</DialogTitle>
          <DialogDescription>
            Choose a folder in {containerLabel}. Moves stay inside this
            container.
          </DialogDescription>
        </DialogHeader>
        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          <MoveIcon className="size-3.5" aria-hidden="true" />
          <span>
            Keyboard: ↑ ↓ choose · Enter select · → expand · Esc close
          </span>
        </div>
        <FolderTreePicker
          loadLevel={rememberLevel}
          rootLabel={containerLabel}
          selected={selected}
          onSelect={setSelected}
          currentFolderId={currentFolderId}
          unavailableFolderIds={unavailableFolderIds}
        />
        <div className="border-border bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-2.5 py-2">
          {createFolder ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreating((v) => !v)}
              disabled={selected === undefined || pending}
            >
              <FolderPlusIcon aria-hidden="true" />
              New folder
            </Button>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground text-xs">
            Current location is unavailable
          </span>
        </div>
        {creating ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => void submitCreate(event)}
          >
            <input
              aria-label="New folder name"
              name="name"
              className="border-input focus-visible:ring-ring/50 h-9 min-w-0 flex-1 rounded-[8px] border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
            />
            <Button type="submit" size="sm" disabled={pending}>
              Create
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Cancel new folder"
              onClick={() => setCreating(false)}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </form>
        ) : null}
        <div
          data-move-destination
          className="bg-muted text-muted-foreground flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-[13px]"
        >
          <span>Destination</span>
          <b className="text-foreground truncate font-medium">
            {pathFor(selected)}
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
              {result.succeeded.length} moved · {result.refused.length} refused
            </b>
            {refusedItems.length ? (
              <ul className="mt-1 flex flex-col gap-1">
                {refusedItems.map(({ refusal, item }) => (
                  <li
                    key={`${refusal.type}-${refusal.id}`}
                    className="text-muted-foreground"
                  >
                    {item!.name}: {moveReason(refusal.reason)}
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
          {result?.refused.length ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void execute(
                  lastTarget,
                  refusedItems.map((entry) => entry.item!),
                )
              }
            >
              Retry refused
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={selected === undefined || pending}
            onClick={() => void execute(selected ?? null)}
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <MoveIcon aria-hidden="true" />
            )}
            Move here
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
