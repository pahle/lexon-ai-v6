'use client';

import { useEffect, useState } from 'react';
import { UserPlusIcon, XIcon } from 'lucide-react';
import type { TabularShare } from '@lexon/contracts';
import type { TabularApi } from '../../lib/tabular-api';
import { Button } from '../ui/button';

export interface ShareMember {
  userId: string;
  displayName: string;
  email: string;
}

const ROLE_LABEL = { viewer: 'Viewer', editor: 'Editor' } as const;

export function TabularShareDialog({
  client,
  reviewId,
  reviewName,
  members,
  onClose,
}: {
  client: TabularApi;
  reviewId: string;
  reviewName: string;
  members?: ShareMember[];
  onClose: () => void;
}) {
  const [shares, setShares] = useState<TabularShare[] | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'viewer' | 'editor'>('viewer');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void client.listShares(reviewId).then((items) => {
      if (!cancelled) setShares(items);
    });
    return () => {
      cancelled = true;
    };
  }, [client, reviewId]);

  const shareByEmail = async () => {
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) return;
    const member = members?.find(
      (entry) => entry.email.toLowerCase() === trimmed,
    );
    if (!member) {
      setError('This person is not a member of this organization.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await client.grantShare(reviewId, {
        userId: member.userId,
        role,
      });
      setShares((current) => [
        ...(current ?? []).filter((entry) => entry.userId !== created.userId),
        created,
      ]);
      setEmail('');
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'The share could not be added.',
      );
    } finally {
      setBusy(false);
    }
  };

  const removeShare = async (userId: string) => {
    try {
      await client.removeShare(reviewId, userId);
      setShares((current) =>
        (current ?? []).filter((entry) => entry.userId !== userId),
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'The share could not be removed.',
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tabular-share-title"
      className="border-border bg-background fixed top-1/2 left-1/2 z-50 flex w-[min(520px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-5 shadow-lg"
    >
      <button
        type="button"
        aria-label="Close share dialog"
        onClick={onClose}
        className="hover:bg-muted focus-visible:ring-ring/50 absolute top-3 right-3 inline-flex size-7 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2"
      >
        <XIcon className="size-4" aria-hidden="true" />
      </button>
      <h2 id="tabular-share-title" className="text-base font-medium">
        Share “{reviewName}”
      </h2>
      <p className="text-muted-foreground text-sm">
        Sharing stays inside this organization. Viewers can inspect cells and
        citations and export XLSX; editors can configure columns and start runs.
        Cross-organization sharing is not available.
      </p>
      <div className="flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label className="text-xs font-medium" htmlFor="share-email">
            Member email
          </label>
          <input
            id="share-email"
            aria-label="Member email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="colleague@firm.id"
            className="border-input bg-background focus-visible:ring-ring/50 rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
          />
        </div>
        <select
          aria-label="Share role"
          value={role}
          onChange={(event) =>
            setRole(event.target.value as 'viewer' | 'editor')
          }
          className="border-input bg-background rounded-md border px-2 py-1.5 text-sm"
        >
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
        </select>
        <Button size="sm" onClick={() => void shareByEmail()} disabled={busy}>
          <UserPlusIcon aria-hidden="true" />
          Share
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <h3 className="mt-1 text-[13px] font-medium">People</h3>
      <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
        {(shares ?? []).map((share) => (
          <div key={share.userId} className="flex items-center gap-2 text-sm">
            <span className="bg-muted text-muted-foreground inline-flex size-7 items-center justify-center rounded-full text-[10px] font-medium">
              {(share.displayName ?? share.email)
                .split(' ')
                .map((part) => part[0] ?? '')
                .join('')
                .slice(0, 2)
                .toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <b className="block truncate text-[13px]">
                {share.displayName ?? share.email}
              </b>
              <span className="text-muted-foreground block truncate text-xs">
                {share.email}
              </span>
            </span>
            <span className="text-muted-foreground text-xs">
              {ROLE_LABEL[share.role as 'viewer' | 'editor'] ?? share.role}
            </span>
            <button
              type="button"
              aria-label={`Remove ${share.displayName ?? share.email}`}
              onClick={() => void removeShare(share.userId)}
              className="hover:bg-muted inline-flex size-6 cursor-pointer items-center justify-center rounded-md"
            >
              <XIcon className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
        {shares !== null && shares.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            Only you can access this review.
          </p>
        ) : null}
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
