'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PlusIcon } from 'lucide-react';
import type { MemoryItem } from '@lexon/contracts';
import type { ChatQueryScope } from '@/lib/chat-queries';
import { isTenantScopeCurrent } from '@/lib/tenant-queries';
import { ChatClientError } from '@/lib/chat-errors';
import type { MemoryApi } from '@/lib/memory-api';
import { cn } from '@/lib/utils';
import { CountPill } from '../data-views/data-list-page';
import { ErrorState } from '../states';
import { Button } from '../ui/button';
import { MemoryEmpty, MemoryOffNote } from './memory-empty';
import { MemoryItemForm } from './memory-form';
import { MemoryItemRow } from './memory-item-row';
import { MemoryScopeRow } from './memory-scope-row';

export const matterMemoryKey = (scope: ChatQueryScope, projectId: string) =>
  ['matters', scope.orgId, projectId, 'memory'] as const;

/**
 * F9 task 6 — the matter memory card (r23 `matterMemoryCard`): the scope
 * switch or viewer badge, the count against the 100-item cap, and the item
 * list with inline add/edit forms. `canEdit` comes from the server and
 * drives chrome only (the API enforces role again). While the first load is
 * pending the card renders nothing — the rail does not shift for readers on
 * matters whose memory state cannot exist (archived synthetic captures), and
 * a 404 (the matter itself is unreadable) hides the card for the same
 * reason. Other failures render the failure row with retry.
 */
export function MatterMemoryCard({
  client,
  scope,
  projectId,
  className,
}: {
  client: MemoryApi;
  scope: ChatQueryScope;
  projectId: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string | undefined>(undefined);

  const state = useQuery({
    queryKey: matterMemoryKey(scope, projectId),
    queryFn: () => client.matterState(projectId),
    retry: false,
  });

  const refresh = async () => {
    if (!isTenantScopeCurrent(queryClient, scope)) return;
    await queryClient.invalidateQueries({
      queryKey: matterMemoryKey(scope, projectId),
    });
  };

  const writeError = (error: unknown, fallback: string) =>
    error instanceof ChatClientError ? error.message : fallback;

  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      client.updateMatterSettings(projectId, { enabled }),
    onSuccess: async () => {
      setActionError(undefined);
      await refresh();
    },
    onError: (error) =>
      setActionError(
        writeError(error, 'The setting could not be saved. Try again.'),
      ),
  });

  const create = useMutation({
    mutationFn: (content: string) =>
      client.createMatterItem(projectId, { content }),
    onSuccess: async () => {
      setAdding(false);
      setFormError(undefined);
      await refresh();
    },
    onError: (error) =>
      setFormError(
        writeError(error, 'The memory could not be saved. Try again.'),
      ),
  });

  const update = useMutation({
    mutationFn: ({ itemId, content }: { itemId: string; content: string }) =>
      client.updateMatterItem(projectId, itemId, { content }),
    onSuccess: async () => {
      setEditingId(null);
      setFormError(undefined);
      await refresh();
    },
    onError: (error) =>
      setFormError(
        writeError(error, 'The memory could not be saved. Try again.'),
      ),
  });

  const remove = useMutation({
    mutationFn: (itemId: string) => client.deleteMatterItem(projectId, itemId),
    onSuccess: async () => {
      setActionError(undefined);
      await refresh();
    },
    onError: (error) =>
      setActionError(
        writeError(error, 'The memory could not be deleted. Try again.'),
      ),
  });

  if (state.isPending) return null;
  if (state.isError) {
    if (state.error instanceof ChatClientError && state.error.status === 404)
      return null;
    return (
      <section
        data-matter-memory-card
        className={cn(
          'border-border bg-background overflow-hidden rounded-[12px] border',
          className,
        )}
      >
        <MemoryCardHeader title="Memory" />
        <div className="border-border border-t px-4 pt-3 pb-4 md:px-5">
          <ErrorState
            layout="list"
            thing="the matter memory"
            onRetry={() => void state.refetch()}
          />
        </div>
      </section>
    );
  }

  const data = state.data;
  const editable = data.canEdit === true;
  const atCap = data.count >= data.limit;
  const empty = data.items.length === 0;
  const busy =
    toggle.isPending ||
    create.isPending ||
    update.isPending ||
    remove.isPending;

  const headerAction =
    editable && !empty ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={atCap || adding || busy}
        onClick={() => {
          setEditingId(null);
          setFormError(undefined);
          setAdding(true);
        }}
      >
        <PlusIcon className="size-3.5" aria-hidden="true" />
        Add memory
      </Button>
    ) : undefined;

  const rowFor = (memory: MemoryItem) =>
    editingId === memory.id ? (
      <MemoryItemForm
        key={memory.id}
        mode="edit"
        initialValue={memory.content}
        busy={update.isPending}
        {...(formError ? { error: formError } : {})}
        onSubmit={(content) => update.mutate({ itemId: memory.id, content })}
        onCancel={() => {
          setEditingId(null);
          setFormError(undefined);
        }}
      />
    ) : (
      <MemoryItemRow
        key={memory.id}
        item={memory}
        editable={editable}
        stackedMeta
        busy={busy}
        onEdit={() => {
          setAdding(false);
          setFormError(undefined);
          setEditingId(memory.id);
        }}
        onDelete={() => remove.mutate(memory.id)}
      />
    );

  return (
    <section
      data-matter-memory-card
      className={cn(
        'border-border bg-background overflow-hidden rounded-[12px] border',
        className,
      )}
    >
      <MemoryCardHeader
        title="Memory"
        count={`${data.count} / ${data.limit}`}
        description="Shared with members of this matter."
        actions={headerAction}
      />
      <MemoryScopeRow
        scope="matter"
        enabled={data.enabled}
        editable={editable}
        pending={toggle.isPending}
        onToggle={(enabled) => toggle.mutate(enabled)}
      />
      {!data.enabled ? <MemoryOffNote scope="matter" /> : null}
      {actionError ? (
        <p
          role="alert"
          className="text-destructive px-4 pb-2 text-[13px] md:px-5"
        >
          {actionError}
        </p>
      ) : null}
      {adding ? (
        <MemoryItemForm
          mode="add"
          busy={create.isPending}
          {...(formError ? { error: formError } : {})}
          onSubmit={(content) => create.mutate(content)}
          onCancel={() => {
            setAdding(false);
            setFormError(undefined);
          }}
        />
      ) : null}
      {empty && !adding ? (
        <MemoryEmpty
          scope="matter"
          editable={editable && !atCap}
          onAdd={() => {
            setEditingId(null);
            setAdding(true);
          }}
        />
      ) : (
        <div data-memory-list className="flex flex-col">
          {data.items.map(rowFor)}
        </div>
      )}
      {!editable ? (
        <p className="text-muted-foreground px-4 pb-3.5 text-[12px] md:px-5">
          Only owners and editors can change matter memory.
        </p>
      ) : null}
    </section>
  );
}

/** Card header matching the data-view kit header (r23 `dvCHead`). */
function MemoryCardHeader({
  title,
  count,
  description,
  actions,
}: {
  title: string;
  count?: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2 px-4 py-3.5 md:flex-row md:items-center md:gap-3 md:px-5 md:py-4">
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-2 text-[15px] leading-[normal] font-semibold">
          {title}
          {count !== undefined ? <CountPill>{count}</CountPill> : null}
        </h2>
        {description ? (
          <p className="text-muted-foreground mt-0.5 text-[13px] leading-normal">
            {description}
          </p>
        ) : null}
      </div>
      {actions}
    </div>
  );
}
