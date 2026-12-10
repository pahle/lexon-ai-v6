'use client';

import { useId, useState } from 'react';
import { MEMORY_ITEM_MAX_CHARS } from '@lexon/contracts';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/**
 * r23 `.memform` — the inline add/edit form. The counter is a live `<n> /
 * 500` line; the hint differs between add ("never secrets") and edit ("used
 * exactly as written"). Submit stays disabled for blank content.
 */
export function MemoryItemForm({
  mode,
  initialValue = '',
  busy = false,
  error,
  onSubmit,
  onCancel,
}: {
  mode: 'add' | 'edit';
  initialValue?: string;
  busy?: boolean;
  error?: string | undefined;
  onSubmit: (content: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const counterId = useId();
  const add = mode === 'add';
  const trimmed = value.trim();
  return (
    <div className="border-border bg-background flex flex-col gap-2.5 border-t px-4 py-3.5 md:px-5">
      <label
        htmlFor={counterId}
        className="text-muted-foreground text-[13px] font-medium"
      >
        {add ? 'Add a memory' : 'Edit memory'}
      </label>
      <Textarea
        id={counterId}
        value={value}
        maxLength={MEMORY_ITEM_MAX_CHARS}
        aria-describedby={`${counterId}-count`}
        autoFocus
        disabled={busy}
        onChange={(event) => setValue(event.currentTarget.value)}
        className="min-h-[86px] resize-y"
      />
      <div className="flex flex-col items-start gap-1 md:flex-row md:items-center md:justify-between md:gap-3">
        <span className="text-muted-foreground text-[12px]">
          {add
            ? 'Save only durable preferences or facts — never secrets.'
            : 'Lexon uses the saved text exactly as written.'}
        </span>
        <span
          id={`${counterId}-count`}
          data-memory-counter
          className="text-muted-foreground text-[12px]"
        >
          {value.length} / {MEMORY_ITEM_MAX_CHARS}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-[13px]">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!trimmed || busy}
          onClick={() => onSubmit(trimmed)}
        >
          {add ? 'Add memory' : 'Save memory'}
        </Button>
      </div>
    </div>
  );
}
