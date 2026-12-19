import { createHash } from 'node:crypto';
import {
  DocumentWaitActivityDataSchema,
  type ComposerDocumentUploadReference,
  type DocumentWaitActivityData,
} from '@lexon/contracts';
import type { ComposerUploadWaitResult } from '../documents/index.js';

export const DOCUMENT_WAIT_TOOL_NAME = 'wait_for_documents';
export const DOCUMENT_WAIT_TOOL_VERSION = 1;
// Model tool occurrences count upward from zero within a step. The internal
// readiness receipt uses a disjoint high occurrence so it can share operation
// metadata (the design's no-new-table decision) without colliding with a real
// model proposal or changing model-visible operation ordering.
export const DOCUMENT_WAIT_CALL_OCCURRENCE = 1_000_000;

/** Retries must find the same operation occurrence/hash. The id is therefore
 * a UUID-shaped digest of the run id rather than a fresh random id. */
export function documentWaitOperationId(runId: string): string {
  const bytes = createHash('sha256')
    .update(`lexon.document-wait.${runId}`, 'utf8')
    .digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function documentRows(
  documents: readonly (ComposerDocumentUploadReference & {
    readonly outcome?: 'ready' | 'timed_out' | 'failed';
  })[],
) {
  return documents.map((document) => ({
    ...(document.documentVersionId
      ? { documentVersionId: document.documentVersionId }
      : {}),
    displayName: document.displayName,
    ...(document.outcome ? { outcome: document.outcome } : {}),
  }));
}

export function documentWaitStarted(
  operationId: string,
  documents: readonly ComposerDocumentUploadReference[],
): DocumentWaitActivityData {
  return DocumentWaitActivityDataSchema.parse({
    operationId,
    state: 'started',
    documents: documentRows(documents),
  });
}

export function documentWaitDone(
  operationId: string,
  result: ComposerUploadWaitResult,
): DocumentWaitActivityData {
  return DocumentWaitActivityDataSchema.parse({
    operationId,
    state: 'done',
    documents: documentRows(result.documents),
    elapsedMs: result.elapsedMs,
  });
}

export function documentWaitError(
  operationId: string,
  documents: readonly ComposerDocumentUploadReference[],
  errorKind: string,
): DocumentWaitActivityData {
  return DocumentWaitActivityDataSchema.parse({
    operationId,
    state: 'error',
    errorKind: errorKind.slice(0, 80),
    documents: documentRows(documents),
  });
}
