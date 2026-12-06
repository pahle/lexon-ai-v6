import { createHash } from 'node:crypto';

// One cleanup job per document, ever — deletion is permanent, so a repeated
// dispatch of the same outbox row converges on the same deterministic id.
// Distinct namespace from documentProcessJobId; same UUIDv5-style derivation
// as chatCleanupJobId.
const NAMESPACE = Buffer.from('c4e2a1f57b3d4e698f0a1b2c3d4e5f60', 'hex');

export function documentCleanupJobId(documentId: string): string {
  const hash = createHash('sha1')
    .update(NAMESPACE)
    .update(`cleanup:${documentId}`)
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
