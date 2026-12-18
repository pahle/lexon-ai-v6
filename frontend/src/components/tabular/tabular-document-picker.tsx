'use client';

import { useEffect, useState } from 'react';
import type { ChatDocumentOption } from '@lexon/contracts';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';

export function TabularDocumentPicker({
  loadOptions,
  onAdd,
  onClose,
}: {
  loadOptions: () => Promise<ChatDocumentOption[]>;
  onAdd: (option: ChatDocumentOption) => Promise<void>;
  onClose: () => void;
}) {
  const [options, setOptions] = useState<ChatDocumentOption[] | null>(null);
  const [selected, setSelected] = useState<ChatDocumentOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let mounted = true;
    void loadOptions()
      .then((items) => {
        if (mounted) setOptions(items);
      })
      .catch((cause: unknown) => {
        if (mounted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'The document list could not be loaded.',
          );
      });
    return () => {
      mounted = false;
    };
  }, [loadOptions]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tabular-documents-title"
      className="border-border bg-background fixed top-1/2 left-1/2 z-50 flex max-h-[min(640px,calc(100%-32px))] w-[min(560px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-lg border p-5 shadow-lg"
    >
      <div>
        <h2 id="tabular-documents-title" className="text-base font-medium">
          Add documents
        </h2>
        <p className="text-muted-foreground mt-1 text-xs">
          Indexed documents only. The current searchable version is added as a
          new review row.
        </p>
      </div>
      <div className="border-border min-h-32 flex-1 overflow-auto rounded-md border">
        {options === null && !error ? (
          <div className="text-muted-foreground flex h-32 items-center justify-center gap-2 text-sm">
            <Spinner className="size-3.5" aria-hidden="true" /> Loading indexed
            documents…
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive p-3 text-sm">
            {error}
          </p>
        ) : null}
        {options?.length === 0 ? (
          <p className="text-muted-foreground p-3 text-sm">
            No indexed document versions are visible to you yet.
          </p>
        ) : null}
        {options?.map((option) => {
          const active =
            selected?.documentVersionId === option.documentVersionId;
          return (
            <button
              key={option.documentVersionId}
              type="button"
              aria-pressed={active}
              onClick={() => setSelected(option)}
              className={`border-border flex w-full cursor-pointer flex-col gap-0.5 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-muted/60 ${active ? 'bg-muted' : ''}`}
            >
              <span className="truncate text-sm font-medium">
                {option.title}
              </span>
              <span className="text-muted-foreground text-xs">
                {option.containerLabel} · current indexed version
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={!selected || saving}
          onClick={() => {
            if (!selected) return;
            setSaving(true);
            setError(null);
            void onAdd(selected)
              .catch((cause: unknown) =>
                setError(
                  cause instanceof Error
                    ? cause.message
                    : 'The document could not be added.',
                ),
              )
              .finally(() => setSaving(false));
          }}
        >
          {saving ? 'Adding…' : 'Add document'}
        </Button>
      </div>
    </div>
  );
}
