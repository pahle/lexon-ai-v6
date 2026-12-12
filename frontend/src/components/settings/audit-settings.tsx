'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type * as contracts from '@lexon/contracts';
import { usageAuditApi } from '@/lib/usage-audit-api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type AuditFilters = {
  category: string;
  type: string;
  outcome: string;
  range: '7' | '30' | '90' | 'all';
  actorUserId?: string | null;
};
type RowsState = {
  items: contracts.AuditEventRow[];
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: boolean;
};
const initialRows: RowsState = {
  items: [],
  nextCursor: null,
  loading: true,
  loadingMore: false,
  error: false,
};
const categories = [
  ['identity', 'Identity'],
  ['organization', 'Organization'],
  ['project', 'Matters'],
  ['chat', 'Chat'],
  ['document', 'Documents'],
  ['folder', 'Folders'],
  ['memory', 'Memory'],
  ['workflow', 'Workflows'],
  ['usage', 'Usage'],
  ['audit', 'Audit'],
] as const;
const outcomes = [
  ['success', 'Success'],
  ['failure', 'Failure'],
  ['refused', 'Refused'],
] as const;

function filterValues(filters: AuditFilters): Record<string, string> {
  const values: Record<string, string> = {};
  if (filters.category) values.category = filters.category;
  if (filters.type.trim()) values.type = filters.type.trim();
  if (filters.outcome) values.outcome = filters.outcome;
  if (filters.range !== 'all') {
    const days = Number(filters.range);
    values.from = new Date(Date.now() - days * 86_400_000).toISOString();
  }
  if (filters.actorUserId) values.actorUserId = filters.actorUserId;
  return values;
}
function auditQuery(values: Record<string, string>, cursor?: string): string {
  const params = new URLSearchParams(values);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', '20');
  return `?${params.toString()}`;
}
function useAuditEvents(
  load: (query: string) => Promise<contracts.AuditEventPage>,
  queryFor: (cursor?: string) => string,
) {
  const [state, setState] = useState<RowsState>(initialRows);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ ...initialRows });
    load(queryFor()).then(
      (page) => {
        if (!active) return;
        setState({
          items: page.items,
          nextCursor: page.pageInfo.nextCursor,
          loading: false,
          loadingMore: false,
          error: false,
        });
      },
      () => {
        if (!active) return;
        setState({ ...initialRows, loading: false, error: true });
      },
    );
    return () => {
      active = false;
    };
  }, [load, queryFor, reload]);
  const loadMore = useCallback(async () => {
    const cursor = state.nextCursor;
    if (!cursor) return;
    setState((current) => ({ ...current, loadingMore: true }));
    try {
      const page = await load(queryFor(cursor));
      setState((current) => {
        const seen = new Set(current.items.map((item) => item.eventId));
        const additions = page.items.filter((item) => !seen.has(item.eventId));
        return {
          ...current,
          items: [...current.items, ...additions],
          nextCursor: page.pageInfo.nextCursor,
          loadingMore: false,
        };
      });
    } catch {
      setState((current) => ({ ...current, loadingMore: false, error: true }));
    }
  }, [load, queryFor, state.nextCursor]);
  return {
    state,
    loadMore,
    retry: () => setReload((value) => value + 1),
  };
}

function Metadata({ value }: { value: Record<string, unknown> }) {
  return (
    <code className="block max-w-md truncate text-xs text-muted-foreground">
      {JSON.stringify(value)}
    </code>
  );
}
function SkeletonRows() {
  return (
    <div role="status" aria-label="Loading activity" className="space-y-2">
      <span className="sr-only">Loading activity</span>
      {[92, 78, 84, 69].map((width) => (
        <div
          key={width}
          data-slot="skeleton"
          className="h-5 animate-pulse rounded-md bg-muted"
          style={{ width: `${width}%` }}
        />
      ))}
    </div>
  );
}
function actorInitials(label: string) {
  return label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}
function shortId(id: string | null) {
  return id ? `${id.slice(0, 4)}…${id.slice(-2)}` : 'System';
}
function Rows({
  state,
  empty,
  onLoadMore,
  onRetry,
  actorLabel = shortId,
}: {
  state: RowsState;
  empty: string;
  onLoadMore: () => void;
  onRetry: () => void;
  actorLabel?: (actorUserId: string | null) => string;
}) {
  if (state.loading) return <SkeletonRows />;
  if (state.error && !state.items.length)
    return (
      <div
        role="alert"
        className="flex items-center justify-between rounded-lg border border-destructive/30 p-4 text-sm"
      >
        <span>Audit events could not be loaded.</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  if (!state.items.length)
    return (
      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
        {empty}
      </p>
    );
  return (
    <>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2">Time</th>
              <th className="px-3 py-2">Event</th>
              <th className="px-3 py-2">Outcome</th>
              <th className="px-3 py-2">Metadata</th>
              <th className="px-3 py-2">Actor</th>
            </tr>
          </thead>
          <tbody>
            {state.items.map((row) => (
              <tr key={row.eventId} className="border-t">
                <td className="px-3 py-2 whitespace-nowrap">
                  {new Date(row.occurredAt).toLocaleString()}
                </td>
                <td className="px-3 py-2 font-mono text-xs">{row.type}</td>
                <td className="px-3 py-2">{row.outcome}</td>
                <td className="px-3 py-2">
                  <Metadata value={row.metadata} />
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className="inline-flex items-center gap-2">
                    <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium">
                      {actorInitials(actorLabel(row.actorUserId)) || 'SY'}
                    </span>
                    <span>{actorLabel(row.actorUserId)}</span>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Showing {state.items.length} events</span>
        {state.nextCursor ? (
          <Button
            variant="outline"
            size="sm"
            disabled={state.loadingMore}
            onClick={onLoadMore}
          >
            Load more
          </Button>
        ) : null}
      </div>
    </>
  );
}

function FilterControls({
  filters,
  onChange,
}: {
  filters: AuditFilters;
  onChange: (next: AuditFilters) => void;
}) {
  const selectClass =
    'h-9 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Event type"
        className={selectClass}
        value={filters.category}
        onChange={(event) =>
          onChange({ ...filters, category: event.target.value })
        }
      >
        <option value="">All event types</option>
        {categories.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <Input
        aria-label="Exact event type"
        className="w-48"
        value={filters.type}
        onChange={(event) => onChange({ ...filters, type: event.target.value })}
        placeholder="Exact type, e.g. document.viewed.v1"
      />
      <select
        aria-label="Outcome"
        className={selectClass}
        value={filters.outcome}
        onChange={(event) =>
          onChange({ ...filters, outcome: event.target.value })
        }
      >
        <option value="">Any outcome</option>
        {outcomes.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label="Date range"
        className={selectClass}
        value={filters.range}
        onChange={(event) =>
          onChange({
            ...filters,
            range: event.target.value as AuditFilters['range'],
          })
        }
      >
        <option value="7">Last 7 days</option>
        <option value="30">Last 30 days</option>
        <option value="90">Last 90 days</option>
        <option value="all">All time</option>
      </select>
      <Button
        variant="outline"
        onClick={() =>
          onChange({
            category: '',
            type: '',
            outcome: '',
            range: '30',
          })
        }
      >
        Reset
      </Button>
    </div>
  );
}
function ExportPanel({
  scope,
  filters,
}: {
  scope: 'personal' | 'organization';
  filters: Record<string, string>;
}) {
  const [jobs, setJobs] = useState<contracts.AuditExportJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const loadJobs = useCallback(async () => {
    try {
      const page = await usageAuditApi.exports();
      setJobs(page.items);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);
  useEffect(() => {
    if (
      !jobs.some((job) => job.status === 'queued' || job.status === 'running')
    )
      return;
    const timer = setTimeout(() => void loadJobs(), 2000);
    return () => clearTimeout(timer);
  }, [jobs, loadJobs]);
  const scoped = jobs.filter((job) => job.scope === scope);
  return (
    <section className="rounded-lg border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-medium">CSV export</h3>
          <p className="text-sm text-muted-foreground">
            Exports are prepared in the background, contain ids and metadata
            only, and expire 15 minutes after completion.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(false);
            try {
              await usageAuditApi.requestExport({ scope, filters });
              await loadJobs();
            } catch {
              setError(true);
            } finally {
              setBusy(false);
            }
          }}
        >
          Request CSV export
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          The export request could not be completed.
        </p>
      ) : null}
      {scoped.length ? (
        <ul className="mt-3 space-y-2 text-sm">
          {scoped.slice(0, 3).map((job) => (
            <li
              key={job.exportId}
              className="flex items-center justify-between gap-3"
            >
              <span>
                {job.status}
                {job.rowCount !== null ? ` · ${job.rowCount} rows` : ''}
                {job.expiresAt
                  ? ` · expires ${new Date(job.expiresAt).toLocaleTimeString()}`
                  : ''}
              </span>
              {job.status === 'completed' ? (
                <a
                  className="text-primary underline"
                  href={`/api/audit/exports/${job.exportId}/download`}
                >
                  Download CSV
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function useFilteredAudit(
  load: (query: string) => Promise<contracts.AuditEventPage>,
  actorUserId?: string | null,
) {
  const [draftFilters, setDraftFilters] = useState<AuditFilters>({
    category: '',
    type: '',
    outcome: '',
    range: '30',
  });
  const filters = useMemo(
    () => ({ ...draftFilters, actorUserId: actorUserId ?? null }),
    [draftFilters, actorUserId],
  );
  const values = useMemo(() => filterValues(filters), [filters]);
  const queryFor = useCallback(
    (cursor?: string) => auditQuery(values, cursor),
    [values],
  );
  return {
    filters: draftFilters,
    setFilters: setDraftFilters,
    exportValues: values,
    events: useAuditEvents(load, queryFor),
  };
}
export function ActivitySettings() {
  const load = useCallback(
    (query: string) => usageAuditApi.personalAudit(query),
    [],
  );
  const { filters, setFilters, exportValues, events } = useFilteredAudit(load);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <header>
        <h2 className="font-serif text-xl">My activity</h2>
        <p className="text-sm text-muted-foreground">
          Append-only security and workspace events where you are actor or
          subject, across organizations. Ids and metadata only — never content.
        </p>
      </header>
      <FilterControls filters={filters} onChange={setFilters} />
      <Rows
        state={events.state}
        empty="No activity matches these filters."
        onLoadMore={() => void events.loadMore()}
        onRetry={events.retry}
      />
      <ExportPanel scope="personal" filters={exportValues} />
    </div>
  );
}
export function OrganizationAuditSettings({
  organizationId,
}: {
  organizationId: string;
}) {
  const [actorText, setActorText] = useState('');
  const [actorUserId, setActorUserId] = useState<string | null>(null);
  const [actorOptions, setActorOptions] = useState<contracts.AuditActor[]>([]);
  const [actorDirectory, setActorDirectory] = useState<
    ReadonlyMap<string, string>
  >(new Map());
  useEffect(() => {
    let active = true;
    usageAuditApi.actors(organizationId, '').then(
      (page) => {
        if (active)
          setActorDirectory(
            new Map(page.items.map((actor) => [actor.userId, actor.name])),
          );
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [organizationId]);
  useEffect(() => {
    const q = actorText.trim();
    if (!q || actorUserId) {
      setActorOptions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      usageAuditApi.actors(organizationId, q).then(
        (page) => {
          if (active) setActorOptions(page.items);
        },
        () => {
          if (active) setActorOptions([]);
        },
      );
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [actorText, actorUserId, organizationId]);
  const load = useCallback(
    (query: string) => usageAuditApi.organizationAudit(organizationId, query),
    [organizationId],
  );
  const { filters, setFilters, exportValues, events } = useFilteredAudit(
    load,
    actorUserId,
  );
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <header>
        <h2 className="font-serif text-xl">Organization audit</h2>
        <p className="text-sm text-muted-foreground">
          Append-only, content-free events for this organization. Visible to
          owners and admins. The log never stores document text, prompts, or
          message content.
        </p>
      </header>
      <div className="relative flex max-w-md gap-2">
        <div className="relative flex-1">
          <Input
            value={actorText}
            onChange={(event) => {
              setActorText(event.target.value);
              if (actorUserId) setActorUserId(null);
            }}
            placeholder="Search actor by name, email, or user id"
            aria-label="Actor filter"
          />
          {actorOptions.length ? (
            <div
              role="listbox"
              className="absolute top-full z-10 mt-1 w-full rounded-md border bg-popover p-1 shadow-md"
            >
              {actorOptions.map((actor) => (
                <button
                  key={actor.userId}
                  type="button"
                  role="option"
                  aria-selected={actor.userId === actorUserId}
                  className="flex w-full flex-col rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    setActorUserId(actor.userId);
                    setActorText(actor.name);
                    setActorOptions([]);
                  }}
                >
                  <span>{actor.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {actor.email}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {actorText ? (
          <Button
            variant="outline"
            onClick={() => {
              setActorText('');
              setActorUserId(null);
              setActorOptions([]);
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>
      <FilterControls filters={filters} onChange={setFilters} />
      <Rows
        state={events.state}
        empty="No organization audit events match these filters."
        onLoadMore={() => void events.loadMore()}
        onRetry={events.retry}
        actorLabel={(id) =>
          id ? (actorDirectory.get(id) ?? shortId(id)) : 'System'
        }
      />
      <ExportPanel scope="organization" filters={exportValues} />
    </div>
  );
}
