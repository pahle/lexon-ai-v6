'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchIcon, XIcon } from 'lucide-react';
import type { OrgMemberSummary } from '@lexon/contracts';
import type { SkillDetail, SkillsApi } from '@/lib/skills-api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { cn } from '@/lib/utils';

type Row = {
  readonly userId: string;
  readonly role: 'viewer' | 'editor' | 'owner';
  readonly name?: string;
  readonly email?: string;
};

export function SkillShareDialog({
  client,
  skill,
  open,
  onOpenChange,
  onSaved,
  searchMembers,
}: {
  client: SkillsApi;
  skill: SkillDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  searchMembers: (
    q: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} data-sk-share>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            Share “{skill.name}”
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <ShareForm
            client={client}
            skill={skill}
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

function ShareForm({
  client,
  skill,
  searchMembers,
  onCancel,
  onSaved,
}: {
  client: SkillsApi;
  skill: SkillDetail;
  searchMembers: (
    q: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [visibility, setVisibility] = useState(skill.visibility);
  const [rows, setRows] = useState<Row[]>(skill.shares);
  const [original, setOriginal] = useState<Row[]>(skill.shares);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useQuery({
    queryKey: ['skills', skill.key, 'shares'],
    queryFn: () => client.listShares(skill.key),
  });
  useEffect(() => {
    if (!current.data) return;
    setOriginal(current.data.shares);
    setRows((rows) =>
      current.data.shares.map((share) => {
        const known = rows.find((row) => row.userId === share.userId);
        return { ...share, ...known };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialize local edit rows from the server snapshot only
  }, [current.data]);
  const results = useQuery({
    queryKey: ['org-member-search', query],
    queryFn: ({ signal }) => searchMembers(query, signal),
  });
  const candidates = (results.data ?? []).filter(
    (member) => !rows.some((row) => row.userId === member.userId),
  );
  const setRole = (userId: string, role: 'viewer' | 'editor') =>
    setRows((current) =>
      current.map((row) => (row.userId === userId ? { ...row, role } : row)),
    );
  const addShare = (member: OrgMemberSummary) => {
    setRows((current) => [
      ...current,
      {
        userId: member.userId,
        role: 'viewer',
        name: member.name,
        email: member.email,
      },
    ]);
    setQuery('');
  };
  const removeShare = (userId: string) =>
    setRows((current) => current.filter((row) => row.userId !== userId));
  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (visibility !== skill.visibility)
        await client.update(skill.key, { visibility });
      const before = new Map(original.map((row) => [row.userId, row.role]));
      const after = new Map(rows.map((row) => [row.userId, row.role]));
      for (const [userId, role] of after)
        if (!before.has(userId) || before.get(userId) !== role)
          await client.putShare(skill.key, { userId, role });
      for (const userId of before.keys())
        if (!after.has(userId)) await client.deleteShare(skill.key, userId);
      onSaved();
    } catch {
      setError('Sharing settings could not be saved. Try again.');
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex flex-col gap-2"
        role="radiogroup"
        aria-label="Visibility"
      >
        {(
          [
            ['private', 'Private', 'Only you and people explicitly shared.'],
            [
              'organization',
              'Organization',
              'Everyone in the organization can view and enable this skill.',
            ],
          ] as const
        ).map(([value, label, hint]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={visibility === value}
            disabled={value === 'organization' && skill.scope === 'personal'}
            onClick={() => setVisibility(value)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 text-left outline-none focus-visible:ring-ring/50 focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50',
              visibility === value
                ? 'border-foreground/40 bg-accent/40'
                : 'border-input',
            )}
          >
            <span className="text-sm font-medium">{label}</span>
            <span className="text-muted-foreground text-xs">{hint}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">People</h3>
        <ul className="flex flex-col gap-1" data-sk-share-rows>
          {rows.length === 0 ? (
            <li className="text-muted-foreground py-2 text-sm">
              Only organization members can be added.
            </li>
          ) : (
            rows.map((row) => {
              const label = row.name ?? row.email ?? row.userId;
              return (
                <li
                  key={row.userId}
                  className="flex items-center gap-3 rounded-lg px-1 py-1.5"
                >
                  <div className="bg-muted flex size-8 flex-none items-center justify-center rounded-full text-xs font-medium uppercase">
                    {label.slice(0, 2)}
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
                    <span className="text-muted-foreground text-xs">Owner</span>
                  ) : (
                    <>
                      <select
                        aria-label={`Role for ${label}`}
                        value={row.role}
                        onChange={(event) =>
                          setRole(
                            row.userId,
                            event.target.value as 'viewer' | 'editor',
                          )
                        }
                        className="border-input h-8 rounded-md border bg-transparent px-2 text-sm"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                      </select>
                      <button
                        type="button"
                        aria-label={`Remove ${label}`}
                        onClick={() => removeShare(row.userId)}
                        className="text-muted-foreground hover:text-foreground cursor-pointer p-1"
                      >
                        <XIcon className="size-4" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              );
            })
          )}
        </ul>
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
        {query.trim() && candidates.length > 0 ? (
          <ul className="border-border divide-border max-h-36 divide-y overflow-y-auto rounded-lg border">
            {candidates.slice(0, 6).map((member) => (
              <li key={member.userId}>
                <button
                  type="button"
                  onClick={() => addShare(member)}
                  className="hover:bg-accent/50 flex w-full cursor-pointer flex-col px-3 py-2 text-left"
                >
                  <span className="text-sm font-medium">{member.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {member.email}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="text-muted-foreground text-xs">
          Only members of the organization can be added. Revocation takes effect
          immediately, including for future tool loads.
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save sharing'}
        </Button>
      </DialogFooter>
    </div>
  );
}
