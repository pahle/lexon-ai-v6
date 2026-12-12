'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as contracts from '@lexon/contracts';
import { usageAuditApi } from '@/lib/usage-audit-api';
import { Button, buttonVariants } from '../ui/button';
import { cn } from '@/lib/utils';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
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

const eventLabels: Record<string, string> = {
  'identity.sign_in_succeeded.v1': 'Signed in',
  'identity.sign_in_failed.v1': 'Sign-in failed',
  'organization.created.v1': 'Organization created',
  'organization.quota_changed.v1': 'Quota budget changed',
  'organization.quota_admission.v1': 'Quota admission checked',
  'chat.run_started.v1': 'AI run started',
  'chat.run_finished.v1': 'AI run finished',
  'chat.created.v1': 'Chat created',
  'chat.message_sent.v1': 'Message sent',
  'document.viewed.v1': 'Document viewed',
  'document.downloaded.v1': 'Document downloaded',
  'document.uploaded.v1': 'Document uploaded',
  'memory.item_created.v1': 'Memory item created',
  'memory.item_updated.v1': 'Memory item updated',
  'memory.item_deleted.v1': 'Memory item deleted',
  'workflow.shared.v1': 'Workflow shared',
  'audit.export_requested.v1': 'Export requested',
  'audit.export_finished.v1': 'Export finished',
  'audit.export_downloaded.v1': 'Export downloaded',
};
function eventLabel(type: string) {
  const explicit = eventLabels[type];
  if (explicit) return explicit;
  const words = type
    .replace(/\.v\d+$/u, '')
    .split(/[._]/u)
    .filter(Boolean)
    .slice(1);
  if (!words.length) return type;
  const sentence = words.join(' ');
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
function compactId(value: unknown) {
  return typeof value === 'string' && value.length > 8
    ? `${value.slice(0, 4)}…${value.slice(-2)}`
    : String(value);
}
function metadataSummary(
  type: string,
  metadata: Record<string, unknown>,
): string {
  if (
    type === 'organization.quota_changed.v1' &&
    typeof metadata.previousLimit === 'string' &&
    typeof metadata.newLimit === 'string'
  )
    return `monthly limit ${metadata.previousLimit} → ${metadata.newLimit} credits`;
  const parts: string[] = [];
  const idKeys: Record<string, string> = {
    runId: 'run',
    documentId: 'document',
    versionId: 'version',
    memoryId: 'memory',
    workflowId: 'workflow',
    exportId: 'export',
    sessionId: 'session',
    matterId: 'matter',
    projectId: 'matter',
    memberId: 'member',
  };
  for (const [key, label] of Object.entries(idKeys)) {
    const value = metadata[key];
    if (typeof value === 'string' && value)
      parts.push(`${label} ${compactId(value)}`);
  }
  if (typeof metadata.modelId === 'string' && metadata.modelId)
    parts.push(`model ${metadata.modelId}`);
  if (
    typeof metadata.version === 'number' ||
    typeof metadata.version === 'string'
  )
    parts.push(`version ${metadata.version}`);
  if (typeof metadata.scope === 'string' && metadata.scope)
    parts.push(
      metadata.scope === 'personal' ? 'personal activity' : metadata.scope,
    );
  if (parts.length) return parts.slice(0, 3).join(' · ');
  const primitive = Object.entries(metadata)
    .filter(([, value]) =>
      ['string', 'number', 'boolean'].includes(typeof value),
    )
    .slice(0, 3)
    .map(([key, value]) => `${key} ${String(value)}`);
  return primitive.length ? primitive.join(' · ') : 'No additional metadata';
}
function auditTime(value: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value));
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
      <div className="rounded-lg border border-dashed p-8 text-center">
        <p className="font-medium">{empty}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Try a wider date range or clear the event filter.
        </p>
      </div>
    );
  return (
    <>
      <div className="divide-y overflow-hidden rounded-lg border">
        {state.items.map((row) => {
          const actor = actorLabel(row.actorUserId);
          return (
            <div
              key={row.eventId}
              className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 text-sm max-md:grid-cols-1 max-md:items-start"
            >
              <time className="text-xs whitespace-nowrap text-muted-foreground">
                {auditTime(row.occurredAt)}
              </time>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{eventLabel(row.type)}</span>
                  {row.outcome !== 'success' ? (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs text-destructive">
                      {row.outcome}
                    </span>
                  ) : null}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {metadataSummary(row.type, row.metadata)}
                </div>
              </div>
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] font-medium">
                  {actorInitials(actor) || 'SY'}
                </span>
                <span>{actor}</span>
              </span>
            </div>
          );
        })}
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
  const latest = jobs.find((job) => job.scope === scope);
  const noun =
    scope === 'personal' ? 'Personal activity' : 'Organization audit';
  const request = async () => {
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
  };
  const state = latest?.status;
  const title =
    state === 'completed'
      ? `${noun} export is ready`
      : state === 'queued' || state === 'running'
        ? `${noun} export ${state}`
        : `Export ${noun.toLowerCase()}`;
  const body =
    state === 'completed'
      ? `${(latest?.rowCount ?? 0).toLocaleString()} rows${
          latest?.expiresAt
            ? ` · expires ${new Date(latest.expiresAt).toLocaleTimeString()}`
            : ''
        }. Downloading is recorded in the audit log.`
      : state === 'queued' || state === 'running'
        ? `The CSV is generated asynchronously. You will download it here while the 15-minute authenticated link is valid. Status: ${state}.`
        : state === 'failed'
          ? 'The export failed before completion. You can request it again.'
          : state === 'expired'
            ? 'The authenticated download window expired. You can request a fresh export.'
            : 'Exports are prepared in the background, contain ids and metadata only, and expire 15 minutes after completion.';
  return (
    <section className="rounded-lg border p-4">
      <div
        className={cn(
          'flex items-start justify-between gap-3',
          state === 'completed' && 'max-sm:flex-col',
        )}
      >
        <div className="min-w-0">
          <h3 className="font-medium">{title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{body}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {state === 'completed' ? (
            <a
              className={cn(buttonVariants({ size: 'sm' }))}
              href={`/api/audit/exports/${latest?.exportId}/download`}
            >
              Download CSV
            </a>
          ) : null}
          {state !== 'queued' && state !== 'running' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={request}
            >
              Request CSV export
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          The export request could not be completed.
        </p>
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
export function ActivitySettings({
  currentUser,
}: {
  currentUser?: { id: string; name: string } | undefined;
}) {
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
          Your audit events across every organization you belong to. Entries
          contain ids and operational metadata only.
        </p>
      </header>
      <FilterControls filters={filters} onChange={setFilters} />
      <Rows
        state={events.state}
        empty="No activity matches these filters."
        onLoadMore={() => void events.loadMore()}
        onRetry={events.retry}
        actorLabel={(id) =>
          id && currentUser?.id === id ? currentUser.name : shortId(id)
        }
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
  const [actorMenuOpen, setActorMenuOpen] = useState(false);
  const [actorOptions, setActorOptions] = useState<contracts.AuditActor[]>([]);
  const [actorDirectory, setActorDirectory] = useState<
    ReadonlyMap<string, contracts.AuditActor>
  >(new Map());
  const actorPickerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    usageAuditApi.actors(organizationId, '').then(
      (page) => {
        if (active)
          setActorDirectory(
            new Map(page.items.map((actor) => [actor.userId, actor])),
          );
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [organizationId]);
  useEffect(() => {
    if (!actorMenuOpen) return;
    const close = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        !actorPickerRef.current?.contains(event.target)
      )
        setActorMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [actorMenuOpen]);
  useEffect(() => {
    const q = actorText.trim();
    if (!q || !actorMenuOpen) {
      setActorOptions([]);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      usageAuditApi.actors(organizationId, q).then(
        (page) => {
          if (!active) return;
          setActorOptions(page.items);
          setActorDirectory((current) => {
            const next = new Map(current);
            for (const actor of page.items) next.set(actor.userId, actor);
            return next;
          });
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
  }, [actorText, actorMenuOpen, organizationId]);
  const directoryActors = useMemo(
    () => [...actorDirectory.values()],
    [actorDirectory],
  );
  const visibleActors = actorText.trim() ? actorOptions : directoryActors;
  const selectedActor = actorUserId
    ? actorDirectory.get(actorUserId)
    : undefined;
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
          Organization activity visible to owners and admins. The log is
          append-only and never stores document text, prompts, or message
          content.
        </p>
      </header>
      <div ref={actorPickerRef} className="relative w-fit">
        <button
          type="button"
          aria-label={`Actor filter: ${selectedActor?.name ?? 'All actors'}`}
          aria-haspopup="listbox"
          aria-expanded={actorMenuOpen}
          className="flex h-9 min-w-44 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]"
          onClick={() => {
            setActorText('');
            setActorMenuOpen((open) => !open);
          }}
        >
          <span className="truncate">
            {selectedActor?.name ?? 'All actors'}
          </span>
          <ChevronDownIcon aria-hidden="true" className="size-3.5" />
        </button>
        {actorMenuOpen ? (
          <div
            className="absolute top-full z-10 mt-1 w-64 rounded-md border bg-popover p-1 shadow-md"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setActorMenuOpen(false);
            }}
          >
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              Actors in this organization
            </div>
            <div className="p-1">
              <Input
                autoFocus
                value={actorText}
                onChange={(event) => setActorText(event.target.value)}
                placeholder="Search actors"
                aria-label="Search actors"
                className="h-8"
              />
            </div>
            <div role="listbox" aria-label="Organization actors">
              <button
                type="button"
                role="option"
                aria-selected={actorUserId === null}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  setActorUserId(null);
                  setActorText('');
                  setActorOptions([]);
                  setActorMenuOpen(false);
                }}
              >
                <span className="flex size-4 items-center justify-center">
                  {actorUserId === null ? (
                    <CheckIcon aria-hidden="true" className="size-3.5" />
                  ) : null}
                </span>
                All actors
              </button>
              {visibleActors.map((actor) => (
                <button
                  key={actor.userId}
                  type="button"
                  role="option"
                  aria-selected={actor.userId === actorUserId}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    setActorUserId(actor.userId);
                    setActorText('');
                    setActorOptions([]);
                    setActorMenuOpen(false);
                  }}
                >
                  <span className="flex size-4 items-center justify-center">
                    {actor.userId === actorUserId ? (
                      <CheckIcon aria-hidden="true" className="size-3.5" />
                    ) : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{actor.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {actor.email}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            {visibleActors.length === 0 ? (
              <p className="px-2 py-2 text-sm text-muted-foreground">
                No actors match this search.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      <FilterControls filters={filters} onChange={setFilters} />
      <Rows
        state={events.state}
        empty="No organization audit events match these filters."
        onLoadMore={() => void events.loadMore()}
        onRetry={events.retry}
        actorLabel={(id) =>
          id ? (actorDirectory.get(id)?.name ?? shortId(id)) : 'System'
        }
      />
      <ExportPanel scope="organization" filters={exportValues} />
    </div>
  );
}
