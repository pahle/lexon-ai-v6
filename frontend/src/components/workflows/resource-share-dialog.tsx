'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchIcon, XIcon } from 'lucide-react';
import type { OrgMemberSummary } from '@lexon/contracts';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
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
import { Skeleton } from '../ui/skeleton';
import { ErrorState } from '../states';

export type ResourceShareRole = 'viewer' | 'editor' | 'owner';
export type ResourceShareRow = {
  readonly userId: string;
  readonly role: ResourceShareRole;
  readonly email?: string | undefined;
  readonly displayName?: string | undefined;
};
export type ResourceVisibility = 'private' | 'organization';

const ROLES = [
  { value: 'viewer', label: 'Viewer' },
  { value: 'editor', label: 'Editor' },
] as const;

const initials = (name: string) =>
  name
    .split(/\s+|@/)
    .map((word) => word[0] ?? '')
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

export function ResourceShareDialog({
  orgId,
  resourceKey,
  title,
  noun,
  initialVisibility,
  organizationDisabled,
  loadShares,
  saveShares,
  searchMembers,
  open,
  onOpenChange,
  onSaved,
}: {
  orgId: string;
  resourceKey: string;
  title: string;
  noun: 'workflow' | 'skill';
  initialVisibility: ResourceVisibility;
  organizationDisabled?: boolean;
  loadShares: () => Promise<{
    visibility: ResourceVisibility;
    shares: ResourceShareRow[];
  }>;
  saveShares: (
    visibility: ResourceVisibility,
    rows: ResourceShareRow[],
  ) => Promise<void>;
  searchMembers: (
    q: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            Share “{title}”
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <ResourceShareForm
            orgId={orgId}
            resourceKey={resourceKey}
            noun={noun}
            initialVisibility={initialVisibility}
            organizationDisabled={organizationDisabled ?? false}
            loadShares={loadShares}
            saveShares={saveShares}
            searchMembers={searchMembers}
            onCancel={() => onOpenChange(false)}
            onSaved={() => {
              onSaved();
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ResourceShareForm({
  orgId,
  resourceKey,
  noun,
  initialVisibility,
  organizationDisabled,
  loadShares,
  saveShares,
  searchMembers,
  onCancel,
  onSaved,
}: Omit<
  Parameters<typeof ResourceShareDialog>[0],
  'title' | 'open' | 'onOpenChange' | 'onSaved' | 'organizationDisabled'
> & {
  organizationDisabled: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [visibility, setVisibility] =
    useState<ResourceVisibility>(initialVisibility);
  const [rows, setRows] = useState<ResourceShareRow[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = useQuery({
    queryKey: ['resource-shares', orgId, noun, resourceKey],
    queryFn: loadShares,
    retry: false,
  });
  useEffect(() => {
    if (!current.data) return;
    setVisibility(current.data.visibility);
    setRows(current.data.shares);
  }, [current.data]);

  const results = useQuery({
    queryKey: ['org-member-search', orgId, query],
    queryFn: ({ signal }) => searchMembers(query, signal),
    enabled: Boolean(query.trim()),
    retry: false,
  });
  const candidates = (results.data ?? []).filter(
    (member) => !rows.some((row) => row.userId === member.userId),
  );

  const setRole = (userId: string, role: 'viewer' | 'editor') =>
    setRows((current) =>
      current.map((row) => (row.userId === userId ? { ...row, role } : row)),
    );
  const removeShare = (userId: string) =>
    setRows((current) => current.filter((row) => row.userId !== userId));
  const addShare = (member: OrgMemberSummary) => {
    setRows((current) => [
      ...current,
      {
        userId: member.userId,
        email: member.email,
        displayName: member.name,
        role: 'viewer',
      },
    ]);
    setQuery('');
  };

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveShares(visibility, rows);
      onSaved();
    } catch {
      setError('Sharing settings could not be saved. Try again.');
      setBusy(false);
    }
  }

  const visibilityChoices = [
    [
      'private',
      'Private',
      `Only you and people you share with can see this ${noun}.`,
    ],
    [
      'organization',
      'Organization',
      `Everyone in the organization can find and use this ${noun}.`,
    ],
  ] as const;

  return (
    <div className="flex flex-col gap-4">
      <RadioGroup
        aria-label="Visibility"
        value={visibility}
        onValueChange={(value) => setVisibility(value as ResourceVisibility)}
        className="flex flex-col gap-2"
      >
        {visibilityChoices.map(([value, label, hint]) => {
          const disabled = value === 'organization' && organizationDisabled;
          return (
            <Label
              key={value}
              data-disabled={disabled || undefined}
              className="border-input has-data-checked:border-foreground/40 has-data-checked:bg-accent/40 has-[:focus-visible]:ring-ring/50 relative flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 has-[:focus-visible]:ring-3 data-disabled:cursor-not-allowed data-disabled:opacity-50"
            >
              <RadioGroupItem
                value={value}
                aria-label={label}
                disabled={disabled}
                className="absolute inset-0 size-full opacity-0 after:hidden"
              />
              <span className="text-sm font-medium">{label}</span>
              <span className="text-muted-foreground text-xs">{hint}</span>
            </Label>
          );
        })}
      </RadioGroup>
      {organizationDisabled ? (
        <p className="text-muted-foreground text-xs">
          Personal skills cannot be visible to everyone in the organization. You
          can still add individual members, or duplicate the skill to the
          organization for team-wide use.
        </p>
      ) : null}
      {current.isPending ? (
        <div
          role="status"
          aria-label="Loading sharing settings"
          className="flex flex-col gap-2"
        >
          {[0, 1].map((row) => (
            <Skeleton key={row} aria-hidden="true" className="h-8 w-full" />
          ))}
        </div>
      ) : current.isError ? (
        <ErrorState
          layout="list"
          thing="sharing settings"
          onRetry={() => void current.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="text-muted-foreground absolute top-2.5 left-3 size-4"
            />
            <Input
              aria-label="Add people"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Add people by name or email"
              className="pl-9"
            />
          </div>
          {query.trim() && results.isPending ? (
            <p role="status" className="text-muted-foreground px-1 text-sm">
              Searching members…
            </p>
          ) : null}
          {query.trim() && results.isError ? (
            <ErrorState
              layout="list"
              thing="organization members"
              onRetry={() => void results.refetch()}
            />
          ) : null}
          {query.trim() && candidates.length > 0 ? (
            <ul className="border-border divide-border max-h-36 divide-y overflow-y-auto rounded-lg border">
              {candidates.slice(0, 6).map((member) => (
                <li key={member.userId}>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => addShare(member)}
                    className="h-auto w-full flex-col items-start rounded-none px-3 py-2 text-left"
                  >
                    <span className="text-sm font-medium">{member.name}</span>
                    <span className="text-muted-foreground text-xs">
                      {member.email}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <ul className="flex flex-col gap-1" data-share-rows>
            {rows.length === 0 ? (
              <li className="text-muted-foreground py-2 text-sm">
                Only organization members can be added.
              </li>
            ) : (
              rows.map((row) => {
                const label = row.displayName ?? row.email ?? row.userId;
                return (
                  <li
                    key={row.userId}
                    className="flex items-center gap-3 rounded-lg px-1 py-1.5"
                  >
                    <div className="bg-muted text-muted-foreground flex size-8 flex-none items-center justify-center rounded-full text-xs font-medium uppercase">
                      {initials(label)}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">
                        {label}
                      </span>
                      <span className="text-muted-foreground truncate text-xs">
                        {row.email ?? row.userId}
                      </span>
                    </div>
                    {row.role === 'owner' ? (
                      <span className="text-muted-foreground text-xs">
                        Owner
                      </span>
                    ) : (
                      <>
                        <Select
                          value={row.role}
                          onValueChange={(value) =>
                            setRole(row.userId, value as 'viewer' | 'editor')
                          }
                        >
                          <SelectTrigger
                            aria-label={`Role for ${label}`}
                            className="data-[size=default]:h-[30px] gap-1 rounded-lg px-2.5 text-[13px] font-medium [&>svg]:size-3.5!"
                          >
                            <SelectValue>
                              {row.role === 'editor' ? 'Editor' : 'Viewer'}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {ROLES.map((role) => (
                                <SelectItem key={role.value} value={role.value}>
                                  {role.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${label}`}
                          onClick={() => removeShare(row.userId)}
                          className="text-muted-foreground size-8"
                        >
                          <XIcon className="size-4" aria-hidden="true" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })
            )}
          </ul>
          <p className="text-muted-foreground text-xs">
            Only members of the organization can be added. Revocation takes
            effect immediately, including for future tool loads.
          </p>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={busy || current.isPending || current.isError}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save sharing'}
        </Button>
      </DialogFooter>
    </div>
  );
}
