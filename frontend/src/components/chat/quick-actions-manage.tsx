'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { GripVerticalIcon, PenIcon, PlusIcon, TrashIcon } from 'lucide-react';
import type { QuickAction, WorkflowSummary } from '@lexon/contracts';
import { createQuickActionsClient } from '@/lib/quick-actions-api';
import { createWorkflowsClient } from '@/lib/workflows-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { cn } from '@/lib/utils';

type Api = ReturnType<typeof createQuickActionsClient>;

export function QuickActionsManageDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-[560px]"
        aria-label="Customize quick actions"
      >
        <DialogHeader>
          <DialogTitle className="leading-[normal]">
            Customize quick actions
          </DialogTitle>
        </DialogHeader>
        {open ? <ManageBody onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ManageBody({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [client] = useState(() =>
    createQuickActionsClient({ baseUrl: '/api' }),
  );
  const [workflowsClient] = useState(() =>
    createWorkflowsClient({ baseUrl: '/api' }),
  );
  const list = useQuery({
    queryKey: ['quick-actions'],
    queryFn: ({ signal }) => client.list(signal),
    retry: false,
  });
  const workflows = useQuery({
    queryKey: ['workflows', 'qa-picker'],
    queryFn: () => workflowsClient.list({ limit: 100 }),
    staleTime: 60_000,
    retry: false,
  });
  const [rows, setRows] = useState<QuickAction[]>([]);
  const [editing, setEditing] = useState<QuickAction | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dragIndex = useRef<number | null>(null);
  useEffect(() => {
    if (list.data)
      setRows([...list.data.items].sort((a, b) => a.sortOrder - b.sortOrder));
  }, [list.data]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['quick-actions'] });
  };
  const fail = (message: string) => () => setError(message);

  const toggle = async (row: QuickAction) => {
    setError(null);
    try {
      await client.update(row.id, { enabled: !row.enabled });
      await refresh();
    } catch {
      fail('The quick action could not be updated.')();
    }
  };
  const remove = async (row: QuickAction) => {
    setError(null);
    try {
      await client.remove(row.id);
      await refresh();
    } catch {
      fail('The quick action could not be deleted.')();
    }
  };
  const persistOrder = async (next: QuickAction[]) => {
    setRows(next);
    setError(null);
    try {
      await Promise.all(
        next.map((row, index) =>
          row.sortOrder === index
            ? Promise.resolve()
            : client.update(row.id, { sortOrder: index }),
        ),
      );
      await refresh();
    } catch {
      setError('The order could not be saved.');
    }
  };
  const reset = async () => {
    setError(null);
    try {
      await client.reset();
      await refresh();
    } catch {
      setError('Quick actions could not be reset.');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        Quick actions start a new chat with a workflow attached. Reorder, hide,
        or bind them to the workflows you use most.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      {list.isPending ? (
        <div aria-hidden="true" className="flex flex-col gap-1.5 py-1">
          <div className="bg-muted h-11 animate-pulse rounded-lg" />
          <div className="bg-muted h-11 animate-pulse rounded-lg" />
          <div className="bg-muted h-11 animate-pulse rounded-lg" />
          <span className="sr-only">Loading quick actions…</span>
        </div>
      ) : (
        <ul className="flex flex-col gap-0.5" data-qa-manage-list>
          {rows.map((row, index) => (
            <li
              key={row.id}
              data-qa-manage-row
              draggable
              onDragStart={() => {
                dragIndex.current = index;
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                const from = dragIndex.current;
                dragIndex.current = null;
                if (from === null || from === index) return;
                const next = [...rows];
                const [moved] = next.splice(from, 1);
                next.splice(index, 0, moved!);
                void persistOrder(next);
              }}
              className="border-border flex items-center gap-2 rounded-lg border px-2 py-2"
            >
              <GripVerticalIcon
                aria-hidden="true"
                className="text-muted-foreground size-3.5 shrink-0 cursor-grab"
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{row.name}</span>
                <span className="text-muted-foreground truncate text-xs">
                  Runs {row.workflowTitle}
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={row.enabled}
                aria-label={`Show ${row.name}`}
                onClick={() => void toggle(row)}
                className={cn(
                  'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors',
                  row.enabled ? 'bg-primary' : 'bg-input',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'bg-background inline-block size-4 rounded-full transition-transform',
                    row.enabled ? 'translate-x-4.5' : 'translate-x-0.5',
                  )}
                />
              </button>
              <button
                type="button"
                aria-label={`Edit ${row.name}`}
                onClick={() => setEditing(row)}
                className="text-muted-foreground hover:text-foreground cursor-pointer p-1"
              >
                <PenIcon aria-hidden="true" className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${row.name}`}
                onClick={() => void remove(row)}
                className="text-muted-foreground hover:text-foreground cursor-pointer p-1"
              >
                <TrashIcon aria-hidden="true" className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing !== null ? (
        <QuickActionForm
          client={client}
          workflows={workflows.data?.items ?? []}
          action={editing === 'new' ? null : editing}
          nextSortOrder={rows.length}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void refresh();
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setEditing('new')}
          >
            <PlusIcon aria-hidden="true" />
            New quick action
          </Button>
          <button
            type="button"
            onClick={() => void reset()}
            className="text-muted-foreground hover:text-foreground cursor-pointer text-[13px]"
          >
            Reset to defaults
          </button>
        </div>
      )}
      <DialogFooter>
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </DialogFooter>
    </div>
  );
}

function QuickActionForm({
  client,
  workflows,
  action,
  nextSortOrder,
  onCancel,
  onSaved,
}: {
  readonly client: Api;
  readonly workflows: readonly WorkflowSummary[];
  readonly action: QuickAction | null;
  readonly nextSortOrder: number;
  readonly onCancel: () => void;
  readonly onSaved: () => void;
}) {
  const nameId = useId();
  const promptId = useId();
  const [name, setName] = useState(action?.name ?? '');
  const [prompt, setPrompt] = useState(action?.prompt ?? '');
  const [workflowId, setWorkflowId] = useState(action?.workflowId ?? '');
  const [requiresDocument, setRequiresDocument] = useState(
    action?.requiresDocument ?? false,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    if (!name.trim()) {
      setError('Give the quick action a name.');
      return;
    }
    if (!workflowId) {
      setError('Choose the workflow it runs.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        workflowId,
        name: name.trim(),
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        requiresDocument,
      };
      if (action) await client.update(action.id, payload);
      else
        await client.create({
          ...payload,
          enabled: true,
          sortOrder: nextSortOrder,
        });
      onSaved();
    } catch {
      setError('The quick action could not be saved.');
      setBusy(false);
    }
  }

  return (
    <div className="border-border flex flex-col gap-3 rounded-xl border p-3">
      <Field>
        <FieldLabel htmlFor={nameId}>Name</FieldLabel>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Review a contract"
        />
      </Field>
      <Field>
        <FieldLabel>Workflow</FieldLabel>
        <select
          aria-label="Workflow"
          value={workflowId}
          onChange={(event) => setWorkflowId(event.target.value)}
          className="border-input h-9 rounded-md border bg-transparent px-2 text-sm"
        >
          <option value="">Choose a workflow…</option>
          {workflows.map((workflow) => (
            <option key={workflow.id} value={workflow.id}>
              {workflow.title}
            </option>
          ))}
        </select>
      </Field>
      <Field>
        <FieldLabel htmlFor={promptId}>
          Prompt{' '}
          <span className="text-muted-foreground font-normal">(optional)</span>
        </FieldLabel>
        <Input
          id={promptId}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Text inserted into the composer"
        />
      </Field>
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={requiresDocument}
          onChange={(event) => setRequiresDocument(event.target.checked)}
        />
        Opens the document picker
      </label>
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : action ? 'Save' : 'Add quick action'}
        </Button>
      </div>
    </div>
  );
}
