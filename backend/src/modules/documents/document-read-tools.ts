import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const fallbackSecret = randomBytes(32).toString('base64url');
const payloadSchema = z.strictObject({
  v: z.literal(1),
  documentVersionId: z.uuid(),
  nextChunkIndex: z.number().int().nonnegative(),
  positionKind: z.enum(['page', 'chunk']),
  byteOffset: z.number().int().nonnegative().default(0),
});
export type DocumentReadContinuationPayload = z.infer<typeof payloadSchema>;

function secret() {
  return process.env.DOCUMENT_OBJECT_KEK || fallbackSecret;
}
function sign(payload: string) {
  return createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function encodeDocumentReadContinuation(
  input: Omit<DocumentReadContinuationPayload, 'v'>,
): string {
  const payload = Buffer.from(
    JSON.stringify(payloadSchema.parse({ v: 1, ...input })),
    'utf8',
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** Continuation tokens are fail-closed authorization-neutral positions: any
 * malformed shape or signature mismatch is rejected before SQL executes. */
export function decodeDocumentReadContinuation(
  token: string,
  documentVersionId: string,
): DocumentReadContinuationPayload | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    return null;
  try {
    const parsed = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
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
