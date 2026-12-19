'use client';

import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  Columns3Icon,
  CopyIcon,
  MessagesSquareIcon,
  PlusIcon,
  TrashIcon,
} from 'lucide-react';
import type { WorkflowSummary, WorkflowScope } from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
import {
  DataListPage,
  DataStates,
  DataTable,
  DataTableCard,
  DataToolbar,
  FacetFilter,
  IdentityAvatar,
  MutedCell,
  RowMenu,
  useDataViewParams,
  type DataColumn,
  type RowMenuItem,
} from '../data-views';
import { ConfirmDialog } from '../data-views';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { formatActivityDate } from '@/lib/date-time';
import { ScopeBadge } from '@/components/sharing/scope-badge';
import type { WorkflowOrgScope } from './new-workflow-dialog';
import { NewWorkflowDialog } from './new-workflow-dialog';

const SCOPE_TABS = [
  { value: 'all', label: 'All' },
  { value: 'built_in', label: 'Built-in' },
  { value: 'organization', label: 'Organization' },
  { value: 'personal', label: 'Personal' },
];

export function WorkflowsPage({
  client,
  scope,
}: {
  client: WorkflowsApi;
  scope: WorkflowOrgScope;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<WorkflowSummary | null>(null);
  const [duplicating, setDuplicating] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const view = useDataViewParams(['scope', 'practice', 'jurisdiction']);
  const scopeTab = view.facets.scope?.[0] ?? 'all';
  const practiceArea = view.facets.practice?.[0];
  const jurisdiction = view.facets.jurisdiction?.[0];
  const pageSize = 50;
  const list = useInfiniteQuery({
    queryKey: [
      'workflows',
      scope.orgId,
      scopeTab,
      view.query,
      practiceArea ?? '',
      jurisdiction ?? '',
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      client.list(
        {
          ...(scopeTab !== 'all' ? { scope: scopeTab as WorkflowScope } : {}),
          ...(view.query ? { q: view.query } : {}),
          ...(practiceArea ? { practiceArea } : {}),
          ...(jurisdiction ? { jurisdiction } : {}),
          limit: pageSize,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
  const rows = useMemo(
    () => list.data?.pages.flatMap((page) => page.items) ?? [],
    [list.data],
  );
  // The scope tab is a lens, not a filter: a scoped view with nothing in it
  // is the approved empty state ("Duplicate a built-in or create your own"),
  // not a no-results state. Only the search words and facets hide rows.
  const filtered = Boolean(view.query || practiceArea || jurisdiction);
  const state = list.isPending
    ? 'loading'
    : list.isError
      ? 'error'
      : rows.length
        ? 'ready'
        : filtered
          ? 'no-results'
          : 'empty';

  const practiceOptions = useMemo(() => {
    const values = new Set<string>();
    for (const row of rows) if (row.practiceArea) values.add(row.practiceArea);
    return [...values].sort().map((value) => ({ value, label: value }));
  }, [rows]);
  const jurisdictionOptions = useMemo(() => {
    const values = new Set<string>();
    for (const row of rows)
      for (const item of row.jurisdictions) values.add(item);
    return [...values].sort().map((value) => ({ value, label: value }));
  }, [rows]);

  const open = (row: WorkflowSummary) => router.push(`/workflows/${row.id}`);
  const runInChat = (row: WorkflowSummary) =>
    router.push(`/chat/new?workflowId=${row.id}`);
  const duplicate = async (row: WorkflowSummary) => {
    setDuplicating(row.id);
    setActionError(null);
    try {
      const copy = await client.duplicate(row.id, {
        scope: row.scope === 'organization' ? 'organization' : 'personal',
      });
      await queryClient.invalidateQueries({ queryKey: ['workflows'] });
      router.push(`/workflows/${copy.id}`);
    } catch {
      setActionError('The workflow could not be duplicated. Try again.');
    } finally {
      setDuplicating(null);
    }
  };

  const rowMenu = (row: WorkflowSummary) => (
    <RowMenu
      label={`Actions for ${row.title}`}
      items={[
        {
          label: 'Run in chat',
          icon: MessagesSquareIcon,
          onSelect: () => runInChat(row),
        },
        {
          label: 'Duplicate',
          icon: CopyIcon,
          onSelect: () => void duplicate(row),
        },
        ...(row.canDelete
          ? [
              {
                label: 'Delete workflow',
                icon: TrashIcon,
                destructive: true,
                separatorBefore: true,
                onSelect: () => setDeleting(row),
              } satisfies RowMenuItem,
            ]
          : []),
      ]}
    />
  );

  const columns: DataColumn<WorkflowSummary>[] = [
    {
      key: 'workflow',
      header: 'Workflow',
      width: '44%',
      wrap: true,
      cell: (w) => (
        <div className="flex min-w-0 items-center gap-2.5 py-1">
          <IdentityAvatar
            shape="person"
            icon={<Columns3Icon className="size-3.5" />}
          />
          <span className="flex min-w-0 flex-col leading-[1.3]">
            <b className="line-clamp-2 font-medium whitespace-normal">
              {w.title}
            </b>
            {w.description ? (
              <small className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">
                {w.description}
              </small>
            ) : null}
          </span>
        </div>
      ),
    },
    {
      key: 'scope',
      header: 'Scope',
      cell: (w) => <ScopeBadge kind="workflow" scope={w.scope} />,
    },
    {
      key: 'practiceArea',
      header: 'Practice area',
      cell: (w) => (
        <MutedCell>
          {w.practiceArea ? (
            <span className="capitalize">{w.practiceArea}</span>
          ) : (
            '—'
          )}
        </MutedCell>
      ),
    },
    {
      key: 'updatedAt',
      header: 'Updated',
      cell: (w) => <MutedCell>{formatActivityDate(w.updatedAt)}</MutedCell>,
    },
    {
      key: 'menu',
      header: 'Actions',
      hideHeader: true,
      width: '56px',
      cell: (w) => rowMenu(w),
    },
  ];

  const resetFilters = () =>
    view.set({
      query: '',
      facets: { scope: [], practice: [], jurisdiction: [] },
    });

  return (
    <DataListPage
      title="Workflows"
      description="Reusable AI procedures for recurring legal work. Run one in chat, or duplicate a built-in to make it yours."
      action={
        <Button type="button" onClick={() => setCreating(true)}>
          <PlusIcon aria-hidden="true" />
          New workflow
        </Button>
      }
      tabs={SCOPE_TABS}
      tab={scopeTab}
      onTab={(value) =>
        view.set({ facets: { scope: value === 'all' ? [] : [value] } })
      }
    >
      {actionError ? (
        <p role="alert" className="text-destructive text-sm">
          {actionError}
        </p>
      ) : null}
      <DataTableCard
        toolbar={
          <DataToolbar
            query={view.query}
            onQuery={(query) => view.set({ query })}
            onReset={resetFilters}
            hasFilters={filtered}
            placeholder="Search workflows"
            facets={
              <>
                <FacetFilter
                  label="Practice area"
                  options={practiceOptions}
                  selected={practiceArea ? [practiceArea] : []}
                  onChange={(selected) =>
                    view.set({
                      facets: { practice: selected.slice(0, 1) },
                    })
                  }
                />
                <FacetFilter
                  label="Jurisdiction"
                  options={jurisdictionOptions}
                  selected={jurisdiction ? [jurisdiction] : []}
                  onChange={(selected) =>
                    view.set({
                      facets: { jurisdiction: selected.slice(0, 1) },
                    })
                  }
                />
              </>
            }
          />
        }
        footer={
          rows.length ? (
            <div className="border-border flex items-center justify-between gap-3 border-t px-4 py-2.5 md:px-5">
              <MutedCell>
                {rows.length === 1
                  ? '1 workflow loaded'
                  : `${rows.length} workflows loaded`}
              </MutedCell>
              {list.hasNextPage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {list.isFetchingNextPage ? (
                    <>
                      <Spinner aria-hidden="true" />
                      <span className="sr-only">Loading more</span>
                    </>
                  ) : (
                    'Load more workflows'
                  )}
                </Button>
              ) : (
                <MutedCell>All workflows loaded</MutedCell>
              )}
            </div>
          ) : null
        }
      >
        {rows.length && !list.isError ? (
          <DataTable
            columns={columns}
            rows={rows}
            getRowId={(w) => w.id}
            onOpen={open}
            openLabel={(w) => `Open ${w.title}`}
            mobileRow={(w) => ({
              lead: <ScopeBadge kind="workflow" scope={w.scope} />,
              title: w.title,
              ...(w.description ? { sub: w.description } : {}),
              meta: (
                <MutedCell>
                  {[
                    w.practiceArea ?? '—',
                    formatActivityDate(w.updatedAt),
                  ].join(' · ')}
                </MutedCell>
              ),
              trailing: rowMenu(w),
            })}
          />
        ) : state === 'empty' || state === 'no-results' ? (
          <>
            <DataTable columns={columns} rows={[]} getRowId={(w) => w.id} />
            <DataStates
              status={state}
              pageSize={5}
              onRetry={() => void list.refetch()}
              onReset={resetFilters}
              query={view.query}
              thing="workflows"
              emptyTitle="No workflows here yet"
              emptyIcon={Columns3Icon}
              emptyText="Duplicate a built-in workflow or create your own to see it in this view."
              emptyAction={
                <Button type="button" onClick={() => setCreating(true)}>
                  <PlusIcon aria-hidden="true" />
                  New workflow
                </Button>
              }
            />
          </>
        ) : (
          <DataStates
            status={state}
            pageSize={5}
            onRetry={() => void list.refetch()}
            onReset={resetFilters}
            query={view.query}
            thing="workflows"
            emptyTitle="No workflows here yet"
            emptyIcon={Columns3Icon}
            emptyText="Duplicate a built-in workflow or create your own to see it in this view."
          />
        )}
      </DataTableCard>
      <NewWorkflowDialog
        client={client}
        scope={scope}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(created) => {
          void queryClient.invalidateQueries({ queryKey: ['workflows'] });
          router.push(`/workflows/${created.id}`);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete this workflow?"
        description={
          deleting
            ? `“${deleting.title}” will be permanently deleted. Chats that already ran it keep their applied-workflow record. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete workflow"
        icon={TrashIcon}
        destructive
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          void client
            .remove(target.id)
            .then(async () => {
              setDeleting(null);
              await queryClient.invalidateQueries({ queryKey: ['workflows'] });
            })
            .catch(() => {
              setActionError('The workflow could not be deleted. Try again.');
              setDeleting(null);
            });
        }}
      />
      {duplicating ? (
        <span className="sr-only" role="status">
          Duplicating workflow…
        </span>
      ) : null}
    </DataListPage>
  );
}
