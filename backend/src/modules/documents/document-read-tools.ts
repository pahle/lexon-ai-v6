import { z } from 'zod';

const nonnegativeInteger = z.number().int().nonnegative();
const payloadSchema = z.strictObject({
  v: z.literal(1),
  documentVersionId: z.uuid(),
  pageKey: nonnegativeInteger,
  paragraphKey: nonnegativeInteger,
  charKey: nonnegativeInteger,
  chunkIndex: nonnegativeInteger,
  positionKind: z.enum(['page', 'chunk']),
  byteOffset: nonnegativeInteger.default(0),
});
export type DocumentReadContinuationPayload = z.infer<typeof payloadSchema>;

export function encodeDocumentReadContinuation(
  input: Omit<DocumentReadContinuationPayload, 'v'>,
): string {
  return Buffer.from(
    JSON.stringify(payloadSchema.parse({ v: 1, ...input })),
    'utf8',
  ).toString('base64url');
}

/** Continuation tokens are authorization-neutral logical positions. They are
 * not signed because every read is reauthorized in SQL; a malformed or
 * cross-version token is simply invalid and fails closed. */
export function decodeDocumentReadContinuation(
  token: string,
  documentVersionId: string,
): DocumentReadContinuationPayload | null {
  try {
    const parsed = payloadSchema.safeParse(
      JSON.parse(Buffer.from(token, 'base64url').toString('utf8')),
    );
    return parsed.success && parsed.data.documentVersionId === documentVersionId
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

export function utf8BytePrefix(text: string, byteStart: number, byteEnd: number) {
  return Buffer.from(text, 'utf8').subarray(byteStart, byteEnd).toString('utf8');
}
