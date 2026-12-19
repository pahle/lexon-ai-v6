'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  BrainIcon,
  CopyIcon,
  MessagesSquareIcon,
  PlusIcon,
  TrashIcon,
} from 'lucide-react';
import type { SkillSummary, SkillsApi, SkillScope } from '@/lib/skills-api';
import {
  DataListPage,
  DataStates,
  DataTable,
  DataTableCard,
  DataToolbar,
  IdentityAvatar,
  MutedCell,
  RowMenu,
  useDataViewParams,
  type DataColumn,
  type RowMenuItem,
  ConfirmDialog,
} from '../data-views';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { formatActivityDate } from '@/lib/date-time';
import { ScopeBadge } from '@/components/sharing/scope-badge';
import { skillDisplayName } from './skill-display';
import { NewSkillDialog, type SkillOrgScope } from './new-skill-dialog';

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'built_in', label: 'Built-in' },
  { value: 'organization', label: 'Organization' },
  { value: 'personal', label: 'Personal' },
];
const skillPath = (key: string) => `/skills/${encodeURIComponent(key)}`;

export function SkillsPage({
  client,
  scope,
}: {
  client: SkillsApi;
  scope: SkillOrgScope;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<SkillSummary | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingToggles, setPendingToggles] = useState<Record<string, boolean>>(
    {},
  );
  const [optimisticEnabled, setOptimisticEnabled] = useState<
    Record<string, boolean>
  >({});
  const [preferenceErrors, setPreferenceErrors] = useState<
    Record<string, string | null>
  >({});
  const view = useDataViewParams(['scope']);
  const scopeTab = view.facets.scope?.[0] ?? 'all';
  const list = useQuery({
    queryKey: ['skills', scope.orgId, scopeTab, view.query],
    queryFn: ({ signal }) =>
      client.list(
        {
          ...(scopeTab !== 'all' ? { scope: scopeTab as SkillScope } : {}),
          ...(view.query ? { q: view.query } : {}),
        },
        signal,
      ),
    retry: false,
  });
  const rows = useMemo(() => list.data?.skills ?? [], [list.data]);
  const filtered = Boolean(view.query);
  const state = list.isPending
    ? 'loading'
    : list.isError
      ? 'error'
      : rows.length
        ? 'ready'
        : filtered
          ? 'no-results'
          : 'empty';
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['skills'] });
  };
  const open = (row: SkillSummary) => router.push(skillPath(row.key));
  const run = (row: SkillSummary) =>
    router.push(`/chat/new?skillKey=${encodeURIComponent(row.key)}`);
  const duplicate = async (row: SkillSummary) => {
    try {
      const copy = await client.duplicate(row.key, {
        scope: row.scope === 'organization' ? 'organization' : 'personal',
      });
      await refresh();
      router.push(skillPath(copy.key));
    } catch {
      setActionError('The skill could not be duplicated. Try again.');
    }
  };
  const toggle = async (row: SkillSummary, enabled: boolean) => {
    if (pendingToggles[row.key]) return;
    setPendingToggles((current) => ({ ...current, [row.key]: true }));
    setOptimisticEnabled((current) => ({ ...current, [row.key]: enabled }));
    setPreferenceErrors((current) => ({ ...current, [row.key]: null }));
    try {
      await client.setPreference(row.key, enabled);
      await refresh();
      setOptimisticEnabled((current) => {
        const next = { ...current };
        delete next[row.key];
        return next;
      });
    } catch {
      setOptimisticEnabled((current) => {
        const next = { ...current };
        delete next[row.key];
        return next;
      });
      setPreferenceErrors((current) => ({
        ...current,
        [row.key]: 'Preference not saved. Try again.',
      }));
    } finally {
      setPendingToggles((current) => {
        const next = { ...current };
        delete next[row.key];
        return next;
      });
    }
  };
  const menu = (row: SkillSummary) => (
    <RowMenu
      label={`Actions for ${skillDisplayName(row.name)}`}
      items={[
        {
          label: 'Run in chat',
          icon: MessagesSquareIcon,
          onSelect: () => run(row),
        },
        {
          label: 'Duplicate',
          icon: CopyIcon,
          onSelect: () => void duplicate(row),
        },
        ...(row.canDelete
          ? [
              {
                label: 'Delete skill',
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
  const columns: DataColumn<SkillSummary>[] = [
    {
      key: 'skill',
      header: 'Skill',
      width: '42%',
      wrap: true,
      cell: (s) => (
        <div className="flex min-w-0 items-center gap-2.5 py-1">
          <IdentityAvatar
            shape="person"
            icon={<BrainIcon className="size-3.5" />}
          />
          <span className="flex min-w-0 flex-col leading-[1.3]">
            <b className="line-clamp-2 font-medium whitespace-normal">
              {skillDisplayName(s.name)}
            </b>
            {s.description ? (
              <small className="text-muted-foreground line-clamp-2 text-xs whitespace-normal">
                {s.description}
              </small>
            ) : null}
          </span>
        </div>
      ),
    },
    {
      key: 'scope',
      header: 'Scope',
      cell: (s) => <ScopeBadge kind="skill" scope={s.scope} />,
    },
    {
      key: 'files',
      header: 'Files',
      cell: (s) => <MutedCell>{s.referenceCount}</MutedCell>,
    },
    {
      key: 'updatedAt',
      header: 'Updated',
      cell: (s) => <MutedCell>{formatActivityDate(s.updatedAt)}</MutedCell>,
    },
    {
      key: 'enabled',
      header: 'Enabled',
      width: '112px',
      cell: (s) => {
        const pending = Boolean(pendingToggles[s.key]);
        const error = preferenceErrors[s.key];
        return (
          <span className="flex flex-col gap-0.5">
            <Switch
              aria-label={`Enable ${skillDisplayName(s.name)}`}
              checked={optimisticEnabled[s.key] ?? s.enabled}
              disabled={pending}
              onCheckedChange={(enabled) => void toggle(s, enabled)}
              onClick={(e) => e.stopPropagation()}
            />
            {pending ? (
              <span role="status" className="text-muted-foreground text-[11px]">
                Saving…
              </span>
            ) : error ? (
              <span role="alert" className="text-destructive text-[11px]">
                {error}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'menu',
      header: 'Actions',
      hideHeader: true,
      width: '56px',
      cell: menu,
    },
  ];
  const reset = () => view.set({ query: '', facets: { scope: [] } });
  return (
    <DataListPage
      title="Skills"
      description="Reusable legal expertise Lexon can load when it is relevant. Attach up to four skills to a message, or let Lexon choose from enabled skills."
      action={
        <Button type="button" onClick={() => setCreating(true)}>
          <PlusIcon aria-hidden="true" />
          New skill
        </Button>
      }
      tabs={TABS}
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
            onReset={reset}
            hasFilters={filtered}
            placeholder="Search skills"
          />
        }
      >
        {rows.length && !list.isError ? (
          <DataTable
            columns={columns}
            rows={rows}
            getRowId={(s) => s.key}
            onOpen={open}
            openLabel={(s) => `Open ${skillDisplayName(s.name)}`}
            mobileRow={(s) => ({
              lead: <ScopeBadge kind="skill" scope={s.scope} />,
              title: skillDisplayName(s.name),
              ...(s.description ? { sub: s.description } : {}),
              meta: (
                <MutedCell>
                  {s.referenceCount} files · {formatActivityDate(s.updatedAt)}
                </MutedCell>
              ),
              trailing: menu(s),
            })}
          />
        ) : (
          <>
            <DataTable columns={columns} rows={[]} getRowId={(s) => s.key} />
            <DataStates
              status={state}
              pageSize={5}
              onRetry={() => void list.refetch()}
              onReset={reset}
              query={view.query}
              thing="skills"
              emptyTitle="No skills here yet"
              emptyIcon={BrainIcon}
              emptyText="Duplicate a built-in skill or create your own to make its expertise available in chat."
              emptyAction={
                <Button type="button" onClick={() => setCreating(true)}>
                  <PlusIcon aria-hidden="true" />
                  New skill
                </Button>
              }
            />
          </>
        )}
        {!list.isPending && !list.isError ? (
          <div className="border-border text-muted-foreground flex items-center justify-between border-t px-4 py-2 text-[13px]">
            <span>
              {rows.length} {rows.length === 1 ? 'skill' : 'skills'} loaded
            </span>
            <span>All skills loaded</span>
          </div>
        ) : null}
      </DataTableCard>
      <NewSkillDialog
        client={client}
        scope={scope}
        open={creating}
        onOpenChange={setCreating}
        onCreated={(created) => {
          void refresh();
          router.push(skillPath(created.key));
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete this skill?"
        description={
          deleting
            ? `“${deleting.name}” will be permanently deleted. This cannot be undone.`
            : ''
        }
        confirmLabel="Delete skill"
        icon={TrashIcon}
        destructive
        onConfirm={() => {
          const target = deleting;
          if (!target) return;
          void client
            .remove(target.key)
            .then(async () => {
              setDeleting(null);
              await refresh();
            })
            .catch(() => {
              setActionError('The skill could not be deleted. Try again.');
              setDeleting(null);
            });
        }}
      />
    </DataListPage>
  );
}
