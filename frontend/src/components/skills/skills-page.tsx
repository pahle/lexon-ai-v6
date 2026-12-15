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
  IdentityCell,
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
import { SkillScopeBadge } from './skill-scope-badge';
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
    try {
      await client.setPreference(row.key, enabled);
      await refresh();
    } catch {
      setActionError('The skill preference could not be saved. Try again.');
    }
  };
  const menu = (row: SkillSummary) => (
    <RowMenu
      label={`Actions for ${row.name}`}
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
      cell: (s) => (
        <IdentityCell
          name={s.name}
          {...(s.description ? { secondary: s.description } : {})}
          icon={<BrainIcon className="size-3.5" />}
        />
      ),
    },
    {
      key: 'scope',
      header: 'Scope',
      cell: (s) => <SkillScopeBadge scope={s.scope} />,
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
      cell: (s) => (
        <Switch
          aria-label={`Enable ${s.name}`}
          checked={s.enabled}
          onCheckedChange={(enabled) => void toggle(s, enabled)}
          onClick={(e) => e.stopPropagation()}
        />
      ),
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
            openLabel={(s) => `Open ${s.name}`}
            mobileRow={(s) => ({
              lead: <SkillScopeBadge scope={s.scope} />,
              title: s.name,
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
