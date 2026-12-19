'use client';

import { useId, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type {
  DenySummary,
  OrgMemberSummary,
  OrgProjectSummary,
} from '@lexon/contracts';
import type { MattersApi } from '@/lib/matters-api';
import type { ChatQueryScope } from '@/lib/chat-queries';
import { lifecycleApi } from '@/lib/lifecycle-api';
import { formatDayMonthYear } from '@/lib/date-time';
import { isTenantScopeCurrent } from '@/lib/tenant-queries';
import { BriefcaseIcon, LockIcon, ScaleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';
import { SettingsHeading } from './settings-section';
import {
  DataTable,
  DataTableCard,
  DataToolbar,
  IdentityAvatar,
  IdentityCell,
  NumberCell,
  RowMenu,
  type DataColumn,
} from '@/components/data-views';

/**
 * F6 §10/§16 settings-matters: org owners/admins audit every matter in the
 * workspace — name metadata only, plus a Restricted count and the ethical-wall
 * management dialog. Instructions, member identities, and the caller's role
 * stay off this surface.
 */
export function SettingsMatters({
  client,
  scope,
}: {
  client: MattersApi;
  scope: ChatQueryScope;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const orgName =
    queryClient.getQueryData<{
      readonly organization?: { readonly name?: string };
    }>(['identity'])?.organization?.name ?? 'your organization';
  const [restrictTarget, setRestrictTarget] =
    useState<OrgProjectSummary | null>(null);
  const [holdTarget, setHoldTarget] = useState<OrgProjectSummary | null>(null);
  const [liftTarget, setLiftTarget] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const query = useInfiniteQuery({
    queryKey: ['org-matters', scope.orgId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      client.orgList({
        limit: 50,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const holdsQuery = useQuery({
    queryKey: ['org-matters', scope.orgId, 'legal-holds'],
    queryFn: () => lifecycleApi.legalHolds(scope.orgId),
    retry: false,
  });
  const liftHold = useMutation({
    mutationFn: (legalHoldId: string) =>
      lifecycleApi.liftLegalHold(scope.orgId, legalHoldId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['org-matters', scope.orgId, 'legal-holds'],
      });
    },
  });
  const projectHolds = new Map(
    (holdsQuery.data?.items ?? [])
      .filter((hold) => hold.resourceType === 'project')
      .map((hold) => [hold.resourceId, hold]),
  );
  const menuItems = (item: OrgProjectSummary) => {
    const hold = projectHolds.get(item.id);
    return [
      hold
        ? {
            label: 'Lift legal hold',
            icon: ScaleIcon,
            onSelect: () => setLiftTarget(hold.id),
          }
        : {
            label: 'Set legal hold',
            icon: ScaleIcon,
            onSelect: () => setHoldTarget(item),
          },
      {
        label: 'Restrict access',
        icon: LockIcon,
        onSelect: () => setRestrictTarget(item),
      },
    ];
  };
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const needle = search.trim().toLowerCase();
  const visible = needle
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(needle) ||
          (item.matterNumber ?? '').toLowerCase().includes(needle),
      )
    : items;
  const columns: DataColumn<OrgProjectSummary>[] = [
    {
      key: 'name',
      header: 'Name',
      wrap: true,
      cell: (item) => (
        <span className="flex min-w-0 items-center gap-2">
          <IdentityCell
            name={item.name}
            clamp
            {...(item.matterNumber ? { secondary: item.matterNumber } : {})}
            icon={<BriefcaseIcon className="size-3.5" />}
          />
          {projectHolds.has(item.id) ? <Badge>Legal hold</Badge> : null}
        </span>
      ),
    },
    {
      key: 'practiceArea',
      header: 'Practice area',
      width: '128px',
      wrap: true,
      cell: (item) => item.practiceArea ?? '—',
    },
    {
      key: 'owner',
      header: 'Owner',
      width: '110px',
      muted: true,
      cell: (item) => item.owner.name,
    },
    {
      key: 'members',
      header: 'Members',
      width: '72px',
      numeric: true,
      cell: (item) => <NumberCell value={item.memberCount} />,
    },
    {
      key: 'restricted',
      header: 'Restricted',
      width: '90px',
      numeric: true,
      cell: (item) =>
        item.restrictedCount === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <NumberCell value={item.restrictedCount} />
        ),
    },
    {
      key: 'menu',
      header: 'Actions',
      hideHeader: true,
      width: '48px',
      cell: (item) => <RowMenu items={menuItems(item)} />,
    },
  ];
  if (query.isPending)
    return (
      <div
        role="status"
        aria-label="Loading matters"
        className="flex flex-col gap-2.5"
      >
        {[0, 1, 2, 3].map((row) => (
          <Skeleton key={row} aria-hidden="true" className="h-9 w-full" />
        ))}
      </div>
    );
  if (query.isError)
    return (
      <ErrorState
        layout="list"
        thing="matters"
        onRetry={() => void query.refetch()}
      />
    );
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SettingsHeading
        id={headingId}
        title="Matters"
        description={`Every matter in ${orgName}. You see names only, not chats or instructions.`}
      />
      <DataTableCard
        toolbar={
          <DataToolbar
            query={search}
            onQuery={setSearch}
            onReset={() => setSearch('')}
            hasFilters={false}
            placeholder="Search matters"
          />
        }
      >
        <DataTable
          columns={columns}
          rows={visible}
          getRowId={(item) => item.id}
          mobileRow={(item) => ({
            lead: (
              <IdentityAvatar icon={<BriefcaseIcon className="size-3.5" />} />
            ),
            title: item.name,
            ...(item.matterNumber ? { sub: item.matterNumber } : {}),
            meta: `${item.practiceArea ?? '—'} · ${item.memberCount} members`,
            trailing: <RowMenu items={menuItems(item)} />,
          })}
        />
      </DataTableCard>
      {query.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? (
            <>
              <Spinner aria-hidden="true" />
              <span className="sr-only">Loading more</span>
            </>
          ) : (
            'Load more matters'
          )}
        </Button>
      ) : null}
      {holdTarget ? (
        <LegalHoldDialog
          organizationId={scope.orgId}
          project={holdTarget}
          onClose={() => setHoldTarget(null)}
        />
      ) : null}
      {liftTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !liftHold.isPending) setLiftTarget(null);
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>Lift the matter owner's hold?</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-4">
              <p className="text-[13px] leading-[1.6] text-muted-foreground">
                As an organization owner/admin you may override this hold. The
                override is recorded in the audit log with actor, time, and
                whether a basis note exists — never the note text.
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={liftHold.isPending}
                  onClick={() => setLiftTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  disabled={liftHold.isPending}
                  onClick={() =>
                    liftHold.mutate(liftTarget, {
                      onSuccess: () => setLiftTarget(null),
                    })
                  }
                >
                  {liftHold.isPending ? 'Lifting…' : 'Lift hold'}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {restrictTarget ? (
        <RestrictAccessDialog
          client={client}
          scope={scope}
          project={restrictTarget}
          onClose={() => setRestrictTarget(null)}
        />
      ) : null}
    </section>
  );
}

function LegalHoldDialog({
  organizationId,
  project,
  onClose,
}: {
  organizationId: string;
  project: OrgProjectSummary;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [basisNote, setBasisNote] = useState('');
  const [error, setError] = useState(false);
  const mutation = useMutation({
    mutationFn: () =>
      lifecycleApi.setLegalHold(organizationId, {
        resourceType: 'project',
        resourceId: project.id,
        ...(basisNote ? { basisNote } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['org-matters', organizationId, 'legal-holds'],
      });
      onClose();
    },
    onError: () => setError(true),
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Set legal hold on {project.name}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <p className="text-[13px] leading-[1.6] text-muted-foreground">
            This blocks automatic and manual deletion for the matter and every
            document in it. The matter owner or an organization owner/admin can
            lift the hold; overrides are audited.
          </p>
          <Field>
            <FieldLabel htmlFor="legal-hold-basis">
              Basis note (optional, visible in product)
            </FieldLabel>
            <Input
              id="legal-hold-basis"
              value={basisNote}
              maxLength={500}
              onChange={(event) => setBasisNote(event.target.value)}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              Unable to set legal hold. Check your access and try again.
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending ? 'Setting hold…' : 'Set legal hold'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RestrictAccessDialog({
  client,
  scope,
  project,
  onClose,
}: {
  client: MattersApi;
  scope: ChatQueryScope;
  project: OrgProjectSummary;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const orgName =
    queryClient.getQueryData<{
      readonly organization?: { readonly name?: string };
    }>(['identity'])?.organization?.name ?? 'your organization';
  const denies = useQuery({
    queryKey: ['org-matters', scope.orgId, project.id, 'denies'],
    queryFn: () => client.listDenies(project.id),
    retry: false,
  });
  const invalidate = async () => {
    if (!isTenantScopeCurrent(queryClient, scope)) return;
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['org-matters', scope.orgId],
      }),
      queryClient.invalidateQueries({
        queryKey: ['matters', scope.orgId, project.id],
      }),
    ]);
  };
  const remove = useMutation({
    mutationFn: (userId: string) => client.removeDeny(project.id, userId),
    onSettled: invalidate,
  });
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            Restrict access to {project.name}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <p className="text-muted-foreground text-[13px] leading-[1.6]">
            Restricted members lose access at once and cannot be added back by
            the matter owner. Only owners and admins of {orgName} can lift a
            restriction.
          </p>
          <AddDenyRow
            client={client}
            project={project}
            taken={new Set((denies.data ?? []).map((d) => d.userId))}
            onAdded={invalidate}
          />
          <ul
            className="divide-border flex flex-col divide-y"
            aria-label="Restricted members"
          >
            {(denies.data ?? []).map((deny) => (
              <DenyRow
                key={deny.userId}
                deny={deny}
                disabled={remove.isPending}
                onLift={() => remove.mutate(deny.userId)}
              />
            ))}
          </ul>
          {denies.isPending ? (
            <div
              className="flex flex-col gap-2"
              role="status"
              aria-label="Loading restricted members"
            >
              {[0, 1].map((row) => (
                <Skeleton key={row} aria-hidden="true" className="h-8 w-full" />
              ))}
            </div>
          ) : null}
          {denies.isError ? (
            <ErrorState
              layout="inline"
              thing="the restricted members"
              onRetry={() => void denies.refetch()}
            />
          ) : null}
          {!denies.isPending && !denies.isError && !denies.data?.length ? (
            <p className="text-muted-foreground text-[13px]">
              No one is restricted from this matter.
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DenyRow({
  deny,
  disabled,
  onLift,
}: {
  deny: DenySummary;
  disabled: boolean;
  onLift: () => void;
}) {
  return (
    <li className="flex items-center gap-3 px-1 py-2">
      <span
        aria-hidden="true"
        className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
      >
        {deny.name
          .split(/\s+/)
          .map((word) => word[0] ?? '')
          .slice(0, 2)
          .join('')
          .toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{deny.name}</p>
        <p className="text-muted-foreground text-[13px] md:truncate">
          {deny.setByName
            ? `Restricted by ${deny.setByName} · ${formatDayMonthYear(deny.createdAt)}`
            : 'Access restricted by your organization'}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={onLift}
      >
        Lift
      </Button>
    </li>
  );
}

function AddDenyRow({
  client,
  project,
  taken,
  onAdded,
}: {
  client: MattersApi;
  project: OrgProjectSummary;
  taken: Set<string>;
  onAdded: () => Promise<unknown>;
}) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const results = useQuery({
    queryKey: ['matters', 'member-search', 'deny', project.id, query],
    queryFn: ({ signal }) => client.searchMembers({ q: query }, signal),
    enabled: query.trim().length > 0,
    retry: false,
  });
  const add = useMutation({
    mutationFn: (member: OrgMemberSummary) =>
      client.addDeny(project.id, { userId: member.userId }),
    onSuccess: async () => {
      setQuery('');
      setFailed(false);
      await onAdded();
    },
    onError: () => setFailed(true),
  });
  const candidates = (results.data ?? []).filter((m) => !taken.has(m.userId));
  return (
    <div className="flex flex-col gap-2">
      <Field>
        <FieldLabel htmlFor={inputId} className="sr-only">
          Add members by name or email
        </FieldLabel>
        <Input
          id={inputId}
          value={query}
          placeholder="Add members by name or email"
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </Field>
      {candidates.length && query.trim() && !add.isPending ? (
        <ul
          className="divide-border border-border overflow-hidden rounded-lg border"
          aria-label="Matching members"
        >
          {candidates.slice(0, 5).map((m) => (
            <li key={m.userId}>
              <button
                type="button"
                className="hover:bg-muted flex w-full items-center gap-3 px-3 py-2 text-left"
                onClick={() => {
                  setQuery('');
                  setFailed(false);
                  add.mutate(m);
                }}
              >
                <span
                  aria-hidden="true"
                  className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
                >
                  {m.name
                    .split(/\s+/)
                    .map((word) => word[0] ?? '')
                    .slice(0, 2)
                    .join('')
                    .toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {m.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-[13px]">
                    {m.email}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {failed ? (
        <p role="alert" className="text-destructive text-[13px]">
          The member could not be restricted. Try again.
        </p>
      ) : null}
    </div>
  );
}
