// F7 task 11 / prototype r19 — the upload dialog. Drop zone plus picker,
// client-side prevalidation (the shared PDF/DOCX/DOC/image accepted list, 50 MB
// per file, 20 files, 500 MB per session) with refusals named inline without failing the batch,
// duplicate names resolved per file with the Keep both / New version
// segment, per-file progress, and cancel-session semantics when the
// dialog closes mid-upload. Files queue when dropped and the batch starts
// when the user commits with the footer Upload action — r19 draws rows
// sitting Queued under an active Upload button, which only a manual start
// renders honestly. Flow per the design spec: create the session with
// client-generated file ids and browser-computed SHA-256, PUT each file
// to its presigned URL with the exact declared content type, complete
// each file, then report completion so the table invalidates.
'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FC,
} from 'react';
import {
  CircleAlertIcon,
  ClockIcon,
  FileIcon,
  Loader2Icon,
  UploadIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import type { DocumentsApi } from '@/lib/documents-api';
import {
  DOCUMENT_ACCEPTED_EXTENSIONS,
  DOCUMENT_ACCEPTED_TYPE_LABELS,
  DOCUMENT_ACCEPTED_TYPES,
  type DocumentMediaType,
} from '@lexon/contracts';
import { UPLOAD_DROP_LINE, UPLOAD_LIMITS_LINE } from './upload-copy';

const FILE_SIZE_MAX = 50 * 1024 * 1024;
const BATCH_SIZE_MAX = 500 * 1024 * 1024;
const FILE_COUNT_MAX = 20;

const MEDIA_TYPES = new Set<string>(
  DOCUMENT_ACCEPTED_TYPES.map((type) => type.mediaType),
);
// r20-approved refusal copy uses the serial "and": "PDF, DOCX, DOC, PNG,
// JPEG, and TIFF".
const ACCEPTED_LABELS_SERIAL_AND = `${DOCUMENT_ACCEPTED_TYPE_LABELS.slice(
  0,
  -1,
).join(', ')}, and ${DOCUMENT_ACCEPTED_TYPE_LABELS.at(-1)}`;
const ACCEPTED_EXTENSIONS = DOCUMENT_ACCEPTED_EXTENSIONS.join(',');

function accepts(file: File): boolean {
  if (MEDIA_TYPES.has(file.type)) return true;
  const lower = file.name.toLowerCase();
  return DOCUMENT_ACCEPTED_EXTENSIONS.some((extension) =>
    lower.endsWith(extension),
  );
}

function mediaTypeOf(file: File): DocumentMediaType {
  if (MEDIA_TYPES.has(file.type)) return file.type as DocumentMediaType;
  const lower = file.name.toLowerCase();
  const matched = DOCUMENT_ACCEPTED_TYPES.find((type) =>
    type.extensions.some((extension) => lower.endsWith(extension)),
  );
  return (matched?.mediaType ?? 'application/pdf') as DocumentMediaType;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
}

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    await file.arrayBuffer(),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** XHR PUT with upload progress — fetch cannot report upload progress.
 * The presigned URL signs the checksum header, so the upload must carry
 * x-amz-checksum-sha256 (base64 of the raw digest) exactly as declared at
 * session creation — without it the object store rejects the write. */
export function xhrUpload(
  url: string,
  file: File,
  sha256hex: string,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('content-type', mediaTypeOf(file));
    xhr.setRequestHeader(
      'x-amz-checksum-sha256',
      btoa(
        String.fromCharCode(
          ...new Uint8Array(
            (sha256hex.match(/../g) ?? []).map((byte) => parseInt(byte, 16)),
          ),
        ),
      ),
    );
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0)
        onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed with status ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.send(file);
  });
}

export type Uploader = (
  url: string,
  file: File,
  sha256hex: string,
  onProgress?: (fraction: number) => void,
) => Promise<void>;

type EntryState =
  | 'choice'
  | 'queued'
  | 'uploading'
  | 'completing'
  | 'done'
  | 'refused'
  | 'error';

interface Entry {
  readonly key: string;
  readonly file: File;
  readonly state: EntryState;
  readonly progress: number;
  readonly refusal?: string;
  readonly duplicateOf?: string;
  readonly duplicateNote?: string;
  readonly decision?: 'keep_both' | 'upload_as_new_version';
}

function validate(
  file: File,
  acceptedCount: number,
  acceptedBytes: number,
): string | null {
  if (!accepts(file)) return `Only ${ACCEPTED_LABELS_SERIAL_AND} are supported`;
  if (file.size > FILE_SIZE_MAX) return 'Over the 50 MB file limit';
  if (acceptedCount >= FILE_COUNT_MAX) return 'Over the 20-file session limit';
  if (acceptedBytes + file.size > BATCH_SIZE_MAX)
    return 'Over the 500 MB session limit';
  return null;
}

export const UploadDialog: FC<{
  client: DocumentsApi;
  projectId: string;
  folderId?: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documents: Array<{
    id: string;
    displayName: string;
    versionNumber?: number;
    status?: string;
  }>;
  uploader?: Uploader;
  onComplete?: () => void;
}> = ({
  client,
  projectId,
  folderId,
  open,
  onOpenChange,
  documents,
  uploader = xhrUpload,
  onComplete,
}) => {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [finished, setFinished] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const startedRef = useRef(false);

  const reset = useCallback(() => {
    setEntries([]);
    setSessionId(null);
    setUploading(false);
    setFinished(false);
    startedRef.current = false;
  }, []);

  const close = useCallback(() => {
    if (sessionId !== null && !finished) {
      void client
        .cancelUploadSession(projectId, sessionId)
        .catch(() => undefined);
    }
    reset();
    onOpenChange(false);
  }, [client, projectId, sessionId, finished, reset, onOpenChange]);

  const addFiles = useCallback(
    (files: File[]) => {
      setEntries((current) => {
        const next = [...current];
        let acceptedCount = next.filter(
          (entry) => entry.state !== 'refused',
        ).length;
        let acceptedBytes = next
          .filter((entry) => entry.state !== 'refused')
          .reduce((total, entry) => total + entry.file.size, 0);
        for (const file of files) {
          const refusal = validate(file, acceptedCount, acceptedBytes);
          if (refusal !== null) {
            next.push({
              key: crypto.randomUUID(),
              file,
              state: 'refused',
              progress: 0,
              refusal,
            });
            continue;
          }
          acceptedCount += 1;
          acceptedBytes += file.size;
          const duplicate = documents.find(
            (doc) => doc.displayName.toLowerCase() === file.name.toLowerCase(),
          );
          next.push({
            key: crypto.randomUUID(),
            file,
            state: duplicate ? 'choice' : 'queued',
            progress: 0,
            ...(duplicate ? { duplicateOf: duplicate.id } : {}),
            ...(duplicate?.versionNumber !== undefined &&
            duplicate?.status !== undefined
              ? {
                  duplicateNote: `(v${duplicate.versionNumber}, ${duplicate.status})`,
                }
              : {}),
          });
        }
        return next;
      });
    },
    [documents],
  );

  const resolveChoice = useCallback(
    (key: string, decision: 'keep_both' | 'upload_as_new_version') => {
      setEntries((current) =>
        current.map((entry) =>
          entry.key === key ? { ...entry, decision } : entry,
        ),
      );
    },
    [],
  );

  // The batch machine. Started by the footer Upload action (startBatch);
  // the effect body is the machine itself so mid-upload additions and the
  // completion detection read committed state, never closure captures.
  const startBatch = useCallback(() => {
    if (uploading || startedRef.current) return;
    setEntries((current) => {
      // Synchronous gate mirrored in the render-disabled logic; the async
      // machine below re-reads state through the effect.
      void current;
      return current;
    });
    startedRef.current = true;
    setUploading(true);
    void (async () => {
      try {
        const queued = entriesRef.current.filter(
          (entry) => entry.state === 'queued' || entry.state === 'choice',
        );
        // Sequential hashing per the bounded-memory rule: one file buffer
        // in flight at a time — never 20 parallel digests of 50 MB files.
        const manifests: Array<{
          entry: (typeof queued)[number];
          fileId: string;
          sha256: string;
        }> = [];
        for (const entry of queued) {
          manifests.push({
            entry,
            fileId: crypto.randomUUID(),
            sha256: await sha256Hex(entry.file),
          });
        }
        if (manifests.length === 0) {
          setUploading(false);
          startedRef.current = false;
          return;
        }
        const session = await client.createUploadSession(projectId, {
          ...(folderId !== undefined ? { folderId } : {}),
          files: manifests.map(({ entry, fileId, sha256 }) => ({
            fileId,
            name: entry.file.name,
            mediaType: mediaTypeOf(entry.file),
            sizeBytes: entry.file.size,
            sha256,
            duplicateAction: entry.decision ?? 'keep_both',
            ...(entry.decision === 'upload_as_new_version' &&
            entry.duplicateOf !== undefined
              ? { targetDocumentId: entry.duplicateOf }
              : {}),
          })),
        });
        setSessionId(session.id);
        for (const { entry, fileId, sha256 } of manifests) {
          const remote = session.files.find((file) => file.id === fileId);
          if (!remote?.uploadUrl) throw new Error('Missing upload URL');
          setEntries((current) =>
            current.map((item) =>
              item.key === entry.key
                ? { ...item, state: 'uploading', progress: 0 }
                : item,
            ),
          );
          await uploader(remote.uploadUrl, entry.file, sha256, (fraction) => {
            setEntries((current) =>
              current.map((item) =>
                item.key === entry.key ? { ...item, progress: fraction } : item,
              ),
            );
          });
          setEntries((current) =>
            current.map((item) =>
              item.key === entry.key
                ? { ...item, state: 'completing', progress: 1 }
                : item,
            ),
          );
          await client.completeUploadFile(projectId, session.id, fileId);
          setEntries((current) =>
            current.map((item) =>
              item.key === entry.key ? { ...item, state: 'done' } : item,
            ),
          );
        }
        setUploading(false);
        // Release the machine: the completion effect re-evaluates the
        // committed state. Without this reset the dialog processed exactly
        // one batch per lifetime — anything later sat queued forever.
        startedRef.current = false;
      } catch {
        setUploading(false);
        startedRef.current = false;
        setEntries((current) =>
          current.map((item) =>
            item.state === 'uploading' ||
            item.state === 'completing' ||
            item.state === 'queued' ||
            item.state === 'choice'
              ? { ...item, state: 'error' }
              : item,
          ),
        );
      }
    })();
  }, [client, projectId, folderId, uploader, uploading]);

  // entriesRef lets the async machine read the committed entries at start
  // without reclosing over stale state.
  const entriesRef = useRef<Entry[]>(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  // The parent closes the dialog on completion — a controlled close never
  // fires the dialog's onOpenChange, so close() and its reset never run.
  // Without this reset `finished` stays latched and stale done entries pile
  // up: the next batch can never complete (the completion effect early-
  // returns on the latched flag) and the dialog never closes again.
  const wasOpenRef = useRef(open);
  useEffect(() => {
    if (open && !wasOpenRef.current) reset();
    wasOpenRef.current = open;
  }, [open, reset]);

  // Completion detection is state-driven: nothing queued or in flight, at
  // least one entry done, no error — the batch is complete and the parent
  // closes the dialog. Refused-only batches never started a session and
  // must not fire onComplete; entries still queued (added mid-upload and
  // not yet committed) keep the dialog open. The fired latch re-arms as
  // soon as anything is queued or in flight again, so a second batch in
  // the same open dialog completes too.
  const completionFiredRef = useRef(false);
  useEffect(() => {
    if (!open || entries.length === 0) return;
    const inFlight = entries.some(
      (entry) => entry.state === 'uploading' || entry.state === 'completing',
    );
    const pending = entries.some(
      (entry) => entry.state === 'queued' || entry.state === 'choice',
    );
    if (inFlight || pending) {
      completionFiredRef.current = false;
      return;
    }
    if (completionFiredRef.current) return;
    if (
      entries.some((entry) => entry.state === 'done') &&
      !entries.some((entry) => entry.state === 'error')
    ) {
      completionFiredRef.current = true;
      setFinished(true);
      onComplete?.();
    }
  }, [entries, open, onComplete]);

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) addFiles(files);
    },
    [addFiles],
  );

  const queuedCount = entries.filter(
    (entry) => entry.state === 'queued' || entry.state === 'choice',
  ).length;
  // Owner ruling 2026-12-05: Keep both is the pressed default per file and
  // Upload is not gated on an explicit duplicate click.
  const uploadDisabled = uploading || queuedCount === 0;
  const hasRows = entries.length > 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <DialogContent
        className="w-[calc(100%-24px)] gap-2 md:max-w-[min(620px,calc(100%-32px))]"
        aria-describedby={undefined}
      >
        <DialogTitle>Upload documents</DialogTitle>
        <div
          data-dropzone
          className="border-input mt-3 flex flex-col items-center gap-1.5 rounded-[12px] border border-dashed px-4 py-[26px] text-center"
          onDrop={onDrop}
          onDragOver={(event) => event.preventDefault()}
        >
          <UploadIcon className="text-muted-foreground size-5" aria-hidden />
          <b className="text-foreground text-sm font-medium">
            {UPLOAD_DROP_LINE}
          </b>
          <span className="text-muted-foreground text-[13px]">or</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => inputRef.current?.click()}
          >
            Choose files
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            multiple
            className="sr-only"
            aria-label="Choose files to upload"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              if (files.length > 0) addFiles(files);
              event.target.value = '';
            }}
          />
        </div>
        {hasRows && (
          <ul className="mt-1 flex max-h-[280px] flex-col gap-1.5 overflow-auto">
            {entries.map((entry) => (
              <li
                key={entry.key}
                className="border-border flex items-start gap-2.5 rounded-[10px] border px-3 py-2.5"
              >
                <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-full">
                  <FileIcon className="size-3.5" aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <b className="truncate text-[13.5px] font-[550]">
                    {entry.file.name}
                  </b>
                  <small className="text-muted-foreground text-xs">
                    {formatSize(entry.file.size)}
                  </small>
                  {(entry.state === 'uploading' ||
                    entry.state === 'completing') && (
                    <>
                      <span
                        role="progressbar"
                        aria-label={`Upload progress for ${entry.file.name}`}
                        aria-valuenow={Math.round(entry.progress * 100)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="bg-muted mt-0.5 block h-[5px] overflow-hidden rounded-full"
                      >
                        <span
                          className="bg-primary block h-full transition-[width]"
                          style={{ width: `${entry.progress * 100}%` }}
                        />
                      </span>
                      <small className="text-muted-foreground text-xs">
                        {Math.round(entry.progress * 100)}%
                      </small>
                    </>
                  )}
                  {entry.state === 'queued' && (
                    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[12.5px]">
                      <ClockIcon className="size-3.5" aria-hidden />
                      Queued
                    </span>
                  )}
                  {entry.state === 'refused' && (
                    <span className="text-destructive inline-flex items-center gap-1.5 text-[12.5px]">
                      <CircleAlertIcon className="size-3.5" aria-hidden />
                      {entry.refusal}
                    </span>
                  )}
                  {entry.state === 'error' && (
                    <span className="text-destructive inline-flex items-center gap-1.5 text-[12.5px]">
                      <CircleAlertIcon className="size-3.5" aria-hidden />
                      Upload failed
                    </span>
                  )}
                  {entry.state === 'done' && (
                    <span className="text-muted-foreground text-[12.5px]">
                      Uploaded
                    </span>
                  )}
                  {entry.state === 'choice' && (
                    <span className="mt-0.5 flex flex-col gap-2">
                      <span className="text-foreground inline-flex items-center gap-1.5 text-[12.5px]">
                        <CircleAlertIcon className="size-3.5" aria-hidden />A
                        document with this name exists{' '}
                        {entry.duplicateNote ?? ''}
                      </span>
                      <span
                        role="group"
                        aria-label="Duplicate handling"
                        className="border-input bg-muted/60 flex w-fit items-center gap-0.5 rounded-[9px] border p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={
                            (entry.decision ?? 'keep_both') === 'keep_both'
                          }
                          className="hover:bg-background rounded-[7px] px-3 py-[5px] text-[12.5px] aria-pressed:bg-background aria-pressed:font-[550] aria-pressed:text-foreground aria-pressed:shadow-sm"
                          onClick={() => resolveChoice(entry.key, 'keep_both')}
                        >
                          Keep both
                        </button>
                        <button
                          type="button"
                          aria-pressed={
                            entry.decision === 'upload_as_new_version'
                          }
                          className="text-muted-foreground hover:bg-background rounded-[7px] px-3 py-[5px] text-[12.5px] aria-pressed:bg-background aria-pressed:font-[550] aria-pressed:text-foreground aria-pressed:shadow-sm"
                          onClick={() =>
                            resolveChoice(entry.key, 'upload_as_new_version')
                          }
                        >
                          New version
                        </button>
                      </span>
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground text-xs">
            {hasRows
              ? 'Lexon scans every file for malware before anyone can open it.'
              : UPLOAD_LIMITS_LINE}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            {uploading ? (
              // DS pending pattern (LEX-DS-001): the busy action keeps its
              // full primary colour with a 16px spinner and the busy label —
              // never the washed-out disabled look.
              <Button type="button" aria-disabled="true">
                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                Uploading…
              </Button>
            ) : (
              <Button
                type="button"
                disabled={uploadDisabled}
                onClick={startBatch}
              >
                <UploadIcon className="size-4" aria-hidden />
                Upload
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
