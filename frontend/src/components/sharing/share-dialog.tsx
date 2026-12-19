'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { OrgMemberSummary } from '@lexon/contracts';
import { toast } from 'sonner';
import { createMattersClient } from '@/lib/matters-api';
import { presentError } from '@/lib/errors/present-error';
import {
  isTenantScopeCurrent,
  tenantKey,
  type TenantScope,
} from '@/lib/tenant-queries';
import type { ShareAdapter, ShareRole } from './share-adapter';
import { MemberSearch } from './member-search';
import { SharePeople, SharePersonIdentity } from './share-people';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Label } from '../ui/label';
import { RadioGroup, RadioGroupItem } from '../ui/radio-group';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Spinner } from '../ui/spinner';
import { ErrorState, LoadingState } from '../states';

function staleCopy(error: unknown) {
  const status = (error as { status?: unknown })?.status;
  return status === 404 || status === 409;
}

export function ShareDialog({
  adapter,
  scope,
  open,
  onOpenChange,
  finalFocus,
  searchMembers,
}: {
  adapter: ShareAdapter;
  scope: TenantScope;
  open: boolean;
  onOpenChange(open: boolean): void;
  finalFocus?: RefObject<HTMLElement | null>;
  searchMembers?:
    | ((query: string, signal?: AbortSignal) => Promise<OrgMemberSummary[]>)
    | undefined;
}) {
  const queryClient = useQueryClient();
  const matters = useMemo(() => createMattersClient({ baseUrl: '/api' }), []);
  const [picked, setPicked] = useState<OrgMemberSummary | null>(null);
  const [pickedRole, setPickedRole] = useState<ShareRole>(
    adapter.roles[0] ?? 'viewer',
  );
  const [busy, setBusy] = useState<Record<string, true>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const shareKey = tenantKey(scope, 'share', adapter.noun, adapter.resourceKey);
  const current = useQuery({
    queryKey: shareKey,
    queryFn: ({ signal }) => adapter.list(signal),
    enabled: open,
    retry: false,
  });
  const mutationBusy = Object.keys(busy).length > 0;

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      if (!current.isPending && !current.isError)
        window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (wasOpen.current) {
      wasOpen.current = false;
      finalFocus?.current?.focus();
    }
  }, [current.isError, current.isPending, finalFocus, open]);

  const setBusyKey = (key: string, value: boolean) =>
    setBusy((old) => {
      const next = { ...old };
      if (value) next[key] = true;
      else delete next[key];
      return next;
    });
  const inlineError = (error: unknown, operation: string) =>
    staleCopy(error)
      ? 'This sharing state changed. The list has been refreshed.'
      : presentError({
          error,
          context: 'inline',
          area: 'sharing',
          operation,
        }).body;
  async function mutate(
    key: string,
    rowId: string,
    operation: string,
    action: () => Promise<void>,
  ) {
    if (busy[key]) return;
    setBusyKey(key, true);
    setErrors((old) => {
      const next = { ...old };
      delete next[rowId];
      delete next.add;
      delete next.shares;
      return next;
    });
    const scopeCurrent = () => isTenantScopeCurrent(queryClient, scope);
    try {
      await action();
      if (!scopeCurrent()) return;
      await current.refetch();
      toast.success('Sharing updated.');
    } catch (error) {
      if (!scopeCurrent()) return;
      const copy = inlineError(error, operation);
      const stale = staleCopy(error);
      if (stale) await current.refetch();
      setErrors((old) => ({ ...old, [stale ? 'shares' : rowId]: copy }));
    } finally {
      setBusyKey(key, false);
    }
  }

  const grants = current.data?.grants ?? [];
  const excluded = new Set([
    ...grants.map((row) => row.userId),
    ...(adapter.owner ? [adapter.owner.userId] : []),
    ...(picked ? [picked.userId] : []),
  ]);
  const visibility = current.data?.visibility;
  const requestClose = (next: boolean) => {
    if (!next && mutationBusy) return;
    onOpenChange(next);
  };
  async function addPicked() {
    if (!picked || busy.add) return;
    const member = picked;
    const role = adapter.roles.length > 0 ? pickedRole : null;
    await mutate('add', 'add', 'add', async () => {
      await adapter.add(member.userId, role);
      setPicked(null);
    });
  }

  return (
    <Dialog open={open} onOpenChange={requestClose}>
      <DialogContent showCloseButton={false} className="md:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            {adapter.title}
          </DialogTitle>
          <DialogDescription>{adapter.explanation}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {visibility ? (
            <RadioGroup
              aria-label="Visibility"
              value={visibility.value}
              onValueChange={(value) => {
                if (!adapter.setVisibility || busy.visibility) return;
                void mutate(
                  'visibility',
                  'visibility',
                  'change visibility',
                  () =>
                    adapter.setVisibility!(value as 'private' | 'organization'),
                );
              }}
              className="flex flex-col gap-2"
            >
              {(
                [
                  [
                    'private',
                    'Private',
                    `Only you and people you share with can access this ${adapter.noun}.`,
                  ],
                  [
                    'organization',
                    'Organization',
                    `Everyone in the organization can access this ${adapter.noun}.`,
                  ],
                ] as const
              ).map(([value, label, hint]) => {
                const disabled =
                  mutationBusy ||
                  (value === 'organization' &&
                    Boolean(visibility.organizationDisabledReason));
                return (
                  <Label
                    key={value}
                    data-disabled={disabled || undefined}
                    className="border-input has-data-checked:border-foreground/40 has-data-checked:bg-accent/40 has-[:focus-visible]:ring-ring/50 relative flex cursor-pointer flex-col gap-0.5 rounded-[12px] border px-3.5 py-2.5 has-[:focus-visible]:ring-3 data-disabled:cursor-not-allowed data-disabled:opacity-50"
                  >
                    <RadioGroupItem
                      value={value}
                      aria-label={label}
                      disabled={disabled}
                      className="absolute inset-0 size-full opacity-0 after:hidden"
                    />
                    <span className="text-sm font-medium">{label}</span>
                    <span className="text-muted-foreground text-xs">
                      {hint}
                    </span>
                  </Label>
                );
              })}
            </RadioGroup>
          ) : null}
          {visibility?.organizationDisabledReason ? (
            <p className="text-muted-foreground text-xs">
              {visibility.organizationDisabledReason}
            </p>
          ) : null}
          {errors.visibility ? (
            <p role="alert" className="text-destructive text-sm">
              {errors.visibility}
            </p>
          ) : null}
          {current.isPending ? (
            <LoadingState
              layout="list"
              label="Loading people with access"
              rows={2}
            />
          ) : current.isError ? (
            <ErrorState
              layout="list"
              thing="people with access"
              error={current.error}
              onRetry={() => void current.refetch()}
            />
          ) : (
            <>
              <MemberSearch
                scope={scope}
                query=""
                inputRef={inputRef}
                onQueryChange={() => undefined}
                searchMembers={
                  searchMembers ??
                  ((query, signal) =>
                    matters.searchMembers({ q: query }, signal))
                }
                excludeUserIds={excluded}
                disabled={mutationBusy}
                onPick={setPicked}
              />
              {picked ? (
                <div
                  className="border-border flex items-center gap-2 rounded-lg border p-2"
                  data-add-row
                >
                  <SharePersonIdentity
                    person={{
                      userId: picked.userId,
                      name: picked.name,
                      email: picked.email,
                    }}
                  />
                  {adapter.roles.length > 0 ? (
                    <Select
                      value={pickedRole}
                      disabled={busy.add}
                      onValueChange={(value) =>
                        setPickedRole(value as ShareRole)
                      }
                    >
                      <SelectTrigger
                        aria-label={`Role for ${picked.name}`}
                        className="h-8"
                      >
                        <SelectValue>
                          {pickedRole === 'editor' ? 'Editor' : 'Viewer'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {adapter.roles.map((role) => (
                            <SelectItem key={role} value={role}>
                              {role === 'editor' ? 'Editor' : 'Viewer'}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    className="w-28"
                    disabled={busy.add}
                    onClick={() => void addPicked()}
                  >
                    {busy.add ? (
                      <>
                        <Spinner aria-hidden="true" className="size-3.5" />{' '}
                        Adding…
                      </>
                    ) : (
                      'Add'
                    )}
                  </Button>
                </div>
              ) : null}
              {errors.add ? (
                <p role="alert" className="text-destructive text-sm">
                  {errors.add}
                </p>
              ) : null}
              {errors.shares ? (
                <p role="alert" className="text-destructive text-sm">
                  {errors.shares}
                </p>
              ) : null}
              <SharePeople
                owner={adapter.owner}
                grants={grants}
                roles={adapter.roles}
                busy={(key) => Boolean(busy[key])}
                errors={errors}
                onRole={(userId, role) => {
                  if (!adapter.setRole) return;
                  void mutate(`role:${userId}`, userId, 'change role', () =>
                    adapter.setRole!(userId, role),
                  );
                }}
                onRemove={(userId) =>
                  void mutate(`remove:${userId}`, userId, 'remove access', () =>
                    adapter.remove(userId),
                  )
                }
              />
            </>
          )}
          <p className="text-muted-foreground text-xs">
            Sharing stays inside this organization. Changes take effect
            immediately.
          </p>
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              disabled={mutationBusy}
              onClick={() => requestClose(false)}
            >
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
