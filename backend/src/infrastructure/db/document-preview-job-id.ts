import { createHash } from 'node:crypto';

// Same UUIDv5-style derivation as documentProcessJobId/documentOcrJobId with
// a distinct namespace: one preview job per document version per trigger
// generation — the initial enqueue and a redispatched outbox row converge on
// the same deterministic id.
const NAMESPACE = Buffer.from('b7a1c4d29e3f40a5b6c7d8e9f0a1b2c3', 'hex');

function derive(input: string): string {
  const hash = createHash('sha1').update(NAMESPACE).update(input).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function documentPreviewJobId(documentVersionId: string): string {
  return derive(`preview:${documentVersionId}`);
}

/** Editor retry re-queue ids carry the SQL-side generation (the retry
 * counter incremented by the requeue definer), so a double-clicked retry
 * inside one generation converges on one outbox row while a retry after a
 * later failure is a distinct job. */
export function documentPreviewRetryJobId(
  documentVersionId: string,
  generation: number,
): string {
  return derive(`preview-retry:${documentVersionId}:${generation}`);
}
