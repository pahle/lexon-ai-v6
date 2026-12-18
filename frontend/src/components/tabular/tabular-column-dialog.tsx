'use client';

import { useState } from 'react';
import type { TabularColumn } from '@lexon/contracts';
import { Button } from '../ui/button';

const OUTPUT_TYPES = [
  'text',
  'number',
  'currency',
  'date',
  'yes_no',
  'single_select',
  'multi_select',
] as const;

export function TabularColumnDialog({
  column,
  staleCount,
  mode = 'edit',
  onSave,
  onClose,
}: {
  column: TabularColumn;
  staleCount: number;
  mode?: 'edit' | 'add';
  onSave: (input: {
    label: string;
    question: string;
    outputType?: (typeof OUTPUT_TYPES)[number];
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(mode === 'add' ? '' : column.label);
  const [question, setQuestion] = useState(
    mode === 'add' ? '' : column.question,
  );
  const [outputType, setOutputType] = useState<(typeof OUTPUT_TYPES)[number]>(
    mode === 'add'
      ? 'text'
      : (column.outputType as (typeof OUTPUT_TYPES)[number]),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tabular-column-title"
      className="border-border bg-background fixed top-1/2 left-1/2 z-50 flex w-[min(480px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-5 shadow-lg"
    >
      <h2 id="tabular-column-title" className="text-base font-medium">
        {mode === 'add' ? 'Add column' : 'Edit column'}
      </h2>
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium" htmlFor="column-edit-label">
          Column label
        </label>
        <input
          id="column-edit-label"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          className="border-input bg-background focus-visible:ring-ring/50 rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
        />
      </div>
      {mode === 'add' ? (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium" htmlFor="column-edit-type">
            Output type
          </label>
          <select
            id="column-edit-type"
            aria-label="Output type"
            value={outputType}
            onChange={(event) =>
              setOutputType(event.target.value as (typeof OUTPUT_TYPES)[number])
            }
            className="border-input bg-background rounded-md border px-2 py-1.5 text-sm"
          >
            {OUTPUT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium" htmlFor="column-edit-question">
          Column question
        </label>
        <textarea
          id="column-edit-question"
          aria-label="Column question"
          rows={3}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          className="border-input bg-background focus-visible:ring-ring/50 rounded-md border px-2 py-1.5 text-sm outline-none focus-visible:ring-2"
        />
      </div>
      <p className="text-muted-foreground text-xs">
        Changing the question marks this column&apos;s cells as stale
        {staleCount > 0 ? ` — ${staleCount} cells are already stale` : ''}. Done
        cells are not repeated until you re-run them; manual edits are preserved
        by default.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={saving || label.trim() === ''}
          onClick={() => {
            setSaving(true);
            setError(null);
            void onSave({
              label: label.trim(),
              question: question.trim(),
              outputType,
            })
              .catch((cause: unknown) =>
                setError(
                  cause instanceof Error
                    ? cause.message
                    : 'The column could not be saved.',
                ),
              )
              .finally(() => setSaving(false));
          }}
        >
          {saving ? 'Saving…' : mode === 'add' ? 'Add column' : 'Save column'}
        </Button>
      </div>
    </div>
  );
}
