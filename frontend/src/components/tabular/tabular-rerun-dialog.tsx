'use client';

import { useState } from 'react';
import { RefreshCwIcon } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Checkbox } from '../ui/checkbox';

/**
 * Re-run confirmation for stale and failed cells per prototype r31: an
 * alertdialog with the manual-edit preservation choice.
 */
export function TabularRerunDialog({
  staleCount,
  errorCount,
  manualCount,
  state,
  onCancel,
  onRerun,
}: {
  staleCount: number;
  errorCount: number;
  manualCount: number;
  state: 'ready' | 'starting';
  onCancel: () => void;
  onRerun: (input: { overwriteManualEdits: boolean }) => void;
}) {
  const total = staleCount + errorCount;
  const [keepManual, setKeepManual] = useState(true);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent role="alertdialog">
        <DialogHeader>
          <DialogTitle>Re-run stale and failed cells?</DialogTitle>
          <DialogDescription>
            {total} cells are stale or failed. Done cells are not repeated.
          </DialogDescription>
        </DialogHeader>
        {manualCount > 0 ? (
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <Checkbox
              checked={keepManual}
              onCheckedChange={(checked) => setKeepManual(checked === true)}
              aria-label={`Keep ${manualCount} manual edits`}
              className="mt-0.5"
            />
            <span>
              <b>Keep {manualCount} manual edits</b>
              <br />
              <span className="text-muted-foreground">
                Manually edited cells are preserved. Turn this off only if you
                want the re-run to overwrite them.
              </span>
            </span>
          </label>
        ) : null}
        <DialogFooter className="flex-row justify-end gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            disabled={state !== 'ready'}
            onClick={() => onRerun({ overwriteManualEdits: !keepManual })}
          >
            <RefreshCwIcon aria-hidden="true" />
            Re-run {total} cells
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
