// F7 task 12 — the rename and delete dialogs shared by the document viewer
// page and the versions view. State lives in the hook so both pages wire
// the same menu actions without duplicating the dialog tree.
'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { TrashIcon } from 'lucide-react';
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

export function useDocumentActionDialogs({
  client,
  projectId,
  documentId,
  displayName,
  onRenamed,
}: {
  client: DocumentsApi;
  projectId: string;
  documentId: string;
  displayName: string;
  onRenamed: () => void;
}): {
  openRename: () => void;
  openDelete: () => void;
  dialogs: ReactNode;
} {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  return {
    openRename: () => {
      setRenameValue(displayName);
      setRenameError('');
      setRenaming(true);
    },
    openDelete: () => {
      setDeleteError('');
      setDeleting(true);
    },
    dialogs: (
      <>
        <Dialog
          open={renaming}
          onOpenChange={(next) => {
            if (!next) setRenaming(false);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename document</DialogTitle>
            </DialogHeader>
            <form
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                if (renameValue.trim() === '') return;
                setRenamePending(true);
                void client
                  .rename(projectId, documentId, {
                    displayName: renameValue.trim(),
                  })
                  .then(() => {
                    setRenaming(false);
                    onRenamed();
                  })
                  .catch(() =>
                    setRenameError(
                      'The document could not be renamed. Please try again.',
                    ),
                  )
                  .finally(() => setRenamePending(false));
              }}
            >
              <Field>
                <FieldLabel htmlFor="document-rename-input">Name</FieldLabel>
                <Input
                  id="document-rename-input"
                  value={renameValue}
                  onChange={(event) => setRenameValue(event.target.value)}
                  disabled={renamePending}
                />
              </Field>
              {renameError ? (
                <p role="alert" className="text-destructive mt-2 text-sm">
                  {renameError}
                </p>
              ) : null}
              <DialogFooter className="mt-4">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setRenaming(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={renamePending || renameValue.trim() === ''}
                >
                  Rename
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <ConfirmDialog
          open={deleting}
          onOpenChange={(open) => {
            if (!open) setDeleting(false);
          }}
          title="Delete this document?"
          description={`“${displayName}” and all its versions will be permanently deleted. This cannot be undone.`}
          confirmLabel="Delete document"
          icon={TrashIcon}
          destructive
          pending={deletePending}
          error={deleteError || undefined}
          onConfirm={() => {
            setDeletePending(true);
            void client
              .delete(projectId, documentId)
              .then(() => {
                window.location.href = `/matters/${projectId}`;
              })
              .catch((error: unknown) => {
                setDeleteError(
                  typeof error === 'object' &&
                    error !== null &&
                    'code' in error &&
                    error.code === 'LEGAL_HOLD_ACTIVE'
                    ? `“${displayName}” is on legal hold. A matter owner or organization owner/admin can lift the hold before deletion.`
                    : 'The document could not be deleted. Please try again.',
                );
              })
              .finally(() => setDeletePending(false));
          }}
        />
      </>
    ),
  };
}
