import { createHash } from 'node:crypto';

// Same UUIDv5-style derivation as chatCleanupJobId with a distinct namespace:
// one processing job per document version, ever — a repeat complete or a
// redispatched outbox row converges on the same deterministic id.
const NAMESPACE = Buffer.from('b7c1f2a43d5e4f6a9c8d0e1b2a3f4d5e', 'hex');

export function documentProcessJobId(documentVersionId: string): string {
  const hash = createHash('sha1')
    .update(NAMESPACE)
    .update(`process:${documentVersionId}`)
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
