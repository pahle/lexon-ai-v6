import { createHash } from 'node:crypto';

const NAMESPACE = Buffer.from('43de69f20aa54b3d91564a826f4d5f31', 'hex');

/** Stable UUID v5 identity for one row unit in one tabular run generation. */
export function tabularExtractionJobId(runId: string, rowId: string): string {
  const hash = createHash('sha1')
    .update(NAMESPACE)
    .update(`tabular-extract:${runId}:${rowId}`)
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
