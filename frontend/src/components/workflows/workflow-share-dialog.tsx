'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SearchIcon, XIcon } from 'lucide-react';
import type { WorkflowDetail, WorkflowShare } from '@lexon/contracts';
import type { OrgMemberSummary } from '@lexon/contracts';
import type { WorkflowsApi } from '@/lib/workflows-api';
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

export function WorkflowShareDialog({
  client,
  workflow,
  open,
  onOpenChange,
  onSaved,
  searchMembers,
}: {
  client: WorkflowsApi;
  workflow: WorkflowDetail;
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
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            Share “{workflow.title}”
          </DialogTitle>
        </DialogHeader>
        {open ? (
          <ShareForm
            client={client}
            workflow={workflow}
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
  workflow,
  searchMembers,
  onCancel,
  onSaved,
}: {
  client: WorkflowsApi;
  workflow: WorkflowDetail;
  searchMembers: (
    q: string,
    signal?: AbortSignal,
  ) => Promise<OrgMemberSummary[]>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [visibility, setVisibility] = useState<'private' | 'organization'>(
    workflow.visibility,
  );
  const [shares, setShares] = useState<WorkflowShare[]>([]);
  const [added, setAdded] = useState<Map<string, OrgMemberSummary>>(new Map());
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = useQuery({
    queryKey: ['workflows', workflow.id, 'shares'],
    queryFn: () => client.listShares(workflow.id),
  });
  useEffect(() => {
    if (current.data) {
      setVisibility(current.data.visibility);
      setShares(current.data.shares);
    }
  }, [current.data]);

  const results = useQuery({
    queryKey: ['org-member-search', query],
    queryFn: ({ signal }) => searchMembers(query, signal),
    enabled: visibility === 'organization',
  });

  const candidates = (results.data ?? []).filter(
    (member) => !shares.some((share) => share.userId === member.userId),
  );

  const setRole = (userId: string, role: 'viewer' | 'editor') =>
    setShares((current) =>
      current.map((share) =>
        share.userId === userId ? { ...share, role } : share,
      ),
    );
  const removeShare = (userId: string) =>
    setShares((current) => current.filter((share) => share.userId !== userId));
  const addShare = (member: OrgMemberSummary) => {
    setAdded((current) => new Map(current).set(member.userId, member));
    setShares((current) => [
      ...current,
      {
        userId: member.userId,
        email: member.email,
        displayName: member.name,
        role: 'viewer',
        createdAt: new Date().toISOString(),
      },
    ]);
  };

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.putShares(workflow.id, {
        visibility,
        shares: shares
          .filter((share) => share.role !== 'owner')
          .map((share) => ({
            userId: share.userId,
            role: share.role === 'owner' ? 'viewer' : share.role,
          })),
      });
      onSaved();
    } catch {
      setError('Sharing settings could not be saved. Try again.');
      setBusy(false);
    }
  }

  void added;

  return (
    <div className="flex flex-col gap-4">
      <div
        className="flex flex-col gap-2"
        role="radiogroup"
        aria-label="Visibility"
      >
        {(
          [
            [
              'private',
              'Private',
              'Only you and people you share with can see this workflow.',
            ],
            [
              'organization',
              'Organization',
              'Everyone in the organization can find and run it.',
            ],
          ] as const
        ).map(([value, label, hint]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={visibility === value}
            onClick={() => setVisibility(value)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 text-left outline-none focus-visible:ring-ring/50 focus-visible:ring-3',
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
      {visibility === 'organization' ? (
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
          <ul className="flex flex-col gap-1" data-wf-share-rows>
            {shares.length === 0 ? (
              <li className="text-muted-foreground py-2 text-sm">
                Only organization members can be added.
              </li>
            ) : (
              shares.map((share) => (
                <li
                  key={share.userId}
                  className="flex items-center gap-3 rounded-lg px-1 py-1.5"
                >
                  <div className="bg-muted flex size-8 flex-none items-center justify-center rounded-full text-xs font-medium uppercase">
                    {(share.displayName ?? share.email).slice(0, 2)}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">
                      {share.displayName ?? share.email}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                      {share.email}
                    </span>
                  </div>
                  {share.role === 'owner' ? (
                    <span className="text-muted-foreground text-xs">Owner</span>
                  ) : (
                    <>
                      <select
                        aria-label={`Role for ${share.displayName ?? share.email}`}
                        value={share.role}
                        onChange={(event) =>
                          setRole(
                            share.userId,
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
                        aria-label={`Remove ${share.displayName ?? share.email}`}
                        onClick={() => removeShare(share.userId)}
                        className="text-muted-foreground hover:text-foreground cursor-pointer p-1"
                      >
                        <XIcon className="size-4" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              ))
            )}
          </ul>
        </div>
      ) : null}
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
