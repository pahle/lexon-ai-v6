'use client';

import { useEffect, useState } from 'react';
import { UserPlusIcon, XIcon } from 'lucide-react';
import type { TabularShare } from '@lexon/contracts';
import type { TabularApi } from '../../lib/tabular-api';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Input } from '../ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Spinner } from '../ui/spinner';
import { ErrorState } from '../states';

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
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    void client
      .listShares(reviewId)
      .then((items) => {
        if (!cancelled) setShares(items);
      })
      .catch(() => {
        if (!cancelled) {
          setShares([]);
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, reviewId, reloadKey]);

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
    } catch {
      setError('The share could not be added. Try again.');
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
    } catch {
      setError('The share could not be removed. Try again.');
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="md:max-w-[520px]">
        <DialogHeader>
          <DialogTitle id="tabular-share-title">
            Share “{reviewName}”
          </DialogTitle>
          <DialogDescription>
            Sharing stays inside this organization. Viewers can inspect cells
            and citations and export XLSX; editors can configure columns and
            start runs. Cross-organization sharing is not available.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 md:flex-row md:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <label className="text-sm font-medium" htmlFor="share-email">
              Member email
            </label>
            <Input
              id="share-email"
              aria-label="Member email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="colleague@firm.id"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium" id="share-role-label">
              Role
            </span>
            <Select
              value={role}
              onValueChange={(value) => setRole(value as 'viewer' | 'editor')}
            >
              <SelectTrigger
                aria-labelledby="share-role-label"
                className="w-full md:w-28"
              >
                <SelectValue>{ROLE_LABEL[role]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="viewer">Viewer</SelectItem>
                  <SelectItem value="editor">Editor</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" onClick={() => void shareByEmail()} disabled={busy}>
            <UserPlusIcon aria-hidden="true" />
            Share
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <h3 className="text-sm font-medium">People</h3>
        <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
          {shares === null && !loadFailed ? (
            <div className="text-muted-foreground flex h-20 items-center justify-center gap-2 text-sm">
              <Spinner className="size-3.5" aria-hidden="true" />
              <span className="sr-only">Loading people…</span>
            </div>
          ) : null}
          {loadFailed ? (
            <ErrorState
              layout="list"
              thing="people"
              onRetry={() => {
                setShares(null);
                setReloadKey((current) => current + 1);
              }}
            />
          ) : null}
          {!loadFailed
            ? (shares ?? []).map((share) => (
                <div
                  key={share.userId}
                  className="flex items-center gap-2 text-sm"
                >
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
                    {ROLE_LABEL[share.role as 'viewer' | 'editor'] ??
                      share.role}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${share.displayName ?? share.email}`}
                    onClick={() => void removeShare(share.userId)}
                  >
                    <XIcon className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ))
            : null}
          {!loadFailed && shares !== null && shares.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Only you can access this review.
            </p>
          ) : null}
        </div>
        <DialogFooter className="flex-row justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
