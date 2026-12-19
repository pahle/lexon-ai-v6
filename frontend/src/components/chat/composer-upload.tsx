'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  CheckCircle2Icon,
  FileTextIcon,
  Loader2Icon,
  UploadIcon,
  XIcon,
} from 'lucide-react';
import {
  COMPOSER_DOCUMENT_READINESS_WAIT_MS,
  DOCUMENT_ACCEPTED_EXTENSIONS,
  DOCUMENT_ACCEPTED_TYPE_LABELS,
  type ComposerDocumentUploadReference,
  type DocumentMediaType,
  type DocumentUploadSession,
  type DocumentUploadSessionFile,
} from '@lexon/contracts';
import {
  accepts,
  mediaTypeOf,
  sha256Hex,
  xhrUpload,
} from '@/components/matters/documents/upload-dialog';
import { cn } from '@/lib/utils';
import { createDocumentsClient, type DocumentsApi } from '@/lib/documents-api';
import { createLibraryClient, type LibraryApi } from '@/lib/library-api';

const FILE_SIZE_MAX = 50 * 1024 * 1024;
const COMPOSER_UPLOAD_MAX = 8;
const ACCEPTED_EXTENSIONS = DOCUMENT_ACCEPTED_EXTENSIONS.join(',');
const ACCEPTED_LABELS = `${DOCUMENT_ACCEPTED_TYPE_LABELS.slice(0, -1).join(', ')}, and ${DOCUMENT_ACCEPTED_TYPE_LABELS.at(-1)}`;

export interface ComposerUploadApi {
  createUploadSession(input: {
    files: Array<{
      fileId: string;
      name: string;
      mediaType: DocumentMediaType;
      sizeBytes: number;
      sha256: string;
      duplicateAction: 'keep_both';
    }>;
  }): Promise<DocumentUploadSession>;
  completeUploadFile(
    sessionId: string,
    fileId: string,
  ): Promise<DocumentUploadSessionFile>;
  cancelUploadSession(sessionId: string): Promise<void>;
  readiness?(
    file: DocumentUploadSessionFile,
  ): Promise<'processing' | 'ready' | 'failed'>;
}

export type ComposerUploadEntryState =
  'preparing' | 'uploading' | 'processing' | 'ready' | 'failed';

export interface ComposerUploadEntry {
  readonly key: string;
  readonly file: File;
  readonly fileId: string;
  readonly uploadSessionId?: string;
  readonly displayName: string;
  readonly mediaType: DocumentMediaType;
  readonly state: ComposerUploadEntryState;
  readonly progress: number;
  readonly error?: string;
  readonly readinessTimedOut?: boolean;
  readonly sent?: boolean;
  readonly documentId?: string;
  readonly documentVersionId?: string;
}

type UploadControl = {
  cancelled: boolean;
};

function uploadError(error: unknown): string {
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? (error as { status?: unknown }).status
      : undefined;
  if (status === 403) return 'You do not have permission to upload here.';
  return 'Upload failed. Try again.';
}

function refusalError(reason: string | null): string {
  if (reason === 'malware_detected')
    return 'Upload blocked because malware was detected.';
  if (reason === 'file_too_large') return 'The file is over the 50 MB limit.';
  if (reason === 'unsupported_type')
    return `Only ${ACCEPTED_LABELS} files are supported.`;
  return 'The server could not accept this file.';
}

function validateFile(file: File, activeCount: number): string | null {
  if (!accepts(file)) return `Only ${ACCEPTED_LABELS} files are supported.`;
  if (file.size > FILE_SIZE_MAX) return 'The file is over the 50 MB limit.';
  if (activeCount >= COMPOSER_UPLOAD_MAX)
    return 'You can attach up to 8 uploads to one message.';
  return null;
}

function referenceFor(
  entry: ComposerUploadEntry,
): ComposerDocumentUploadReference | null {
  if (!entry.uploadSessionId || entry.state === 'failed' || entry.sent)
    return null;
  return {
    uploadSessionId: entry.uploadSessionId,
    fileId: entry.fileId,
    ...(entry.documentId ? { documentId: entry.documentId } : {}),
    ...(entry.documentVersionId
      ? { documentVersionId: entry.documentVersionId }
      : {}),
    displayName: entry.displayName,
    mediaType: entry.mediaType,
    state:
      entry.state === 'ready'
        ? 'ready'
        : entry.state === 'processing'
          ? 'processing'
          : 'uploading',
  };
}

/** Composer-local upload lifecycle. One session per file keeps removal
 * honest: the existing upload API cancels sessions, not individual files, so
 * cancelling one pending chip can never cancel a sibling upload. */
export function useComposerUploads(
  api: ComposerUploadApi | null,
  options?: {
    uploader?: (
      url: string,
      file: File,
      sha256: string,
      onProgress?: (fraction: number) => void,
    ) => Promise<void>;
    onCompleted?: (file: DocumentUploadSessionFile) => void;
    readiness?: (
      file: DocumentUploadSessionFile,
    ) => Promise<'processing' | 'ready' | 'failed'>;
    pollIntervalMs?: number;
    readinessTimeoutMs?: number;
    sentRetentionMs?: number;
  },
) {
  const uploader = options?.uploader ?? xhrUpload;
  const onCompleted = options?.onCompleted;
  const readiness = options?.readiness ?? api?.readiness;
  const pollIntervalMs = options?.pollIntervalMs ?? 1_000;
  const readinessTimeoutMs =
    options?.readinessTimeoutMs ?? COMPOSER_DOCUMENT_READINESS_WAIT_MS + 5_000;
  const sentRetentionMs =
    options?.sentRetentionMs ?? COMPOSER_DOCUMENT_READINESS_WAIT_MS + 5_000;
  const [entries, setEntries] = useState<readonly ComposerUploadEntry[]>([]);
  const entriesRef = useRef(entries);
  const controlsRef = useRef(new Map<string, UploadControl>());
  const sentTimerRef = useRef<number | null>(null);

  const writeEntries = useCallback((next: readonly ComposerUploadEntry[]) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);

  const updateEntry = useCallback(
    (key: string, patch: Partial<ComposerUploadEntry>) => {
      writeEntries(
        entriesRef.current.map((entry) =>
          entry.key === key ? { ...entry, ...patch } : entry,
        ),
      );
    },
    [writeEntries],
  );

  const pollReadiness = useCallback(
    (key: string, file: DocumentUploadSessionFile) => {
      if (!readiness) return;
      const startedAt = Date.now();
      let attempt = 0;
      const poll = async () => {
        const control = controlsRef.current.get(key);
        if (control?.cancelled) return;
        try {
          const state = await readiness(file);
          if (controlsRef.current.get(key)?.cancelled) return;
          if (state === 'ready') {
            updateEntry(key, { state: 'ready', progress: 1 });
            return;
          }
          if (state === 'failed') {
            updateEntry(key, {
              state: 'failed',
              error: 'The server could not process this file.',
            });
            return;
          }
        } catch {
          // Transient detail/list failures are not upload failures; keep the
          // bounded status display honest by polling again.
        }
        if (Date.now() - startedAt >= readinessTimeoutMs) {
          updateEntry(key, { readinessTimedOut: true });
          return;
        }
        attempt += 1;
        const delay = Math.min(pollIntervalMs * 2 ** Math.min(attempt, 4), 5_000);
        window.setTimeout(() => void poll(), delay);
      };
      window.setTimeout(() => void poll(), pollIntervalMs);
    },
    [pollIntervalMs, readiness, readinessTimeoutMs, updateEntry],
  );

  const uploadOne = useCallback(
    async (entry: ComposerUploadEntry) => {
      if (!api) {
        updateEntry(entry.key, {
          state: 'failed',
          error: 'Uploads are not available here.',
        });
        return;
      }
      const control = controlsRef.current.get(entry.key);
      try {
        const sha256 = await sha256Hex(entry.file);
        if (control?.cancelled) return;
        const fileId = entry.fileId;
        const session = await api.createUploadSession({
          files: [
            {
              fileId,
              name: entry.file.name,
              mediaType: mediaTypeOf(entry.file),
              sizeBytes: entry.file.size,
              sha256,
              duplicateAction: 'keep_both',
            },
          ],
        });
        if (control?.cancelled) {
          void api.cancelUploadSession(session.id).catch(() => undefined);
          return;
        }
        const remote = session.files.find((file) => file.id === fileId);
        if (!remote?.uploadUrl) throw new Error('Missing upload URL');
        updateEntry(entry.key, {
          uploadSessionId: session.id,
          state: 'uploading',
          progress: 0,
        });
        await uploader(remote.uploadUrl, entry.file, sha256, (fraction) => {
          if (!control?.cancelled)
            updateEntry(entry.key, {
              state: 'uploading',
              progress: fraction,
            });
        });
        if (control?.cancelled) return;
        updateEntry(entry.key, { state: 'processing', progress: 1 });
        const completed = await api.completeUploadFile(session.id, fileId);
        if (control?.cancelled) return;
        if (completed.state === 'refused' || completed.state === 'cancelled') {
          updateEntry(entry.key, {
            state: 'failed',
            error: refusalError(completed.refusalReason),
          });
          return;
        }
        updateEntry(entry.key, {
          state: 'processing',
          progress: 1,
          ...(completed.documentId ? { documentId: completed.documentId } : {}),
          ...(completed.documentVersionId
            ? { documentVersionId: completed.documentVersionId }
            : {}),
        });
        onCompleted?.(completed);
        pollReadiness(entry.key, completed);
      } catch (error) {
        if (!control?.cancelled)
          updateEntry(entry.key, {
            state: 'failed',
            error: uploadError(error),
          });
      }
    },
    [api, onCompleted, pollReadiness, updateEntry, uploader],
  );

  const addFiles = useCallback(
    (files: readonly File[]) => {
      let activeCount = entriesRef.current.filter(
        (entry) => entry.state !== 'failed',
      ).length;
      const next: ComposerUploadEntry[] = [];
      for (const file of files) {
        const error = validateFile(file, activeCount);
        const mediaType = accepts(file)
          ? mediaTypeOf(file)
          : ('application/pdf' as const);
        const entry: ComposerUploadEntry = {
          key: crypto.randomUUID(),
          file,
          fileId: crypto.randomUUID(),
          displayName: file.name,
          mediaType,
          state: error ? 'failed' : 'preparing',
          progress: 0,
          ...(error ? { error } : {}),
        };
        if (!error) activeCount += 1;
        next.push(entry);
      }
      if (next.length === 0) return;
      for (const entry of next)
        if (entry.state !== 'failed')
          controlsRef.current.set(entry.key, { cancelled: false });
      writeEntries([...entriesRef.current, ...next]);
      for (const entry of next)
        if (entry.state !== 'failed') void uploadOne(entry);
    },
    [uploadOne, writeEntries],
  );

  const remove = useCallback(
    (key: string) => {
      const entry = entriesRef.current.find((item) => item.key === key);
      const control = controlsRef.current.get(key);
      if (control) control.cancelled = true;
      writeEntries(entriesRef.current.filter((item) => item.key !== key));
      if (entry?.uploadSessionId && entry.state !== 'processing')
        void api
          ?.cancelUploadSession(entry.uploadSessionId)
          .catch(() => undefined);
    },
    [api, writeEntries],
  );

  const references = useMemo(
    () =>
      entries.flatMap((entry) => {
        const reference = referenceFor(entry);
        return reference ? [reference] : [];
      }),
    [entries],
  );

  const clear = useCallback(() => {
    if (sentTimerRef.current !== null) {
      window.clearTimeout(sentTimerRef.current);
      sentTimerRef.current = null;
    }
    for (const control of controlsRef.current.values())
      control.cancelled = true;
    writeEntries([]);
  }, [writeEntries]);

  const clearSent = useCallback(() => {
    const sentKeys = new Set(
      entriesRef.current.flatMap((entry) => (entry.sent ? [entry.key] : [])),
    );
    for (const key of sentKeys) {
      const control = controlsRef.current.get(key);
      if (control) control.cancelled = true;
      controlsRef.current.delete(key);
    }
    writeEntries(entriesRef.current.filter((entry) => !entry.sent));
  }, [writeEntries]);

  const markSent = useCallback(() => {
    writeEntries(entriesRef.current.map((entry) => ({ ...entry, sent: true })));
    if (sentTimerRef.current !== null)
      window.clearTimeout(sentTimerRef.current);
    sentTimerRef.current = window.setTimeout(() => {
      sentTimerRef.current = null;
      clearSent();
    }, sentRetentionMs);
  }, [clearSent, sentRetentionMs, writeEntries]);

  useEffect(
    () => () => {
      if (sentTimerRef.current !== null)
        window.clearTimeout(sentTimerRef.current);
      for (const control of controlsRef.current.values())
        control.cancelled = true;
    },
    [],
  );

  return {
    entries,
    references,
    addFiles,
    remove,
    clear,
    markSent,
    hasPreparing: entries.some((entry) => entry.state === 'preparing'),
  };
}

export type ComposerUploadsState = ReturnType<typeof useComposerUploads>;

function extractionReadiness(
  status: string | null | undefined,
): 'processing' | 'ready' | 'failed' {
  if (status === 'ready') return 'ready';
  if (status === 'failed' || status === 'blocked') return 'failed';
  return 'processing';
}

export function createMatterComposerUploadApi(
  projectId: string,
  client: DocumentsApi = createDocumentsClient({ baseUrl: '/api' }),
): ComposerUploadApi {
  return {
    createUploadSession: (input) =>
      client.createUploadSession(projectId, input),
    completeUploadFile: (sessionId, fileId) =>
      client.completeUploadFile(projectId, sessionId, fileId),
    cancelUploadSession: (sessionId) =>
      client.cancelUploadSession(projectId, sessionId),
    readiness: async (file) => {
      if (!file.documentId) return 'processing';
      try {
        const detail = await client.detail(projectId, file.documentId);
        return extractionReadiness(detail.currentVersion?.status);
      } catch {
        return 'processing';
      }
    },
  };
}

export function createPersonalLibraryComposerUploadApi(
  client: LibraryApi = createLibraryClient({ baseUrl: '/api' }),
): ComposerUploadApi {
  return {
    createUploadSession: (input) =>
      client.createUploadSession('personal', 'files', input),
    completeUploadFile: (sessionId, fileId) =>
      client.completeUploadFile('personal', 'files', sessionId, fileId),
    cancelUploadSession: (sessionId) =>
      client.cancelUploadSession('personal', 'files', sessionId),
    readiness: async (file) => {
      if (!file.documentId) return 'processing';
      try {
        const result = await client.searchDocuments('personal', 'files', {
          documentId: file.documentId,
          limit: 1,
        });
        const document = result.items.find(
          (item) => item.id === file.documentId,
        );
        return extractionReadiness(document?.currentVersion?.status);
      } catch {
        return 'processing';
      }
    },
  };
}

function statusText(entry: ComposerUploadEntry): string {
  if (entry.state === 'failed') return entry.error ?? 'Upload failed.';
  if (entry.state === 'ready') return 'Ready';
  if (entry.state === 'processing')
    return entry.readinessTimedOut ? 'Still processing' : 'Processing…';
  const percent = Math.round(entry.progress * 100);
  return entry.progress > 0 ? `Uploading… ${percent}%` : 'Uploading…';
}

export function ComposerUploadChips({
  entries,
  onRemove,
}: {
  readonly entries: readonly ComposerUploadEntry[];
  readonly onRemove: (key: string) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <>
      {entries.map((entry) => (
        <div
          key={entry.key}
          data-composer-upload
          data-state={entry.state}
          className="flex min-w-0 items-center gap-2.5 self-start"
        >
          <span className="bg-muted border-border flex h-[30px] min-w-0 items-center gap-1.5 rounded-[9px] border py-0 pr-1 pl-2 text-[13px] font-medium">
            {entry.state === 'failed' ? (
              <FileTextIcon
                aria-hidden="true"
                className="text-destructive size-3.5 shrink-0"
              />
            ) : entry.state === 'ready' ? (
              <CheckCircle2Icon
                aria-hidden="true"
                className="size-3.5 shrink-0 text-emerald-700"
              />
            ) : (
              <Loader2Icon
                aria-hidden="true"
                className="text-muted-foreground size-3.5 shrink-0 animate-spin"
              />
            )}
            <span className="min-w-0 truncate">{entry.displayName}</span>
            {!entry.sent ? (
              <button
                type="button"
                aria-label="Remove upload"
                onClick={(event) => {
                  event.stopPropagation();
                  onRemove(entry.key);
                }}
                className="text-muted-foreground hover:text-foreground focus-visible:outline-ring -mr-0.5 inline-flex size-5 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1"
              >
                <XIcon aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
          </span>
          <span
            data-composer-upload-state
            className={cn(
              'min-w-0 truncate text-xs max-md:hidden',
              entry.state === 'failed'
                ? 'text-destructive'
                : 'text-muted-foreground',
            )}
          >
            {statusText(entry)}
          </span>
        </div>
      ))}
    </>
  );
}

/** Hidden file input plus either the composer's paperclip-sized button or the
 * row used inside the attach popover. The input value resets after every
 * selection so picking the same file twice still fires change. */
export function ComposerUploadButton({
  onFiles,
  disabled = false,
  disabledReason,
  variant = 'icon',
}: {
  readonly onFiles: (files: readonly File[]) => void;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly variant?: 'icon' | 'menu';
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (files.length > 0) onFiles(files);
  };
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPTED_EXTENSIONS}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={choose}
      />
      <button
        type="button"
        aria-label="Upload from computer"
        disabled={disabled}
        title={disabled ? disabledReason : undefined}
        onClick={() => inputRef.current?.click()}
        className={
          variant === 'menu'
            ? cn(
                'hover:bg-accent focus-visible:outline-ring flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium focus-visible:outline-2 disabled:opacity-50',
              )
            : cn(
                'text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:outline-ring inline-flex size-8 items-center justify-center rounded-full focus-visible:outline-2 disabled:opacity-40',
              )
        }
      >
        <UploadIcon aria-hidden="true" className="size-[15px] shrink-0" />
        {variant === 'menu' ? (
          <span className="min-w-0 flex-1">
            Upload from computer
            {disabled && disabledReason ? (
              <span className="text-muted-foreground block truncate text-xs font-normal">
                {disabledReason}
              </span>
            ) : null}
          </span>
        ) : null}
      </button>
    </>
  );
}
