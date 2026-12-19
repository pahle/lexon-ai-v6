'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Columns3Icon, PlusIcon, XIcon } from 'lucide-react';
import Link from 'next/link';
import type { WorkflowSummary } from '@lexon/contracts';
import { createWorkflowsClient } from '@/lib/workflows-api';
import { cn } from '@/lib/utils';
import { ScopeBadge } from '@/components/sharing/scope-badge';

export interface ComposerWorkflowSelection {
  readonly id: string;
  readonly title: string;
  readonly scope: WorkflowSummary['scope'];
  readonly slug: string;
}

const glyph = (
  <Columns3Icon
    aria-hidden="true"
    className="text-muted-foreground size-3.5 shrink-0"
  />
);

/** r24 composer workflow chip: glyph, title, scope badge, remove button. */
export function ComposerWorkflowChip({
  title,
  scope,
  onRemove,
}: {
  readonly title: string;
  readonly scope: WorkflowSummary['scope'];
  readonly onRemove: () => void;
}) {
  return (
    <div
      data-wf-chip-row
      className="flex min-w-0 max-w-full items-center gap-2.5 self-start"
    >
      <span
        data-wf-chip
        className="bg-muted border-border flex h-[30px] min-w-0 max-w-full items-center gap-1.5 rounded-[9px] border py-0 pr-1 pl-2 text-[13px] font-medium"
      >
        {glyph}
        <span className="min-w-0 truncate">{title}</span>
        <ScopeBadge kind="workflow" scope={scope} className="shrink-0" />
        <button
          type="button"
          aria-label="Remove workflow"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="text-muted-foreground hover:text-foreground focus-visible:outline-ring -mr-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
        >
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      </span>
      <span className="text-muted-foreground min-w-0 truncate text-xs max-md:hidden">
        The workflow procedure is included with your message.
      </span>
    </div>
  );
}

export function useWorkflowOptions(open: boolean) {
  const [options, setOptions] = useState<readonly WorkflowSummary[] | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const client = useMemo(() => createWorkflowsClient({ baseUrl: '/api' }), []);
  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    const controller = new AbortController();
    void client
      .list({ limit: 100 }, controller.signal)
      .then((result) => {
        if (!cancelled) setOptions(result.items);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [client, open, options]);
  return { options, failed };
}

/** Toolbar picker button mirroring ComposerDocumentPicker's popover. */
export function ComposerWorkflowPicker({
  selectedWorkflow,
  onChange,
  disabled = false,
}: {
  readonly selectedWorkflow?: ComposerWorkflowSelection | null | undefined;
  readonly onChange: (workflow: ComposerWorkflowSelection | null) => void;
  readonly disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const { options, failed } = useWorkflowOptions(open);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex min-w-0 items-center">
      <button
        type="button"
        data-composer-workflow-attach
        aria-label="Attach a workflow"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:outline-ring inline-flex size-8 items-center justify-center rounded-full focus-visible:outline-2 disabled:opacity-40',
          selectedWorkflow && 'text-foreground',
        )}
      >
        <Columns3Icon aria-hidden="true" className="size-[15px]" />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label="Choose a workflow"
          className="bg-popover border-border absolute bottom-9 left-0 z-40 max-h-64 w-80 max-w-[calc(100vw-32px)] overflow-auto rounded-xl border p-1 shadow-lg"
        >
          {failed ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              Workflows could not be loaded.
            </p>
          ) : options === null ? (
            <div aria-hidden="true" className="flex flex-col gap-1.5 p-1.5">
              <div className="bg-muted h-8 animate-pulse rounded-md" />
              <div className="bg-muted h-8 animate-pulse rounded-md" />
              <div className="bg-muted h-8 animate-pulse rounded-md" />
              <span className="sr-only">Loading workflows…</span>
            </div>
          ) : options.length === 0 ? (
            <p className="text-muted-foreground px-2.5 py-2 text-sm">
              No workflows are available yet.
            </p>
          ) : (
            options.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-label={option.title}
                onClick={() => {
                  onChange({
                    id: option.id,
                    title: option.title,
                    scope: option.scope,
                    slug: option.slug,
                  });
                  setOpen(false);
                }}
                className="hover:bg-accent focus-visible:outline-ring flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left focus-visible:outline-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="min-w-0 truncate text-sm font-medium">
                    {option.title}
                  </span>
                  <span className="text-muted-foreground min-w-0 truncate text-xs">
                    /{option.slug}
                  </span>
                </span>
                <ScopeBadge kind="workflow" scope={option.scope} />
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * r24 slash menu: the APG combobox listbox rendered above the composer while
 * the textarea holds a `/query` token. Rows are glyph + title + /slug + scope
 * badge; the active option is exposed through aria-activedescendant on the
 * textarea (the composer owns that attribute) and visually highlighted here.
 */
export function WorkflowSlashMenu({
  rows,
  activeIndex,
  onSelect,
  listboxId,
}: {
  readonly rows: readonly WorkflowSummary[];
  readonly activeIndex: number;
  readonly onSelect: (workflow: WorkflowSummary) => void;
  readonly listboxId: string;
}) {
  return (
    <div
      data-wf-slashmenu
      className="bg-popover border-border absolute bottom-[calc(100%+6px)] right-0 left-0 z-40 overflow-hidden rounded-xl border shadow-lg"
    >
      <div className="text-muted-foreground px-2.5 pt-1.5 pb-1 text-xs">
        Workflows — select one to attach
      </div>
      <div
        role="listbox"
        aria-label="Workflows"
        id={listboxId}
        className="max-h-64 overflow-y-auto p-1"
      >
        {rows.map((row, index) => (
          <button
            key={row.id}
            type="button"
            role="option"
            id={`${listboxId}-option-${index}`}
            aria-selected={index === activeIndex}
            data-wf-option
            onMouseDown={(event) => {
              // Commit before the textarea blurs; focus never leaves it.
              event.preventDefault();
              onSelect(row);
            }}
            className={cn(
              'flex w-full cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-left',
              index === activeIndex ? 'bg-accent' : '',
            )}
          >
            {glyph}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="min-w-0 truncate text-sm font-medium">
                {row.title}
              </span>
            </span>
            <code className="text-muted-foreground hidden text-xs sm:inline">
              /{row.slug}
            </code>
            <ScopeBadge
              kind="workflow"
              scope={row.scope}
              className="shrink-0"
            />
          </button>
        ))}
      </div>
      <div className="border-border mx-1 my-1 border-t" aria-hidden="true" />
      <Link
        href="/workflows"
        className="text-muted-foreground hover:bg-accent flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm"
      >
        <PlusIcon aria-hidden="true" className="size-3.5" />
        New workflow
      </Link>
    </div>
  );
}
