// F14 task 15 / prototype r30 — immutable version management dialogs.
// Restore is copy-forward, rename changes only the bounded original file
// name, and delete is explicitly destructive; none silently moves the
// current-version pointer in the UI.
'use client';

import { useState, type ReactNode } from 'react';
import { RotateCcwIcon, TrashIcon } from 'lucide-react';
import type { DocumentVersionSummary } from '@lexon/contracts';
import type { DocumentsApi } from '@/lib/documents-api';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/data-views';

function errorCopy(error: unknown, fallback: string) {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'LEGAL_HOLD_ACTIVE'
    ? 'This version is on legal hold. A matter owner or organization owner/admin can lift the hold before changing it.'
    : fallback;
}

export function useVersionActionDialogs({
  client,
  projectId,
  documentId,
  onChanged,
}: {
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  onChanged: () => void;
}): {
  openRestore: (version: DocumentVersionSummary) => void;
  openRename: (version: DocumentVersionSummary) => void;
  openDelete: (version: DocumentVersionSummary) => void;
  dialogs: ReactNode;
} {
  const [target, setTarget] = useState<DocumentVersionSummary | null>(null);
  const [mode, setMode] = useState<'restore' | 'rename' | 'delete' | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const close = () => {
    if (!pending) {
      setMode(null);
      setTarget(null);
      setError('');
    }
  };
  const open = (
    nextMode: 'restore' | 'rename' | 'delete',
    version: DocumentVersionSummary,
  ) => {
    setTarget(version);
    setMode(nextMode);
    setRenameValue(version.originalFileName ?? '');
    setError('');
  };
  const finish = () => {
    setMode(null);
    setTarget(null);
    setError('');
    onChanged();
  };
  const run = (action: () => Promise<unknown>, fallback: string) => {
    if (!target) return;
    setPending(true);
    setError('');
    void action()
      .then(finish)
      .catch((cause: unknown) => setError(errorCopy(cause, fallback)))
      .finally(() => setPending(false));
  };
  return {
    openRestore: (version) => open('restore', version),
    openRename: (version) => open('rename', version),
    openDelete: (version) => open('delete', version),
    dialogs: target ? (
      <>
        <ConfirmDialog
          open={mode === 'restore'}
          onOpenChange={(openDialog) => {
            if (!openDialog) close();
          }}
          title={`Restore version ${target.versionNumber}?`}
          description="Restore writes a new immutable child version. The current version is never moved or overwritten directly."
          confirmLabel="Restore version"
          icon={RotateCcwIcon}
          pending={pending}
          error={error || undefined}
          onConfirm={() =>
            run(
              () =>
                client.restoreEditorVersion(projectId, documentId, target.id),
              'The version could not be restored. Please try again.',
            )
          }
        />
        <Dialog
          open={mode === 'rename'}
          onOpenChange={(openDialog) => {
            if (!openDialog) close();
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename version {target.versionNumber}</DialogTitle>
            </DialogHeader>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const originalFileName = renameValue.trim();
                if (originalFileName === '') return;
                run(
                  () =>
                    client.renameEditorVersion(
                      projectId,
                      documentId,
                      target.id,
                      { originalFileName },
                    ),
                  'The version could not be renamed. Please try again.',
                );
              }}
            >
              <Field>
                <FieldLabel htmlFor="version-rename-input">
                  Original file name
                </FieldLabel>
                <Input
                  id="version-rename-input"
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  disabled={pending}
                  maxLength={240}
                />
                <p className="text-muted-foreground text-xs leading-[1.5]">
                  This changes the original file name recorded for this
                  version. It does not rename the document shown in the
                  matter.
                </p>
              </Field>
              {error ? (
                <p role="alert" className="text-destructive mt-3 text-sm">
                  {error}
                </p>
              ) : null}
              <DialogFooter className="mt-4">
                <Button type="button" variant="ghost" onClick={close}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={pending || renameValue.trim() === ''}
                >
                  Rename version
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <ConfirmDialog
          open={mode === 'delete'}
          onOpenChange={(openDialog) => {
            if (!openDialog) close();
          }}
          title={`Delete version ${target.versionNumber}?`}
          description="This immutable version will be permanently deleted. This cannot be undone."
          confirmLabel="Delete version"
          icon={TrashIcon}
          destructive
          pending={pending}
          error={error || undefined}
          onConfirm={() =>
            run(
              () =>
                client.deleteEditorVersion(projectId, documentId, target.id),
              'The version could not be deleted. Please try again.',
            )
          }
        />
      </>
    ) : null,
  };
}
