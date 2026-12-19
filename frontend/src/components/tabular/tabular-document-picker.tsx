'use client';

import { useEffect, useState } from 'react';
import type { ChatDocumentOption } from '@lexon/contracts';
import { Button } from '../ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Spinner } from '../ui/spinner';
import { ErrorState } from '../states';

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
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let mounted = true;
    setLoadFailed(false);
    setError(null);
    void loadOptions()
      .then((items) => {
        if (mounted) setOptions(items);
      })
      .catch(() => {
        if (mounted) {
          setOptions([]);
          setLoadFailed(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, [loadOptions, reloadKey]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[min(640px,calc(100%-32px))] md:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Add documents</DialogTitle>
          <DialogDescription>
            Indexed documents only. The current searchable version is added as a
            new review row.
          </DialogDescription>
        </DialogHeader>
        <div className="border-border min-h-32 flex-1 overflow-auto rounded-md border">
          {options === null && !loadFailed ? (
            <div className="text-muted-foreground flex h-32 items-center justify-center gap-2 text-sm">
              <Spinner className="size-3.5" aria-hidden="true" />
              <span className="sr-only">Loading indexed documents…</span>
            </div>
          ) : null}
          {loadFailed ? (
            <div className="p-3">
              <ErrorState
                layout="list"
                thing="indexed documents"
                onRetry={() => {
                  setOptions(null);
                  setReloadKey((current) => current + 1);
                }}
              />
            </div>
          ) : null}
          {!loadFailed && options?.length === 0 ? (
            <p className="text-muted-foreground p-3 text-sm">
              No indexed document versions are visible to you yet.
            </p>
          ) : null}
          {!loadFailed
            ? options?.map((option) => {
                const active =
                  selected?.documentVersionId === option.documentVersionId;
                return (
                  <Button
                    key={option.documentVersionId}
                    type="button"
                    variant="ghost"
                    aria-pressed={active}
                    onClick={() => setSelected(option)}
                    className={`border-border h-auto w-full flex-col items-start justify-center gap-0.5 rounded-none border-b px-3 py-2.5 text-left whitespace-normal last:border-b-0 ${active ? 'bg-muted' : ''}`}
                  >
                    <span className="w-full truncate text-sm font-medium">
                      {option.title}
                    </span>
                    <span className="text-muted-foreground text-xs font-normal">
                      {option.containerLabel} · current indexed version
                    </span>
                  </Button>
                );
              })
            : null}
        </div>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter className="flex-row justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={saving}
          >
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
                .catch(() =>
                  setError('The document could not be added. Try again.'),
                )
                .finally(() => setSaving(false));
            }}
          >
            {saving ? 'Adding…' : 'Add document'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
