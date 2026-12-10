'use client';

import type { MemoryItem } from '@lexon/contracts';
import { PencilLineIcon, TrashIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { memoryProvenanceLabel, memoryUpdatedLabel } from './memory-labels';

const iconButton =
  'text-muted-foreground hover:bg-muted focus-visible:ring-ring/50 inline-flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-3';

/**
 * r23 `.memrow` — one memory item: the text, the provenance/date meta, and
 * (for editors) pen/trash icon buttons. The matter card variant stacks the
 * meta lines vertically (`stackedMeta`); the settings list keeps them in a
 * wrapping row.
 */
export function MemoryItemRow({
  item,
  editable,
  stackedMeta = false,
  busy = false,
  onEdit,
  onDelete,
}: {
  item: MemoryItem;
  editable: boolean;
  stackedMeta?: boolean;
  busy?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      data-memory-item
      className="border-border flex items-start gap-2.5 border-t px-4 py-3 md:px-5"
    >
      <div className="min-w-0 flex-1 text-[14px] leading-[1.5] wrap-anywhere">
        <div>{item.content}</div>
        <div
          className={cn(
            'text-muted-foreground mt-1 flex flex-wrap text-[12px] leading-[1.4]',
            stackedMeta ? 'flex-col gap-0.5' : 'gap-1.5',
          )}
        >
          <span data-memory-provenance>{memoryProvenanceLabel(item)}</span>
          <span>{memoryUpdatedLabel(item)}</span>
        </div>
      </div>
      {editable ? (
        <div className="flex flex-none gap-0.5 pt-px">
          <button
            type="button"
            aria-label="Edit memory"
            disabled={busy}
            onClick={onEdit}
            className={iconButton}
          >
            <PencilLineIcon className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Delete memory"
            disabled={busy}
            onClick={onDelete}
            className={iconButton}
          >
            <TrashIcon className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
