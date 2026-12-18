'use client';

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
  PagedFooter,
  useDataViewParams,
  type DataColumn,
  type MobileRow,
} from '../data-views';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { formatActivityDate } from '@/lib/date-time';

const STATUS_META: Record<
  TabularReviewStatus,
  {
    label: string;
    icon: typeof CheckCircle2Icon;
    tone: 'warn' | 'muted' | 'plain';
  }
> = {
  draft: { label: 'Draft', icon: CircleDashedIcon, tone: 'muted' },
  running: { label: 'Running', icon: CircleDashedIcon, tone: 'plain' },
  rerun_needed: {
    label: 'Re-run needed',
    icon: AlertTriangleIcon,
    tone: 'warn',
  },
  complete: { label: 'Complete', icon: CheckCircle2Icon, tone: 'plain' },
};

function StatusBadge({ status }: { status: TabularReviewStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <Badge
      variant="outline"
      className={
        meta.tone === 'warn'
          ? 'whitespace-nowrap border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400'
          : meta.tone === 'muted'
            ? 'text-muted-foreground whitespace-nowrap'
            : 'whitespace-nowrap'
      }
    >
      <Icon className="size-3" aria-hidden="true" />
      {meta.label}
    </Badge>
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

  const allRows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const rows = allRows.filter((row) => {
    if (tab === 'shared' && row.role === 'owner') return false;
    if (statusFacet && row.status !== statusFacet) return false;
    return true;
  });

  const state = list.isPending
    ? ('loading' as const)
    : list.isError
      ? ('error' as const)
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
      cell: (row) => `${row.rowCount} × ${row.columnCount}`,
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
      cell: (row) => formatActivityDate(row.updatedAt, { yesterday: true }),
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
    meta: `${row.rowCount} × ${row.columnCount} · updated ${formatActivityDate(row.updatedAt, { yesterday: true })} · ${ROLE_LABEL[row.role]}`,
  });

  return (
    <DataListPage
      title="Tabular reviews"
      description="Compare indexed documents side by side across citation-backed extraction columns."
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
            <PagedFooter
              page={1}
              pageSize={50}
              total={rows.length}
              onPage={() => undefined}
              onPageSize={() => undefined}
              noun="review"
              range
            />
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
