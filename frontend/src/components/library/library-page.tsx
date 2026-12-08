'use client';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2Icon,
  CheckIcon,
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  LockIcon,
  PenLineIcon,
  XIcon,
} from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type {
  Folder,
  FolderTreeLevel,
  LibraryDocumentSearchResult,
  LibraryFileType,
  LibraryKind,
  LibraryScope,
} from '@lexon/contracts';
import {
  DataListPage,
  DataStates,
  DataTable,
  DataToolbar,
  FacetFilter,
  MutedCell,
  RowMenu,
  type DataColumn,
} from '@/components/data-views';
import {
  DocumentStatus,
  enrichmentStatus,
} from '@/components/matters/documents/document-status';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { LibraryClientError, type LibraryApi } from '@/lib/library-api';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}
function formatUploaded(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const day = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const delta = Math.round((day(now) - day(date)) / 86400000);
  if (delta === 0)
    return date.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  if (delta === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}
function mediaLabel(mediaType: string) {
  const labels: Record<string, string> = {
    'application/pdf': 'PDF',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      'DOCX',
    'application/msword': 'DOC',
    'image/png': 'PNG',
    'image/jpeg': 'JPEG',
    'image/tiff': 'TIFF',
  };
  return labels[mediaType] ?? 'File';
}
function folderError(error: unknown) {
  if (error instanceof LibraryClientError) {
    if (error.code === 'folder_depth_exceeded')
      return 'Folders can nest up to 10 levels. Choose a shallower parent folder.';
    if (error.status === 409 || error.code === 'CONFLICT')
      return 'A folder with this name already exists here.';
    if (error.status === 403)
      return 'You do not have permission to organize this library.';
  }
  return 'The folder could not be saved. Try again.';
}
function initials(name: string) {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

function RowIcon({
  folder,
  tint = false,
}: {
  folder?: boolean;
  tint?: boolean;
}) {
  const Icon = folder ? FolderIcon : FileIcon;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-8 flex-none items-center justify-center rounded-full',
        tint
          ? 'bg-lexon-tint/60 text-lexon-red-text'
          : 'bg-muted text-muted-foreground',
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

function InlineFolderEditor({
  initialValue,
  label,
  onSave,
  onCancel,
}: {
  initialValue: string;
  label: string;
  onSave: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const name = value.trim();
    if (!name) return setError('Enter a folder name.');
    if (name.length > 240)
      return setError('Folder names can be up to 240 characters.');
    setError(null);
    setPending(true);
    try {
      await onSave(name);
    } catch (cause) {
      setError(folderError(cause));
      setPending(false);
    }
  };
  return (
    <form
      className="flex min-w-0 items-center gap-2.5"
      onSubmit={(event) => void submit(event)}
    >
      <RowIcon folder tint />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <input
            ref={input}
            aria-label="Folder name"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            disabled={pending}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                onCancel();
              }
            }}
            className="border-input focus-visible:ring-ring/50 h-[34px] min-w-0 flex-1 rounded-[8px] border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
          />
          <Button
            type="submit"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={pending}
          >
            {pending ? (
              <Spinner aria-hidden="true" />
            ) : (
              <CheckIcon aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cancel"
            disabled={pending}
            onClick={onCancel}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </span>
        {error ? (
          <span
            id={`${id}-error`}
            role="alert"
            className="text-destructive text-xs leading-normal"
          >
            {error}
          </span>
        ) : null}
      </span>
    </form>
  );
}

type TreeDocument = FolderTreeLevel['documents']['items'][number];
type SearchDocument = LibraryDocumentSearchResult['items'][number];
type AnyDocument = TreeDocument | SearchDocument;
type Row =
  | { type: 'folder'; id: string; folder: Folder }
  | { type: 'document'; id: string; document: AnyDocument }
  | { type: 'editor'; id: string; folder?: Folder };

function FolderName({ folder }: { folder: Folder }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <RowIcon folder tint />
      <span className="flex min-w-0 flex-col leading-[1.3]">
        <span className="flex min-w-0 items-center gap-2 font-medium">
          <span className="truncate">{folder.name}</span>
          <ChevronRightIcon
            className="text-muted-foreground size-3.5 flex-none"
            aria-hidden="true"
          />
        </span>
        <small className="text-muted-foreground truncate text-xs">
          {folder.directDocumentCount === 0
            ? 'No documents yet'
            : plural(folder.directDocumentCount, 'direct document')}
        </small>
      </span>
    </span>
  );
}
function DocumentName({ document }: { document: AnyDocument }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <RowIcon />
      <span className="min-w-0 flex-1 truncate font-medium">
        {document.displayName}
      </span>
    </span>
  );
}

export function LibraryPage({
  client,
  tenantKey,
  libraryScope,
  kind,
  organizationKind,
  organizationName,
  userName,
  orgRole,
}: {
  client: LibraryApi;
  tenantKey: string;
  libraryScope: LibraryScope;
  kind: LibraryKind;
  organizationKind: 'personal' | 'team';
  organizationName: string;
  userName: string;
  orgRole: 'owner' | 'admin' | 'member';
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<
    { mode: 'create' } | { mode: 'rename'; folder: Folder } | null
  >(null);
  const rawFolder = searchParams.get('folder');
  const folderId = rawFolder && uuid.test(rawFolder) ? rawFolder : undefined;
  const query = (searchParams.get('query') ?? '').trim();
  const typeValue = searchParams.get('type');
  const type =
    typeValue === 'pdf' || typeValue === 'word' || typeValue === 'image'
      ? typeValue
      : undefined;
  const searching = query !== '' || type !== undefined;
  const canManage =
    libraryScope === 'personal' || orgRole === 'owner' || orgRole === 'admin';
  const collectionLabel = kind === 'files' ? 'Files' : 'Templates';
  const rootLabel =
    libraryScope === 'personal'
      ? collectionLabel
      : `Firm ${collectionLabel.toLowerCase()}`;

  const updateUrl = (patch: {
    folder?: string | null;
    query?: string;
    type?: LibraryFileType | null;
  }) => {
    const next = new URLSearchParams(searchParams.toString());
    if (patch.folder !== undefined) {
      next.delete('folder');
      if (patch.folder) next.set('folder', patch.folder);
      next.delete('query');
      next.delete('type');
    }
    if (patch.query !== undefined) {
      next.delete('folder');
      next.delete('query');
      if (patch.query) next.set('query', patch.query);
    }
    if (patch.type !== undefined) {
      next.delete('folder');
      next.delete('type');
      if (patch.type) next.set('type', patch.type);
    }
    const text = next.toString();
    router.replace(text ? `${pathname}?${text}` : pathname);
  };
  const openFolder = (folder: Folder) => updateUrl({ folder: folder.id });

  const tree = useInfiniteQuery({
    queryKey: [
      'library',
      tenantKey,
      libraryScope,
      kind,
      'tree',
      folderId ?? 'root',
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      client.treeLevel(
        libraryScope,
        kind,
        { folderId, sort: 'uploaded', cursor: pageParam, limit: PAGE_SIZE },
        signal,
      ),
    getNextPageParam: (page) => page.documents.pageInfo.nextCursor ?? undefined,
    enabled: !searching,
    retry: false,
  });
  const search = useInfiniteQuery({
    queryKey: [
      'library',
      tenantKey,
      libraryScope,
      kind,
      'search',
      query,
      type ?? 'any',
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      client.searchDocuments(
        libraryScope,
        kind,
        {
          query: query || undefined,
          type,
          cursor: pageParam,
          limit: PAGE_SIZE,
        },
        signal,
      ),
    getNextPageParam: (page) => page.pageInfo.nextCursor ?? undefined,
    enabled: searching,
    retry: false,
  });
  const active = searching ? search : tree;
  const firstTree = tree.data?.pages[0];
  const folders = searching ? [] : (firstTree?.folders ?? []);
  const documents = searching
    ? (search.data?.pages.flatMap((page) => page.items) ?? [])
    : (tree.data?.pages.flatMap((page) => page.documents.items) ?? []);
  const breadcrumbs = searching ? [] : (firstTree?.breadcrumbs ?? []);
  const notice = searching ? undefined : firstTree?.notice;

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['library', tenantKey, libraryScope, kind],
    });
  };
  const saveCreate = async (name: string) => {
    await client.createFolder(libraryScope, kind, {
      name,
      ...(folderId ? { parentId: folderId } : {}),
    });
    setEditor(null);
    await invalidate();
  };
  const saveRename = async (folder: Folder, name: string) => {
    await client.renameFolder(libraryScope, kind, folder.id, { name });
    setEditor(null);
    await invalidate();
  };

  const rows: Row[] = searching
    ? documents.map((document) => ({
        type: 'document',
        id: `document-${document.id}`,
        document,
      }))
    : [
        ...(editor?.mode === 'create'
          ? [{ type: 'editor' as const, id: 'editor-create' }]
          : []),
        ...folders.map((folder) =>
          editor?.mode === 'rename' && editor.folder.id === folder.id
            ? { type: 'editor' as const, id: `editor-${folder.id}`, folder }
            : { type: 'folder' as const, id: `folder-${folder.id}`, folder },
        ),
        ...documents.map((document) => ({
          type: 'document' as const,
          id: `document-${document.id}`,
          document,
        })),
      ];

  const columns: DataColumn<Row>[] = [
    {
      key: 'name',
      header: 'Name',
      cell: (row) => {
        if (row.type === 'editor')
          return (
            <InlineFolderEditor
              initialValue={row.folder?.name ?? ''}
              label={row.folder ? 'Rename folder' : 'Create folder'}
              onCancel={() => setEditor(null)}
              onSave={(name) =>
                row.folder ? saveRename(row.folder, name) : saveCreate(name)
              }
            />
          );
        return row.type === 'folder' ? (
          <FolderName folder={row.folder} />
        ) : (
          <DocumentName document={row.document} />
        );
      },
    },
    {
      key: 'type',
      header: 'Type',
      width: '84px',
      muted: true,
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion
          ? mediaLabel(row.document.currentVersion.mediaType)
          : '—',
    },
    {
      key: 'size',
      header: 'Size',
      width: '86px',
      muted: true,
      cell: (row) =>
        row.type === 'document' && row.document.currentVersion
          ? formatSize(row.document.currentVersion.sizeBytes)
          : '—',
    },
    {
      key: 'uploadedBy',
      header: 'Uploaded by',
      width: '128px',
      muted: true,
      cell: (row) =>
        row.type === 'document'
          ? (row.document.uploadedByName ?? 'Former member')
          : '—',
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      width: '104px',
      muted: true,
      cell: (row) =>
        row.type === 'document' ? formatUploaded(row.document.createdAt) : '—',
    },
    {
      key: 'version',
      header: 'Version',
      width: '76px',
      muted: true,
      cell: (row) =>
        row.type === 'document'
          ? row.document.currentVersion
            ? `v${row.document.currentVersion.versionNumber}`
            : '—'
          : '—',
    },
    {
      key: 'status',
      header: 'Status',
      width: '180px',
      cell: (row) => {
        if (row.type !== 'document') return '—';
        const version = row.document.currentVersion;
        if (!version)
          return <span className="text-muted-foreground">No version</span>;
        return (
          enrichmentStatus({ version, canMutate: false }) ?? (
            <DocumentStatus
              status={version.status}
              stage={version.stage}
              reasonCode={version.reasonCode}
            />
          )
        );
      },
    },
    {
      key: 'menu',
      header: 'Actions',
      hideHeader: true,
      width: '56px',
      cell: (row) =>
        row.type === 'folder' && canManage ? (
          <RowMenu
            label={`Actions for ${row.folder.name}`}
            items={[
              {
                label: 'Rename folder',
                icon: PenLineIcon,
                onSelect: () =>
                  setEditor({ mode: 'rename', folder: row.folder }),
              },
            ]}
          />
        ) : null,
    },
  ];

  const loadedDocuments = documents.length;
  const summary = searching
    ? `${plural(loadedDocuments, 'result')}${search.hasNextPage ? ' loaded' : ''}`
    : [
        plural(folders.length + (editor?.mode === 'create' ? 1 : 0), 'folder'),
        `${plural(loadedDocuments, 'document')}${tree.hasNextPage ? ' loaded' : ''}`,
      ].join(' · ');
  const state = active.isPending
    ? 'loading'
    : active.isError
      ? 'error'
      : rows.length
        ? 'ready'
        : searching
          ? 'no-results'
          : 'empty';
  const resetFilters = () => updateUrl({ query: '', type: null });
  const description =
    libraryScope === 'personal'
      ? organizationKind === 'team'
        ? `Your private library in ${organizationName}. Only you can open it.`
        : 'Your private library. Only you can open it.'
      : `The firm library shared with everyone at ${organizationName}. Owners and admins can organize it.`;

  if (libraryScope === 'firm' && organizationKind !== 'team') {
    return (
      <div className="mx-auto flex max-w-[560px] flex-col items-center gap-2 px-4 py-20 text-center">
        <h1 className="font-serif text-[28px]">Library not found</h1>
        <p className="text-muted-foreground text-sm">
          A personal workspace has only a private library.
        </p>
      </div>
    );
  }

  return (
    <DataListPage
      title="Library"
      description={description}
      tabs={[
        { value: 'files', label: 'Files' },
        { value: 'templates', label: 'Templates' },
      ]}
      tab={kind}
      onTab={(nextKind) => router.push(`/library/${libraryScope}/${nextKind}`)}
    >
      <section className="border-border bg-background overflow-hidden rounded-[12px] border">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 md:px-5 md:py-4">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div
              data-library-scope
              className="flex flex-wrap items-center gap-2.5"
            >
              <div
                role="tablist"
                aria-label="Library area"
                className="bg-muted inline-flex rounded-[9px] p-0.5"
              >
                {(['personal', 'firm'] as const).map((scopeValue) => {
                  if (scopeValue === 'firm' && organizationKind !== 'team')
                    return null;
                  const selected = scopeValue === libraryScope;
                  return (
                    <button
                      key={scopeValue}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() =>
                        router.push(`/library/${scopeValue}/${kind}`)
                      }
                      onKeyDown={(event) => {
                        const delta =
                          event.key === 'ArrowRight'
                            ? 1
                            : event.key === 'ArrowLeft'
                              ? -1
                              : 0;
                        if (!delta || organizationKind !== 'team') return;
                        event.preventDefault();
                        const values = ['personal', 'firm'] as const;
                        const next =
                          values[
                            (values.indexOf(scopeValue) +
                              delta +
                              values.length) %
                              values.length
                          ]!;
                        router.push(`/library/${next}/${kind}`);
                        (
                          event.currentTarget.parentElement?.children[
                            values.indexOf(next)
                          ] as HTMLElement | undefined
                        )?.focus();
                      }}
                      className={cn(
                        'focus-visible:ring-ring/50 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] px-2 text-[13px] font-medium outline-none focus-visible:ring-3',
                        selected
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground',
                      )}
                    >
                      <span className="bg-background border-border flex size-4 items-center justify-center rounded-full border text-[8px] font-semibold">
                        {scopeValue === 'personal'
                          ? initials(userName)
                          : initials(organizationName)}
                      </span>
                      {scopeValue === 'personal' ? 'Personal' : 'Firm'}
                    </button>
                  );
                })}
              </div>
              <MutedCell>
                <span className="inline-flex items-center gap-1.5 text-[13px]">
                  {libraryScope === 'personal' ? (
                    <LockIcon className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Building2Icon className="size-3.5" aria-hidden="true" />
                  )}
                  {libraryScope === 'personal'
                    ? 'Private to you'
                    : `Shared with everyone at ${organizationName}`}
                </span>
              </MutedCell>
            </div>
            <nav
              aria-label="Library breadcrumbs"
              className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-[13px]"
            >
              <button
                type="button"
                onClick={() => updateUrl({ folder: null })}
                className="hover:text-foreground focus-visible:ring-ring/50 rounded px-1 font-medium outline-none focus-visible:ring-3"
              >
                {rootLabel}
              </button>
              {searching ? (
                <>
                  <ChevronRightIcon className="size-3.5" aria-hidden="true" />
                  <span
                    aria-current="page"
                    className="text-foreground px-1 font-medium"
                  >
                    Search results
                  </span>
                </>
              ) : (
                breadcrumbs.map((crumb, index) => {
                  const current = index === breadcrumbs.length - 1;
                  return (
                    <span
                      key={crumb.id}
                      className="flex min-w-0 items-center gap-1"
                    >
                      <ChevronRightIcon
                        className="size-3.5 flex-none"
                        aria-hidden="true"
                      />
                      {current ? (
                        <span
                          aria-current="page"
                          className="text-foreground truncate px-1 font-medium"
                        >
                          {crumb.name}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => updateUrl({ folder: crumb.id })}
                          className="hover:text-foreground focus-visible:ring-ring/50 truncate rounded px-1 outline-none focus-visible:ring-3"
                        >
                          {crumb.name}
                        </button>
                      )}
                    </span>
                  );
                })
              )}
            </nav>
          </div>
          {canManage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditor({ mode: 'create' })}
              disabled={searching || editor !== null}
            >
              <FolderPlusIcon aria-hidden="true" />
              New folder
            </Button>
          ) : null}
        </div>
        {notice === 'folder_not_found' ? (
          <div
            className="border-border bg-muted/40 text-muted-foreground border-t px-4 py-2.5 text-[13px] md:px-5"
            role="status"
          >
            That folder is no longer available. Showing the collection root.
          </div>
        ) : null}
        <DataToolbar
          query={query}
          onQuery={(next) => updateUrl({ query: next })}
          onReset={resetFilters}
          hasFilters={type !== undefined}
          placeholder={`Search ${kind}`}
          facets={
            <FacetFilter
              label="Type"
              options={[
                { value: 'pdf', label: 'PDF' },
                { value: 'word', label: 'Word' },
                { value: 'image', label: 'Images' },
              ]}
              selected={type ? [type] : []}
              onChange={(selected) =>
                updateUrl({
                  type:
                    (selected.at(-1) as LibraryFileType | undefined) ?? null,
                })
              }
            />
          }
        />
        {searching ? (
          <div className="border-border text-muted-foreground border-t px-4 py-2 text-[13px] md:px-5">
            Flat results across all folders.
          </div>
        ) : null}
        {state === 'ready' ? (
          <DataTable
            columns={columns}
            rows={rows}
            getRowId={(row) => row.id}
            onOpen={(row) => {
              if (row.type === 'folder') openFolder(row.folder);
            }}
            isOpenable={(row) => row.type === 'folder'}
            openLabel={(row) =>
              row.type === 'folder' ? `Open ${row.folder.name}` : 'Open row'
            }
            rowAttributes={(row) => ({
              'data-library-row': row.type === 'editor' ? 'editor' : row.type,
            })}
            rowClassName={(row) =>
              row.type === 'folder'
                ? 'bg-muted/45'
                : row.type === 'editor'
                  ? 'bg-lexon-tint/35'
                  : undefined
            }
            sort={{ key: 'uploaded', direction: 'descending' }}
            mobileRow={(row) => ({
              lead:
                row.type === 'editor' || row.type === 'folder' ? (
                  <RowIcon folder tint />
                ) : (
                  <RowIcon />
                ),
              title: columns[0]!.cell(row),
              meta:
                row.type === 'folder'
                  ? plural(row.folder.directDocumentCount, 'direct document')
                  : undefined,
              trailing: columns[columns.length - 1]!.cell(row),
            })}
          />
        ) : state === 'empty' || state === 'no-results' ? (
          <>
            <DataTable
              columns={columns}
              rows={[]}
              getRowId={(row) => row.id}
              sort={{ key: 'uploaded', direction: 'descending' }}
            />
            <DataStates
              status={state}
              pageSize={5}
              onRetry={() => void active.refetch()}
              onReset={resetFilters}
              query={query}
              thing={kind}
              emptyTitle="This folder is empty"
              emptyIcon={FolderIcon}
              emptyText="Add documents or create folders to organize this collection."
              emptyAction={
                canManage && !searching ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditor({ mode: 'create' })}
                  >
                    <FolderPlusIcon aria-hidden="true" />
                    New folder
                  </Button>
                ) : undefined
              }
            />
          </>
        ) : (
          <DataStates
            status={state}
            pageSize={5}
            onRetry={() => void active.refetch()}
            onReset={resetFilters}
            query={query}
            thing={kind}
            emptyTitle="This folder is empty"
            emptyText="Add documents or create folders to organize this collection."
          />
        )}
        {state === 'ready' ? (
          <div className="border-border flex items-center justify-between border-t px-4 py-2.5 md:px-5">
            <MutedCell>{summary}</MutedCell>
            {active.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={active.isFetchingNextPage}
                onClick={() => void active.fetchNextPage()}
              >
                {active.isFetchingNextPage ? (
                  <Spinner aria-hidden="true" />
                ) : null}
                {searching ? 'Load more results' : 'Load more documents'}
              </Button>
            ) : null}
          </div>
        ) : null}
      </section>
    </DataListPage>
  );
}
