'use client';

import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Settings2Icon } from 'lucide-react';
import type { QuickAction } from '@lexon/contracts';
import { createQuickActionsClient } from '@/lib/quick-actions-api';
import { createWorkflowsClient } from '@/lib/workflows-api';
import { insertTemplate, type TextRange } from '@/lib/starter-templates';
import { cn } from '@/lib/utils';

/**
 * r24 quick-action pill row on new chat, replacing the static starter pills.
 * Clicking a pill attaches its workflow as a composer chip, inserts the
 * prompt preserving the placeholder-selection mechanics, and focuses the
 * composer — or opens the document picker when the action requires one.
 */
export function QuickActionsPills({
  textareaRef,
  value,
  onValueChange,
  onAttachWorkflow,
  disabled = false,
  onManage,
}: {
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly onAttachWorkflow: (workflow: {
    id: string;
    title: string;
    scope: 'built_in' | 'organization' | 'personal';
    slug: string;
  }) => void;
  readonly disabled?: boolean;
  readonly onManage: () => void;
}) {
  const client = useMemo(
    () => createQuickActionsClient({ baseUrl: '/api' }),
    [],
  );
  const workflowsClient = useMemo(
    () => createWorkflowsClient({ baseUrl: '/api' }),
    [],
  );
  const list = useQuery({
    queryKey: ['quick-actions'],
    queryFn: ({ signal }) => client.list(signal),
    staleTime: 60_000,
    retry: false,
  });
  const pending = useRef<{ text: string; selection: TextRange | null } | null>(
    null,
  );

  // Apply focus and selection once React has committed the new value.
  useLayoutEffect(() => {
    const next = pending.current;
    const textarea = textareaRef.current;
    if (!next || !textarea || next.text !== value) return;
    pending.current = null;
    textarea.focus();
    if (next.selection)
      textarea.setSelectionRange(next.selection.start, next.selection.end);
  }, [textareaRef, value]);

  const actions = (list.data?.items ?? [])
    .filter((action) => action.enabled)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  // The new-chat surface stays clean while the list loads or if it fails —
  // quick actions are an accelerator, never a blocker.
  if (!list.data) return null;
  if (actions.length === 0) return null;

  const choose = (action: QuickAction) => {
    // The list payload carries no scope or slug — the chip's badge needs the
    // true scope, so the click hydrates the workflow. The listing already
    // silent-drops revoked bindings; a mid-click revocation simply skips the
    // chip while the prompt insertion still applies.
    void workflowsClient
      .read(action.workflowId)
      .then((workflow) => {
        onAttachWorkflow({
          id: workflow.id,
          title: workflow.title,
          scope: workflow.scope,
          slug: workflow.slug,
        });
      })
      .catch(() => undefined);
    if (action.prompt) {
      const next = insertTemplate(value, action.prompt);
      pending.current = next;
      onValueChange(next.text);
    }
    if (action.requiresDocument) {
      // User-equivalent: open the document picker so the attachment the
      // workflow needs is one click away.
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('[data-composer-attach]')?.click();
      });
    } else if (!action.prompt) {
      textareaRef.current?.focus();
    }
  };

  return (
    <div
      role="group"
      aria-label="Quick actions"
      data-qa-row
      className="flex flex-nowrap justify-center gap-2 max-md:flex-wrap max-md:px-4"
    >
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          data-qa-pill
          title={`Runs ${action.workflowTitle}`}
          disabled={disabled}
          onClick={() => choose(action)}
          className={cn(
            'hover:bg-accent text-foreground focus-visible:ring-ring/50 rounded-full border px-3.5 py-2 text-sm leading-[normal] outline-none focus-visible:ring-3 disabled:pointer-events-none disabled:opacity-50',
            'border-border bg-background',
          )}
        >
          {action.name}
        </button>
      ))}
      <button
        type="button"
        data-qa-customize
        aria-label="Customize quick actions"
        onClick={onManage}
        className="text-muted-foreground hover:bg-accent focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-2 text-sm leading-[normal] outline-none focus-visible:ring-3"
      >
        <Settings2Icon aria-hidden="true" className="size-3.5" />
        Customize
      </button>
    </div>
  );
}
