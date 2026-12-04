// F7 task 11 / prototype r19 — the upload dialog. Drop zone plus picker,
// client-side prevalidation (PDF or DOCX, 50 MB per file, 20 files, 500 MB
// per batch) with refusals named inline without failing the batch,
// duplicate names resolved per file with Keep both / Upload as new
// version, per-file progress, and cancel-session semantics when the
// dialog closes mid-upload. Flow per the design spec: create the session
// with client-generated file ids and browser-computed SHA-256, PUT each
// file to its presigned URL with the exact declared content type,
// complete each file, then report completion so the table invalidates.
'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FC,
} from 'react';
import { FileIcon, UploadCloudIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DocumentsApi } from '@/lib/documents-api';

const FILE_SIZE_MAX = 50 * 1024 * 1024;
const BATCH_SIZE_MAX = 500 * 1024 * 1024;
const FILE_COUNT_MAX = 20;

const MEDIA_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

function accepts(file: File): boolean {
  if (MEDIA_TYPES.has(file.type)) return true;
  const lower = file.name.toLowerCase();
  return lower.endsWith('.pdf') || lower.endsWith('.docx');
}

function mediaTypeOf(
  file: File,
):
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' {
  if (MEDIA_TYPES.has(file.type))
    return file.type as
      | 'application/pdf'
      | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return file.name.toLowerCase().endsWith('.pdf')
    ? 'application/pdf'
    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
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
  readonly decision?: 'keep_both' | 'upload_as_new_version';
}

function validate(
  file: File,
  acceptedCount: number,
  acceptedBytes: number,
): string | null {
  if (!accepts(file)) return 'Unsupported type — PDF or DOCX only';
  if (file.size > FILE_SIZE_MAX) return 'Over the size limit of 50 MB per file';
  if (acceptedCount >= FILE_COUNT_MAX)
    return 'Over the limit of 20 files per batch';
  if (acceptedBytes + file.size > BATCH_SIZE_MAX)
    return 'Over the batch limit of 500 MB';
  return null;
}

export const UploadDialog: FC<{
  client: DocumentsApi;
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documents: Array<{ id: string; displayName: string }>;
  uploader?: Uploader;
  onComplete?: () => void;
}> = ({
  client,
  projectId,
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
          entry.key === key ? { ...entry, state: 'queued', decision } : entry,
        ),
      );
    },
    [],
  );

  // Start the upload once every choice is resolved and at least one file is
  // queued. Runs once per batch via startedRef.
  useEffect(() => {
    if (!open || uploading || startedRef.current) return;
    if (entries.length === 0) return;
    if (entries.some((entry) => entry.state === 'choice')) return;
    const queued = entries.filter((entry) => entry.state === 'queued');
    if (queued.length === 0) {
      // Nothing left to process: when a batch actually ran (at least one
      // entry reached a post-upload state) the dialog is complete. Refused-
      // only batches never started a session and must not fire onComplete.
      const inFlight = entries.some(
        (entry) => entry.state === 'uploading' || entry.state === 'completing',
      );
      if (
        !inFlight &&
        !finished &&
        entries.some((entry) => entry.state === 'done') &&
        !entries.some((entry) => entry.state === 'error')
      ) {
        setFinished(true);
        onComplete?.();
      }
      return;
    }
    startedRef.current = true;
    setUploading(true);

    void (async () => {
      try {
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
        const session = await client.createUploadSession(projectId, {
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
        // Release the machine: the effect re-evaluates the committed state
        // and either restarts for entries dropped mid-upload or completes
        // the dialog. Without this reset the dialog processed exactly one
        // batch per lifetime — anything later sat queued forever.
        startedRef.current = false;
      } catch {
        setUploading(false);
        startedRef.current = false;
        setEntries((current) =>
          current.map((item) =>
            item.state === 'uploading' ||
            item.state === 'completing' ||
            item.state === 'queued'
              ? { ...item, state: 'error' }
              : item,
          ),
        );
      }
    })();
  }, [
    entries,
    open,
    uploading,
    finished,
    client,
    projectId,
    uploader,
    onComplete,
  ]);

  const onDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length > 0) addFiles(files);
    },
    [addFiles],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
        else onOpenChange(true);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload documents</DialogTitle>
          <DialogDescription>
            Files are scanned for malware before they become searchable.
          </DialogDescription>
        </DialogHeader>
        <div
          data-dropzone
          className="border-border flex flex-col items-center gap-2 rounded-[10px] border border-dashed px-4 py-8 text-center"
          onDrop={onDrop}
          onDragOver={(event) => event.preventDefault()}
        >
          <UploadCloudIcon
            className="text-muted-foreground size-6"
            aria-hidden
          />
          <p className="text-muted-foreground text-sm">Drop files here or</p>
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
            accept=".pdf,.docx"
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
        {entries.length > 0 && (
          <ul className="flex flex-col gap-2">
            {entries.map((entry) => (
              <li key={entry.key} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <FileIcon
                    className="text-muted-foreground size-4"
                    aria-hidden
                  />
                  <span className="flex-1 truncate text-sm">
                    {entry.file.name}
                  </span>
                  {entry.state === 'refused' && (
                    <span className="text-destructive text-xs">
                      {entry.refusal}
                    </span>
                  )}
                  {entry.state === 'error' && (
                    <span className="text-destructive text-xs">
                      Upload failed
                    </span>
                  )}
                  {entry.state === 'done' && (
                    <span className="text-muted-foreground text-xs">
                      Uploaded
                    </span>
                  )}
                </div>
                {(entry.state === 'uploading' ||
                  entry.state === 'completing') && (
                  <progress
                    role="progressbar"
                    aria-label={`Upload progress for ${entry.file.name}`}
                    value={entry.progress}
                    max={1}
                    className="h-1.5 w-full"
                  />
                )}
                {entry.state === 'choice' && (
                  <div className="flex items-center gap-2 pl-6">
                    <span className="text-muted-foreground flex-1 text-xs">
                      A document named “{entry.file.name}” already exists.
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => resolveChoice(entry.key, 'keep_both')}
                    >
                      Keep both
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        resolveChoice(entry.key, 'upload_as_new_version')
                      }
                    >
                      Upload as new version
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <DialogFooter className="items-center! justify-between!">
          <p className="text-muted-foreground text-xs">
            PDF or DOCX · up to 50 MB per file · 20 files · 500 MB per batch
          </p>
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
