'use client';

import '@docx-editor.dev/react/styles.css';
import { DocxEditor } from '@docx-editor.dev/react';
import { reviewModule } from '@docx-editor.dev/pro/react';
import {
  ClockIcon,
  DownloadIcon,
  EyeIcon,
  LockIcon,
  SaveIcon,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DocumentEditDecisionCard } from '@/components/chat/document-edit-card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { EditorAutosave, type EditorAutosaveStatus } from './autosave';
import { CommentsPane } from './comments-pane';
import { EditorLockController } from './lock-controller';
import { ReviewPane } from './review-pane';
import type { DocumentEditCard } from '@lexon/contracts';
import type {
  DocxEditorMode,
  EditorApi,
  EditorHost,
  EditorOpenWire,
  ReviewDisplayMode,
} from './types';

const disabledVendorPopups = {
  export: false,
  print: false,
  contentControlWidget: false,
  contentControlCheckbox: false,
  contentControlPicture: false,
  invalidTextFormField: false,
  imageInsertError: false,
  imageProperties: false,
  imageAltText: false,
  noteProperties: false,
  notePreview: false,
  notesContextMenu: false,
  pageSetup: false,
  paragraph: false,
  watermark: false,
  bookmark: false,
  splitCell: false,
  revisionMarkup: false,
  compareDocuments: false,
  textFormField: false,
  hyperlink: false,
  contentControl: false,
  equation: false,
  contextMenu: false,
} as const;

async function sha256Hex(bytes: Uint8Array) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    bytes as BufferSource,
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function statusText(status: EditorAutosaveStatus | null) {
  if (!status || status.kind === 'idle') return 'No draft changes';
  if (status.kind === 'saving') return 'Saving draft…';
  if (status.kind === 'retrying') return 'Retrying autosave…';
  if (status.kind === 'terminal-error')
    return 'Draft not saved — preserved locally';
  return `Draft autosaved ${status.at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function Segmented({
  mode,
  canEdit,
  locked,
  onSelect,
}: {
  readonly mode: DocxEditorMode;
  readonly canEdit: boolean;
  readonly locked: boolean;
  readonly onSelect: (mode: DocxEditorMode) => void;
}) {
  const entries: Array<[DocxEditorMode, string]> = [
    ['view', 'Viewing'],
    ['edit', 'Editing'],
    ['suggesting', 'Suggesting'],
  ];
  return (
    <div
      role="group"
      aria-label="Document editing mode"
      className="border-input bg-background inline-flex rounded-lg border p-0.5"
    >
      {entries.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={mode === value}
          disabled={!canEdit && value !== 'view'}
          className={cn(
            'min-h-7 rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
            mode === value
              ? 'bg-primary text-primary-foreground'
              : 'hover:bg-muted',
          )}
          onClick={() => {
            if (!locked || value === 'view') onSelect(value);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ShellError({ children }: { readonly children: ReactNode }) {
  return (
    <div className="border-border bg-background rounded-xl border px-6 py-10 text-center">
      <p className="text-muted-foreground text-sm">{children}</p>
    </div>
  );
}

export function DocxEditorShell({
  client,
  author,
  userId,
  initialVersionNumber,
  onVersions,
  onVersionSaved,
  onReloadLatest,
  focusEditId,
}: {
  readonly client: EditorApi;
  readonly author: string;
  readonly userId: string;
  readonly initialVersionNumber: number;
  readonly onVersions?: () => void;
  readonly onVersionSaved?: () => void;
  readonly onReloadLatest?: () => void;
  readonly focusEditId?: string;
}) {
  const [open, setOpen] = useState<EditorOpenWire | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<DocxEditorMode>('view');
  const [autosaveStatus, setAutosaveStatus] =
    useState<EditorAutosaveStatus | null>(null);
  const [conflict, setConflict] = useState(false);
  const [markupMode, setMarkupMode] = useState<ReviewDisplayMode>('all-markup');
  const [savingVersion, setSavingVersion] = useState(false);
  const [edits, setEdits] = useState<readonly DocumentEditCard[]>([]);
  const [jumpStatus, setJumpStatus] = useState<string | null>(null);
  const { resolvedTheme } = useTheme();
  const editorRef = useRef<EditorHost | null>(null);
  const jumpHandlerRef = useRef<
    ((anchor: DocumentEditCard['revisionAnchor']) => boolean) | null
  >(null);
  const lockRef = useRef<EditorLockController | null>(null);
  const focusAttemptedRef = useRef<string | null>(null);
  const baseVersionRef = useRef<string | null>(null);
  const modules = useMemo(() => [reviewModule()], []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const metadata = await client.openEditor();
        const source = metadata.draft
          ? await client.downloadDraftBytes()
          : await client.fetchBytes(client.contentUrl(initialVersionNumber));
        if (cancelled) return;
        baseVersionRef.current =
          metadata.draft?.baseVersionId ?? metadata.currentVersionId;
        setOpen(metadata);
        setBytes(source);
      } catch {
        if (!cancelled) setLoadError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, initialVersionNumber]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void client
      .listEdits()
      .then((result) => {
        if (active) setEdits(result.edits);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client, open]);

  async function decideEdit(editId: string, decision: 'accept' | 'reject') {
    const result = await client.decideEdit(editId, { decision });
    setEdits((current) =>
      current.map((edit) =>
        edit.editId === editId
          ? {
              ...edit,
              status: result.status,
              decidedAt: result.decidedAt,
              revisionAnchor: result.revisionAnchor,
            }
          : edit,
      ),
    );
    onVersionSaved?.();
  }

  const registerJumpHandler = useCallback(
    (
      handler: ((anchor: DocumentEditCard['revisionAnchor']) => boolean) | null,
    ) => {
      jumpHandlerRef.current = handler;
    },
    [],
  );

  function jumpToEdit(anchor: DocumentEditCard['revisionAnchor']) {
    const revealed = jumpHandlerRef.current?.(anchor) === true;
    setJumpStatus(
      revealed
        ? 'Revision target is in view.'
        : 'The revision target could not be found in the open document.',
    );
  }

  useEffect(() => {
    if (!focusEditId || focusAttemptedRef.current === focusEditId) return;
    const edit = edits.find((candidate) => candidate.editId === focusEditId);
    if (!edit) return;
    focusAttemptedRef.current = focusEditId;
    let cancelled = false;
    let timeout: number | null = null;
    const startedAt = Date.now();
    const attempt = () => {
      if (cancelled) return;
      const revealed = jumpHandlerRef.current?.(edit.revisionAnchor) === true;
      if (revealed) {
        setJumpStatus('Revision target is in view.');
        return;
      }
      if (Date.now() - startedAt < 2500) {
        timeout = window.setTimeout(attempt, 100);
        return;
      }
      setJumpStatus(
        'The revision target could not be found in the open document.',
      );
    };
    attempt();
    return () => {
      cancelled = true;
      if (timeout !== null) window.clearTimeout(timeout);
    };
  }, [edits, focusEditId]);

  const autosave = useMemo(
    () =>
      new EditorAutosave({
        debounceMs: 1200,
        onStatus: setAutosaveStatus,
        save: async (draftBytes) => {
          const baseVersionId = baseVersionRef.current;
          if (!baseVersionId) throw new Error('Editor metadata unavailable');
          await client.saveDraft({
            baseVersionId,
            sha256: await sha256Hex(draftBytes),
            sizeBytes: draftBytes.byteLength,
            bytes: draftBytes,
          });
        },
      }),
    [client],
  );
  useEffect(() => () => autosave.dispose(), [autosave]);

  const canEdit = open?.access === 'owner' || open?.access === 'editor';
  const lockedByOther = Boolean(
    open?.lock && open.lock.holderUserId !== userId,
  );

  const selectMode = useCallback(
    (next: DocxEditorMode) => {
      if (!canEdit && next !== 'view') return;
      if (next === 'view') {
        setMode(next);
        void lockRef.current?.release();
        lockRef.current = null;
        return;
      }
      if (lockRef.current?.current) {
        setMode(next);
        return;
      }
      void (async () => {
        try {
          const controller = new EditorLockController(client);
          await controller.acquire();
          lockRef.current?.release().catch(() => undefined);
          lockRef.current = controller;
          setMode(next);
        } catch {
          setMode('view');
        }
      })();
    },
    [canEdit, client],
  );

  useEffect(
    () => () => {
      void lockRef.current?.release();
    },
    [],
  );

  async function reloadLatest() {
    onReloadLatest?.();
    try {
      const metadata = await client.openEditor();
      const source = await client.fetchBytes(
        client.contentUrl(metadata.currentVersionNumber),
      );
      baseVersionRef.current = metadata.currentVersionId;
      setOpen(metadata);
      setBytes(source);
      editorRef.current?.load(source);
      setConflict(false);
    } catch {
      // Keep the conflict recovery visible when the latest version cannot load.
    }
  }

  async function saveVersion(conflictBranch = false) {
    const editor = editorRef.current;
    const baseVersionId = baseVersionRef.current;
    if (!editor || !baseVersionId) return;
    setSavingVersion(true);
    try {
      const nextBytes = await editor.save();
      const result = await client.saveVersion({
        baseVersionId,
        sha256: await sha256Hex(nextBytes),
        sizeBytes: nextBytes.byteLength,
        bytes: nextBytes,
        ...(conflictBranch
          ? { conflictBranch: true, branchLabel: 'Conflict branch' }
          : {}),
      });
      baseVersionRef.current = result.versionId;
      setConflict(false);
      onVersionSaved?.();
    } catch (error) {
      const status =
        typeof error === 'object' && error !== null && 'status' in error
          ? Number((error as { status?: unknown }).status)
          : 0;
      if (status === 409) setConflict(true);
      else throw error;
    } finally {
      setSavingVersion(false);
    }
  }

  if (loadError)
    return (
      <ShellError>
        The document editor could not be opened. Download the original file or
        try again.
      </ShellError>
    );
  if (!open || !bytes)
    return (
      <div className="border-border bg-background rounded-xl border px-6 py-10 text-center">
        <p className="text-muted-foreground text-sm">Preparing the editor…</p>
      </div>
    );

  const readOnly = !canEdit || lockedByOther;
  return (
    <div className="flex min-h-[640px] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Segmented
          mode={mode}
          canEdit={canEdit === true}
          locked={lockedByOther}
          onSelect={selectMode}
        />
        <label className="text-muted-foreground inline-flex items-center gap-1 text-xs">
          <EyeIcon className="size-3.5" aria-hidden />
          <span className="sr-only">Markup display</span>
          <select
            aria-label="Markup display"
            className="border-input bg-background min-h-8 rounded-lg border px-2 text-xs text-foreground"
            value={markupMode}
            onChange={(event) => {
              const next = event.target.value as ReviewDisplayMode;
              setMarkupMode(next);
              editorRef.current?.setRevisionDisplayMode?.(next);
            }}
          >
            <option value="all-markup">All markup</option>
            <option value="simple-markup">Simple markup</option>
            <option value="proposed">Proposed</option>
            <option value="original">Original</option>
          </select>
        </label>
        <span className="min-w-4 flex-1" />
        <span
          role="status"
          aria-live="polite"
          className="text-muted-foreground inline-flex items-center gap-1 text-xs"
        >
          {statusText(autosaveStatus)}
        </span>
        <span className="border-input text-muted-foreground inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-xs">
          <LockIcon className="size-3" aria-hidden />
          {!canEdit
            ? 'Read only'
            : lockedByOther
              ? 'Locked by another editor'
              : mode === 'view'
                ? 'Read only'
                : 'You hold the lock'}
        </span>
        <div className="flex items-center gap-1" aria-label="Export document">
          <a
            className="border-input hover:bg-muted inline-flex h-[30px] items-center gap-1 rounded-[8px] border px-2.5 text-[13px] font-medium"
            href={client.exportUrl('docx')}
          >
            <DownloadIcon className="size-3.5" aria-hidden /> DOCX
          </a>
          <a
            className="border-input hover:bg-muted inline-flex h-[30px] items-center gap-1 rounded-[8px] border px-2.5 text-[13px] font-medium"
            href={client.exportUrl('pdf')}
          >
            <DownloadIcon className="size-3.5" aria-hidden /> PDF
          </a>
        </div>
        {onVersions ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onVersions()}
          >
            <ClockIcon aria-hidden /> Versions
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={readOnly || savingVersion || mode === 'view'}
          onClick={() => void saveVersion(false)}
        >
          <SaveIcon aria-hidden /> Save version
        </Button>
      </div>
      {lockedByOther ? (
        <div
          role="status"
          className="border-border bg-muted/60 flex flex-wrap items-start gap-2 border-b px-3 py-2 text-sm"
        >
          <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="flex-1">
            <b>Locked by another editor.</b> The lease renews while that editor
            is active. You can keep reading
            {open.access === 'owner'
              ? ' or force-release the lock as the matter owner.'
              : ' until the lock is released.'}
          </span>
          {open.access === 'owner' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void client
                  .forceReleaseLock()
                  .then(() => {
                    setOpen((current) =>
                      current === null ? current : { ...current, lock: null },
                    );
                  })
                  .catch(() => undefined);
              }}
            >
              Force release
            </Button>
          ) : null}
        </div>
      ) : null}
      {!canEdit ? (
        <div
          role="status"
          className="border-border bg-muted/60 flex items-start gap-2 border-b px-3 py-2 text-sm"
        >
          <EyeIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <b>Read only.</b> Your matter role allows viewing. Editing and
            suggesting stay unavailable until an editor or owner grants access.
          </span>
        </div>
      ) : null}
      {conflict ? (
        <div
          role="alert"
          className="border-border bg-muted/60 flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm"
        >
          <span className="flex-1">
            <b>A newer version exists.</b> Your draft is preserved. Save it as a
            conflict branch or reload the latest version.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void reloadLatest()}
          >
            Reload latest
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void saveVersion(true)}
          >
            Save as conflict branch
          </Button>
        </div>
      ) : null}
      <DocxEditor.Root
        document={bytes}
        mode={mode}
        author={author}
        modules={modules}
        colorMode={
          resolvedTheme === 'dark'
            ? 'dark'
            : resolvedTheme === 'light'
              ? 'light'
              : 'system'
        }
        popups={disabledVendorPopups}
        reviewDisplayMode={markupMode}
        onReady={(editor) => {
          editorRef.current = editor as unknown as EditorHost;
        }}
        onChange={() => {
          if (mode === 'view') return;
          void editorRef.current?.save().then((next) => {
            if (next) autosave.enqueue(next);
          });
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <div className="min-h-[520px] min-w-0 flex-1 overflow-auto bg-muted/40">
            <DocxEditor.Viewport className="h-full">
              <DocxEditor.Content />
            </DocxEditor.Viewport>
          </div>
          <aside
            aria-label="Document review and comments"
            tabIndex={0}
            className="border-border w-full overflow-auto border-t p-4 lg:w-[344px] lg:border-t-0 lg:border-l"
          >
            <div className="flex flex-col gap-6">
              {edits.length > 0 ? (
                <section
                  aria-label="AI document edits"
                  className="flex flex-col gap-3"
                >
                  <h2 className="text-sm font-medium">AI edits</h2>
                  {edits.map((edit) => (
                    <DocumentEditDecisionCard
                      key={edit.editId}
                      edit={edit}
                      onDecide={decideEdit}
                      onJump={jumpToEdit}
                    />
                  ))}
                  {jumpStatus ? (
                    <p role="status" className="text-muted-foreground text-xs">
                      {jumpStatus}
                    </p>
                  ) : null}
                </section>
              ) : null}
              <ReviewPane registerJumpHandler={registerJumpHandler} />
              <CommentsPane />
            </div>
          </aside>
        </div>
      </DocxEditor.Root>
    </div>
  );
}
