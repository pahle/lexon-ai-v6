import {
  COMPOSER_DOCUMENT_READINESS_WAIT_MS,
  type ComposerDocumentUploadReference,
} from '@lexon/contracts';
import {
  DocumentUploadRepository,
  type TenantSession,
} from '../../infrastructure/db/index.js';

export interface ComposerUploadReadinessRow {
  readonly fileState:
    | 'pending'
    | 'uploaded'
    | 'completing'
    | 'completed'
    | 'refused'
    | 'cancelled';
  readonly refusalReason: string | null;
  readonly resultingDocumentId: string | null;
  readonly resultingVersionId: string | null;
  readonly versionStatus: string | null;
}

export interface ComposerUploadWaitResult {
  readonly elapsedMs: number;
  readonly documents: readonly (ComposerDocumentUploadReference & {
    readonly outcome: 'ready' | 'timed_out' | 'failed';
  })[];
}

interface WaitOptions {
  readonly read: (
    uploadSessionId: string,
    fileId: string,
  ) => Promise<ComposerUploadReadinessRow | null>;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitMs?: number;
  readonly pollMs?: number;
}

function uploadState(
  row: ComposerUploadReadinessRow | null,
): ComposerDocumentUploadReference['state'] {
  if (!row) return 'failed';
  if (row.fileState === 'refused' || row.fileState === 'cancelled')
    return 'failed';
  if (row.fileState === 'pending' || row.fileState === 'uploaded')
    return 'uploading';
  if (row.versionStatus === 'ready') return 'ready';
  if (row.versionStatus === 'failed' || row.versionStatus === 'blocked')
    return 'failed';
  return 'processing';
}

function materialize(
  reference: ComposerDocumentUploadReference,
  row: ComposerUploadReadinessRow | null,
  outcome: 'ready' | 'timed_out' | 'failed',
) {
  return {
    ...reference,
    ...(row?.resultingDocumentId
      ? { documentId: row.resultingDocumentId }
      : {}),
    ...(row?.resultingVersionId
      ? { documentVersionId: row.resultingVersionId }
      : {}),
    state: uploadState(row),
    outcome,
  };
}

/** Bounded worker-side readiness wait. The clock and sleep are injectable so
 * timeout behavior is deterministic in tests; production uses the shared 90
 * second contract and a one-second database poll. */
export async function waitForComposerUploads(
  references: readonly ComposerDocumentUploadReference[],
  options: WaitOptions,
): Promise<ComposerUploadWaitResult> {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const waitMs = options.waitMs ?? COMPOSER_DOCUMENT_READINESS_WAIT_MS;
  const pollMs = options.pollMs ?? 1_000;
  const start = now();
  if (references.length === 0) return { elapsedMs: 0, documents: [] };

  while (true) {
    const rows = await Promise.all(
      references.map((reference) =>
        options.read(reference.uploadSessionId, reference.fileId),
      ),
    );
    const elapsed = Math.min(now() - start, waitMs);
    const terminal = rows.map((row) => {
      const state = uploadState(row);
      return state === 'ready' || state === 'failed';
    });
    if (terminal.every(Boolean)) {
      return {
        elapsedMs: elapsed,
        documents: references.map((reference, index) =>
          materialize(
            reference,
            rows[index] ?? null,
            uploadState(rows[index] ?? null) === 'ready' ? 'ready' : 'failed',
          ),
        ),
      };
    }
    if (elapsed >= waitMs) {
      return {
        elapsedMs: waitMs,
        documents: references.map((reference, index) => {
          const state = uploadState(rows[index] ?? null);
          return materialize(
            reference,
            rows[index] ?? null,
            state === 'ready'
              ? 'ready'
              : state === 'failed'
                ? 'failed'
                : 'timed_out',
          );
        }),
      };
    }
    await sleep(Math.min(pollMs, waitMs - elapsed));
  }
}

/** Model-facing readiness fact. It contains only display names and coarse
 * outcomes — never object keys, paths, prompts, or document text. */
export function composerUploadReadinessNote(
  result: ComposerUploadWaitResult,
): string | null {
  if (result.documents.length === 0) return null;
  const seconds = Math.max(1, Math.round(result.elapsedMs / 1_000));
  const lines = result.documents.map((document) => {
    if (document.outcome === 'ready')
      return `- ${document.displayName}: ready for search and reading in this run`;
    if (document.outcome === 'timed_out')
      return `- ${document.displayName}: still processing after ${seconds} seconds; unavailable in this run`;
    return `- ${document.displayName}: upload failed or was refused; unavailable in this run`;
  });
  return [
    'Server-generated composer upload readiness:',
    ...lines,
    'Do not claim to have read unavailable files. If any file is unavailable, name it and explain that it could not be read in this answer.',
  ].join('\n');
}

/** Tenant-scoped database probe used by the production worker. At most eight
 * composer references make the simple row-by-row read cheaper than a batch
 * abstraction, while RLS collapses cross-tenant or deleted rows to missing. */
export async function readComposerUploadRow(
  tx: TenantSession,
  uploadSessionId: string,
  fileId: string,
): Promise<ComposerUploadReadinessRow | null> {
  const uploads = new DocumentUploadRepository();
  const file = (await uploads.files(tx, uploadSessionId)).find(
    (candidate) => candidate.id === fileId,
  );
  if (!file) return null;
  const version = file.resultingVersionId
    ? await uploads.versionState(tx, file.resultingVersionId)
    : null;
  return {
    fileState: file.state,
    refusalReason: file.refusalReason,
    resultingDocumentId: file.resultingDocumentId,
    resultingVersionId: file.resultingVersionId,
    versionStatus: version?.status ?? null,
  };
}
