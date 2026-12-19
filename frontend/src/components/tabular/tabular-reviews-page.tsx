'use client';

import { useEffect } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CircleDashedIcon,
  PlusIcon,
  Table2Icon,
} from 'lucide-react';
import type {
  TabularReviewStatus,
  TabularReviewSummary,
} from '@lexon/contracts';
import type { TabularApi } from '@/lib/tabular-api';
import {
  DataListPage,
  DataStates,
  DataTable,
  DataTableCard,
  DataToolbar,
  FacetFilter,
  useDataViewParams,
  type DataColumn,
  type MobileRow,
  StatusBadge as DataStatusBadge,
} from '../data-views';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { dateTimeFormatter, formatActivityDate } from '@/lib/date-time';

const STATUS_META: Record<
  TabularReviewStatus,
  {
    label: string;
    icon: typeof CheckCircle2Icon;
    tone: 'warning' | 'inactive' | 'neutral';
  }
> = {
  draft: { label: 'Draft', icon: CircleDashedIcon, tone: 'inactive' },
  running: { label: 'Running', icon: CircleDashedIcon, tone: 'neutral' },
  rerun_needed: {
    label: 'Re-run needed',
    icon: AlertTriangleIcon,
    tone: 'warning',
  },
  complete: { label: 'Complete', icon: CheckCircle2Icon, tone: 'neutral' },
};

function StatusBadge({ status }: { status: TabularReviewStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <DataStatusBadge tone={meta.tone}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <Icon className="size-3" aria-hidden="true" />
        {meta.label}
      </span>
    </DataStatusBadge>
  );
}

const ROLE_LABEL = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
} as const;

function scopeLabel(review: TabularReviewSummary) {
  return review.matterId ? 'Matter review' : 'Standalone';
}

function matrixLabel(review: TabularReviewSummary) {
  return `${review.rowCount} ${review.rowCount === 1 ? 'document' : 'documents'} · ${review.columnCount} ${review.columnCount === 1 ? 'question' : 'questions'}`;
}

function updatedLabel(value: string) {
  const date = new Date(value);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const short = formatActivityDate(value, { yesterday: true });
  return {
    short: sameDay && short !== 'Today' ? `Today ${short}` : short,
    full: dateTimeFormatter.format(date),
  };
}

export function TabularReviewsPage({ client }: { client: TabularApi }) {
  const router = useRouter();
  const view = useDataViewParams(['scope', 'status', 'tab']);
  const tab = (view.facets.tab?.[0] ?? 'all') as 'all' | 'matter' | 'shared';
  const scopeFacet = view.facets.scope?.[0];
  const statusFacet = view.facets.status?.[0];

  const list = useInfiniteQuery({
    queryKey: ['tabular-reviews', tab, scopeFacet, statusFacet, view.query],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      client.list(
        {
          ...(view.query ? { q: view.query } : {}),
          ...((
            scopeFacet === 'matter' || scopeFacet === 'standalone'
              ? scopeFacet
              : tab === 'matter'
                ? 'matter'
                : undefined
          )
            ? {
                scope: (scopeFacet === 'matter' || scopeFacet === 'standalone'
                  ? scopeFacet
                  : 'matter') as 'matter' | 'standalone',
              }
            : {}),
          limit: 50,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });

  const {
    fetchNextPage,
    hasNextPage,
    isPending: listIsPending,
    isError: listIsError,
    isFetchingNextPage,
  } = list;
  const allRows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const rows = allRows.filter((row) => {
    if (tab === 'shared' && row.role === 'owner') return false;
    if (statusFacet && row.status !== statusFacet) return false;
    return true;
  });
  const clientSideFiltering = Boolean(statusFacet) || tab === 'shared';
  const scanningFilteredPages =
    clientSideFiltering && rows.length === 0 && Boolean(hasNextPage);

  useEffect(() => {
    if (
      !scanningFilteredPages ||
      listIsPending ||
      listIsError ||
      isFetchingNextPage
    )
      return;
    void fetchNextPage();
  }, [
    scanningFilteredPages,
    listIsPending,
    listIsError,
    isFetchingNextPage,
    fetchNextPage,
  ]);

  const state = listIsPending
    ? ('loading' as const)
    : listIsError
      ? ('error' as const)
      : scanningFilteredPages
        ? ('loading' as const)
        : rows.length
          ? ('ready' as const)
          : view.query || scopeFacet || statusFacet || tab !== 'all'
            ? ('no-results' as const)
            : ('empty' as const);

  const columns: DataColumn<TabularReviewSummary>[] = [
    {
      key: 'review',
      header: 'Review',
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-3">
          <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
            <Table2Icon className="size-4" aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{row.name}</span>
            <span className="text-muted-foreground truncate text-xs">
              {scopeLabel(row)}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'scope',
      header: 'Scope',
      width: '220px',
      muted: true,
      cell: (row) => scopeLabel(row),
    },
    {
      key: 'matrix',
      header: 'Matrix',
      width: '88px',
      numeric: true,
      muted: true,
      cell: (row) => matrixLabel(row),
    },
    {
      key: 'status',
      header: 'Status',
      // Owner requirement: the exact label "Re-run needed" must never clip.
      minWidth: '150px',
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'updated',
      header: 'Updated',
      width: '112px',
      muted: true,
      cell: (row) => {
        const updated = updatedLabel(row.updatedAt);
        return <span title={updated.full}>{updated.short}</span>;
      },
    },
    {
      key: 'role',
      header: 'Your role',
      width: '92px',
      cell: (row) => ROLE_LABEL[row.role],
    },
  ];

  const mobileRow = (row: TabularReviewSummary): MobileRow => ({
    lead: (
      <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md">
        <Table2Icon className="size-4" aria-hidden="true" />
      </span>
    ),
    title: row.name,
    sub: scopeLabel(row),
    badge: <StatusBadge status={row.status} />,
    meta: `${matrixLabel(row)} · updated ${updatedLabel(row.updatedAt).short} · ${ROLE_LABEL[row.role]}`,
  });

  return (
    <DataListPage
      title="Tabular reviews"
      description="Compare indexed documents side by side across citation-backed extraction columns. Reviews belong to the current workspace; Shared with me separates reviews you can access but do not own."
      action={
        <Button type="button" onClick={() => router.push('/reviews/new')}>
          <PlusIcon aria-hidden="true" />
          New review
        </Button>
      }
      tabs={[
        { value: 'all', label: 'All' },
        { value: 'matter', label: 'Matter reviews' },
        { value: 'shared', label: 'Shared with me' },
      ]}
      tab={tab}
      onTab={(value) =>
        view.set({ facets: { tab: value === 'all' ? [] : [value] } })
      }
    >
      <DataTableCard
        toolbar={
          <DataToolbar
            query={view.query}
            onQuery={(query) => view.set({ query })}
            onReset={() =>
              view.set({
                query: '',
                facets: { scope: [], status: [], tab: [] },
              })
            }
            hasFilters={Boolean(view.query || scopeFacet || statusFacet)}
            placeholder="Search reviews"
            facets={
              <>
                <FacetFilter
                  label="Scope"
                  selected={view.facets.scope ?? []}
                  onChange={(values) => view.set({ facets: { scope: values } })}
                  options={[
                    { value: 'matter', label: 'Matter reviews' },
                    { value: 'standalone', label: 'Standalone' },
                  ]}
                />
                <FacetFilter
                  label="Status"
                  selected={view.facets.status ?? []}
                  onChange={(values) =>
                    view.set({ facets: { status: values } })
                  }
                  options={(
                    Object.keys(STATUS_META) as TabularReviewStatus[]
                  ).map((value) => ({
                    value,
                    label: STATUS_META[value].label,
                  }))}
                />
              </>
            }
          />
        }
        footer={
          rows.length ? (
            <div className="border-border text-muted-foreground flex items-center gap-3 border-t py-2.5 pr-3 pl-4 text-[13px] md:pr-4 md:pl-5">
              <span className="flex-1">
                Showing {rows.length} loaded{' '}
                {rows.length === 1 ? 'review' : 'reviews'}
                {list.hasNextPage ? '' : ' · all loaded'}
              </span>
              {hasNextPage ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isFetchingNextPage}
                  onClick={() => void fetchNextPage()}
                >
                  {isFetchingNextPage ? (
                    <>
                      <Spinner aria-hidden="true" />
                      <span className="sr-only">Loading more reviews</span>
                    </>
                  ) : (
                    'Load more reviews'
                  )}
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      >
        <DataTable
          columns={columns}
          rows={rows}
          getRowId={(row) => row.id}
          mobileRow={mobileRow}
          onOpen={(row) => router.push(`/reviews/${row.id}`)}
        />
        <DataStates
          status={state}
          pageSize={5}
          onRetry={() => void list.refetch()}
          onReset={() =>
            view.set({ query: '', facets: { scope: [], status: [], tab: [] } })
          }
          emptyText="No tabular reviews yet"
          emptyTitle="No tabular reviews yet"
          emptyIcon={Table2Icon}
          query={view.query}
          thing="reviews"
        />
      </DataTableCard>
    </DataListPage>
  );
}
