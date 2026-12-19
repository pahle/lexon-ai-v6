'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  MEMORY_ITEM_MAX_CHARS,
  normalizeMemoryContent,
  type ChatApi,
  type MemoryItem,
} from '@lexon/contracts';
import {
  Brain as BrainIcon,
  PenLineIcon,
  PlusIcon,
  TrashIcon,
} from 'lucide-react';
import type { MemoryApi } from '@/lib/memory-api';
import {
  memoryProvenanceLabel,
  memoryUpdatedLabel,
} from '@/components/memory/memory-labels';
import { isTenantScopeCurrent } from '@/lib/tenant-queries';
import { chatThreadQueryKey, type ChatQueryScope } from '@/lib/chat-queries';
import { SettingsHeading } from './settings-section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { DataStates } from '@/components/data-views';
import { CountPill } from '@/components/data-views';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';

export function personalMemoryQueryKey(scope: ChatQueryScope) {
  return ['tenant', scope.orgId, 'memory', scope.userId, 'personal'] as const;
}

/** F9 Settings → Memory: strictly private personal-memory management. */
export function MemorySettings({
  client,
  scope,
  organizationName,
  chatClient,
}: {
  client: MemoryApi;
  scope: ChatQueryScope;
  organizationName: string;
  chatClient?: Pick<ChatApi, 'get'>;
}) {
  const headingId = useId();
  const queryClient = useQueryClient();
  const queryKey = personalMemoryQueryKey(scope);
  const [addOpen, setAddOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);

  const state = useQuery({
    queryKey,
    queryFn: () => client.personalState(),
    retry: false,
  });
  const invalidate = async () => {
    if (!isTenantScopeCurrent(queryClient, scope)) return;
    await queryClient.invalidateQueries({ queryKey });
  };
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      client.updatePersonalSettings({ enabled }),
    onSettled: invalidate,
  });
  const create = useMutation({
    mutationFn: (content: string) => client.createPersonalItem({ content }),
    onSuccess: async () => {
      setAddOpen(false);
      await invalidate();
    },
  });
  const update = useMutation({
    mutationFn: ({ itemId, content }: { itemId: string; content: string }) =>
      client.updatePersonalItem(itemId, { content }),
    onSuccess: async () => {
      setEditingId(null);
      await invalidate();
    },
  });
  const remove = useMutation({
    mutationFn: (itemId: string) => client.deletePersonalItem(itemId),
    onSettled: invalidate,
  });
  const clear = useMutation({
    mutationFn: (expectedCount: number) =>
      client.clearPersonalItems({ expectedCount }),
    onSuccess: async () => {
      setConfirmClear(false);
      setClearFailed(false);
      await invalidate();
    },
    onError: () => setClearFailed(true),
  });

  const sourceChatIds = useMemo(
    () => [
      ...new Set(
        (state.data?.items ?? [])
          .map((item) => item.sourceChatId)
          .filter((value): value is string => value !== null),
      ),
    ],
    [state.data?.items],
  );
  const sourceChatQueries = useQueries({
    queries: sourceChatIds.map((sourceChatId) => ({
      queryKey: chatThreadQueryKey(scope, sourceChatId),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        if (!chatClient) return null;
        const result = await chatClient.get(sourceChatId, { signal });
        return result.notModified ? null : result.tree;
      },
      enabled: chatClient !== undefined,
      retry: false,
      staleTime: 30_000,
    })),
  });
  const sourceChatTitles = new Map<string, string>();
  sourceChatIds.forEach((sourceChatId, index) => {
    const title = sourceChatQueries[index]?.data?.title;
    if (title) sourceChatTitles.set(sourceChatId, title);
  });

  if (state.isPending) {
    return (
      <div
        role="status"
        aria-label="Loading personal memory"
        className="flex flex-col gap-2.5"
      >
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} aria-hidden="true" className="h-12 w-full" />
        ))}
      </div>
    );
  }
  if (state.isError) {
    return (
      <section aria-labelledby={headingId} className="flex flex-col gap-3">
        <SettingsHeading
          id={headingId}
          title="Memory"
          description={`Private to you in ${organizationName}. Organization owners and admins cannot see your personal memory.`}
        />
        <ErrorState
          layout="list"
          thing="personal memory"
          onRetry={() => void state.refetch()}
        />
      </section>
    );
  }

  const memory = state.data;
  const editing = memory.items.find((item) => item.id === editingId) ?? null;
  const atLimit = memory.count >= memory.limit;
  const busy =
    toggle.isPending ||
    create.isPending ||
    update.isPending ||
    remove.isPending ||
    clear.isPending;
  const openAdd = () => {
    setEditingId(null);
    create.reset();
    setAddOpen(true);
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <SettingsHeading
        id={headingId}
        title="Memory"
        description={`Private to you in ${organizationName}. Organization owners and admins cannot see your personal memory.`}
      />
      <div
        data-memory-enabled={memory.enabled ? 'true' : 'false'}
        className="flex items-center justify-between gap-6 border-b border-border py-4"
      >
        <div className="min-w-0">
          <h3 className="text-sm leading-[normal] font-medium">
            Personal memory{' '}
            <Badge variant="outline" className="ml-1 border-input">
              {memory.enabled ? 'On' : 'Off'}
            </Badge>
          </h3>
          <p className="mt-0.5 text-[13px] leading-[normal] text-muted-foreground">
            When off, Lexon does not use or propose personal memories.
          </p>
        </div>
        <Switch
          aria-label="Use personal memory"
          checked={memory.enabled}
          disabled={toggle.isPending}
          onCheckedChange={(checked) => toggle.mutate(checked)}
        />
      </div>
      {!memory.enabled ? (
        <div
          data-memory-disabled-copy
          className="rounded-[10px] border border-border bg-muted px-3 py-2.5 text-[13px] leading-[1.5] text-muted-foreground"
        >
          Personal memory is off. Lexon does not use or propose personal
          memories. Your {memory.count} saved{' '}
          {memory.count === 1 ? 'item stays' : 'items stay'} private and can
          still be managed.
        </div>
      ) : null}

      <section
        data-memory-settings
        className="overflow-hidden rounded-[12px] border border-border bg-background [&_[data-slot=empty]]:px-3.5 [&_[data-slot=empty]]:pt-[30px] [&_[data-slot=empty]]:pb-8"
      >
        <div className="flex items-center gap-3 border-b border-border px-5 py-4 max-md:flex-col max-md:items-start max-md:px-4 max-md:py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[15px] leading-[normal] font-semibold">
              Personal memory
              <CountPill>
                {memory.count} / {memory.limit}
              </CountPill>
            </h2>
            <p className="mt-0.5 text-[13px] leading-[1.5] text-muted-foreground">
              Durable preferences and facts Lexon may use when this scope is
              eligible.
            </p>
          </div>
          {memory.count > 0 ? (
            <div className="inline-flex flex-wrap justify-end gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={atLimit}
                onClick={openAdd}
              >
                <PlusIcon aria-hidden="true" />
                Add memory
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setClearFailed(false);
                  setConfirmClear(true);
                }}
              >
                <TrashIcon aria-hidden="true" />
                Clear all
              </Button>
            </div>
          ) : null}
        </div>

        {addOpen ? (
          <MemoryEditor
            mode="add"
            pending={create.isPending}
            failed={create.isError}
            onCancel={() => {
              create.reset();
              setAddOpen(false);
            }}
            onSubmit={(content) => create.mutate(content)}
          />
        ) : null}

        {memory.count === 0 && !addOpen ? (
          <DataStates
            status="empty"
            pageSize={1}
            onRetry={() => undefined}
            onReset={() => undefined}
            emptyTitle="No personal memories yet"
            emptyText="Add durable preferences or facts you want Lexon to use in eligible private chats."
            emptyIcon={BrainIcon}
            emptyAction={
              <Button type="button" size="sm" onClick={openAdd}>
                <PlusIcon aria-hidden="true" />
                Add memory
              </Button>
            }
          />
        ) : (
          <div data-memory-list>
            {memory.items.map((item) =>
              editing?.id === item.id ? (
                <MemoryEditor
                  key={item.id}
                  mode="edit"
                  initialValue={item.content}
                  pending={update.isPending}
                  failed={update.isError}
                  onCancel={() => {
                    update.reset();
                    setEditingId(null);
                  }}
                  onSubmit={(content) =>
                    update.mutate({ itemId: item.id, content })
                  }
                />
              ) : (
                <MemoryRow
                  key={item.id}
                  item={item}
                  chatTitle={
                    item.sourceChatId
                      ? sourceChatTitles.get(item.sourceChatId)
                      : undefined
                  }
                  disabled={busy}
                  onEdit={() => {
                    setAddOpen(false);
                    update.reset();
                    setEditingId(item.id);
                  }}
                  onDelete={() => remove.mutate(item.id)}
                />
              ),
            )}
          </div>
        )}
      </section>

      <AlertDialog
        open={confirmClear}
        onOpenChange={(open) => {
          setConfirmClear(open);
          if (!open) setClearFailed(false);
        }}
      >
        <AlertDialogContent data-memory-clear-confirm>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all personal memories?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes all {memory.count} personal{' '}
              {memory.count === 1 ? 'memory' : 'memories'}. Lexon will no longer
              use them in any chat. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {clearFailed ? (
            <Alert role="alert" variant="destructive">
              <AlertDescription>
                We could not clear your personal memories. Try again.
              </AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={clear.isPending}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={clear.isPending}
              onClick={(event) => {
                event.preventDefault();
                clear.mutate(memory.count);
              }}
            >
              <TrashIcon aria-hidden="true" />
              Clear {memory.count} {memory.count === 1 ? 'memory' : 'memories'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function MemoryRow({
  item,
  chatTitle,
  disabled,
  onEdit,
  onDelete,
}: {
  item: MemoryItem;
  chatTitle?: string | undefined;
  disabled: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      data-memory-item
      className="flex items-start gap-2.5 border-t border-border px-5 py-3 first:border-t-0 max-md:px-4"
    >
      <div className="min-w-0 flex-1 text-sm leading-[1.5] break-anywhere whitespace-pre-wrap text-foreground">
        <div>{item.content}</div>
        <div className="mt-1 flex flex-wrap gap-1.5 text-xs leading-[1.4] text-muted-foreground">
          <span data-memory-provenance>{memoryProvenanceLabel(item)}</span>
          {item.source === 'ai_proposed' && chatTitle ? (
            <span className="before:content-['·_']">{chatTitle}</span>
          ) : null}
          <span className="before:content-['·_']">
            {memoryUpdatedLabel(item)}
          </span>
        </div>
      </div>
      <div className="flex flex-none gap-0.5 pt-px">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Edit memory"
          className="text-muted-foreground hover:text-foreground"
          disabled={disabled}
          onClick={onEdit}
        >
          <PenLineIcon aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Delete memory"
          className="text-muted-foreground hover:text-foreground"
          disabled={disabled}
          onClick={onDelete}
        >
          <TrashIcon aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

function MemoryEditor({
  mode,
  initialValue = '',
  pending,
  failed,
  onCancel,
  onSubmit,
}: {
  mode: 'add' | 'edit';
  initialValue?: string;
  pending: boolean;
  failed: boolean;
  onCancel: () => void;
  onSubmit: (content: string) => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initialValue);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const count = Array.from(value).length;
  const normalized = normalizeMemoryContent(value);
  const valid =
    normalized.length > 0 &&
    Array.from(normalized).length <= MEMORY_ITEM_MAX_CHARS;
  const submit = () => {
    if (!valid || pending) return;
    onSubmit(value);
  };

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);

  return (
    <form
      {...{ [`data-memory-${mode}-form`]: '' }}
      className="flex flex-col gap-2.5 border-t border-border bg-background px-5 py-3.5 first:border-t-0 max-md:px-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {failed ? (
        <Alert role="alert" variant="destructive">
          <AlertDescription>
            We could not save this memory. Your changes are still here. Try
            again.
          </AlertDescription>
        </Alert>
      ) : null}
      <label
        htmlFor={id}
        className="text-[13px] leading-[normal] font-medium text-muted-foreground"
      >
        {mode === 'add' ? 'Add a memory' : 'Edit memory'}
      </label>
      <Textarea
        ref={areaRef}
        id={id}
        value={value}
        maxLength={MEMORY_ITEM_MAX_CHARS}
        aria-describedby={`${id}-count`}
        className="min-h-[86px] resize-y rounded-[10px] px-3 py-2.5 text-sm leading-[1.55]"
        onChange={(event) => setValue(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex items-center justify-between gap-3 max-md:flex-col max-md:items-start max-md:gap-1">
        <span className="text-[13px] leading-[normal] text-muted-foreground">
          {mode === 'add'
            ? 'Save only durable preferences or facts — never secrets.'
            : 'Lexon uses the saved text exactly as written.'}
        </span>
        <span
          id={`${id}-count`}
          data-memory-counter
          className="text-[13px] leading-[normal] text-muted-foreground"
        >
          {count} / {MEMORY_ITEM_MAX_CHARS}
        </span>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onCancel}
          disabled={pending}
        >
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!valid || pending}>
          {mode === 'add' ? 'Add memory' : 'Save memory'}
        </Button>
      </div>
    </form>
  );
}
