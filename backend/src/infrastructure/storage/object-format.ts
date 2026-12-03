import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * LXONDOC1 — the segmented encrypted object format for document bodies.
 *
 * Every object is independent: a random 12-byte base nonce per object, and
 * the per-segment nonce derived by XORing the big-endian segment index into
 * its final four bytes. Uniqueness across segments is structural, so a key
 * can never encrypt two different plaintexts under the same nonce inside
 * one object. The canonical header is authenticated additional data for
 * every segment together with the segment index and the final-segment
 * flag, which makes truncation, reordering, and header edits fail
 * authentication rather than silently altering plaintext.
 */
export const OBJECT_MAGIC = 'LXONDOC1';
export const OBJECT_FORMAT_VERSION = 1;
export const OBJECT_SEGMENT_SIZE = 65536;
export const OBJECT_TAG_LENGTH = 16;
export const OBJECT_HEADER_LENGTH = 74;
export const OBJECT_MAX_SEGMENTS = 2 ** 32;

const offsets = {
  magic: 0,
  version: 8,
  dekId: 10,
  objectId: 26,
  baseNonce: 42,
  segmentSize: 54,
  plaintextLength: 58,
  segmentCount: 66,
  headerLength: 70,
} as const;

export interface ObjectHeaderFields {
  dekId: Uint8Array;
  objectId: Uint8Array;
  baseNonce: Uint8Array;
  plaintextLength: number;
  segmentCount: number;
}

export interface ParsedObjectHeader {
  readonly bytes: Uint8Array;
  readonly version: number;
  readonly dekId: Uint8Array;
  readonly objectId: Uint8Array;
  readonly baseNonce: Uint8Array;
  readonly segmentSize: number;
  readonly plaintextLength: number;
  readonly segmentCount: number;
  readonly headerLength: number;
}

function fail(): never {
  // Format errors deliberately carry no object material.
  throw new Error('Malformed encrypted object');
}

function requireLength(name: string, value: Uint8Array, length: number) {
  if (value.length !== length)
    throw new Error(`${name} must be ${length} bytes`);
}

export function generateBaseNonce(): Uint8Array {
  return new Uint8Array(randomBytes(12));
}

export function segmentCountFor(plaintextLength: number): number {
  // The count travels in a u32 field, so at most 2^32-1 segments — and the
  // nonce space caps at 2^32 indexes regardless.
  const maxLength = (OBJECT_MAX_SEGMENTS - 1) * OBJECT_SEGMENT_SIZE;
  if (
    !Number.isSafeInteger(plaintextLength) ||
    plaintextLength < 1 ||
    plaintextLength > maxLength
  )
    fail();
  return Math.ceil(plaintextLength / OBJECT_SEGMENT_SIZE);
}

export function buildObjectHeader(fields: ObjectHeaderFields): Uint8Array {
  requireLength('dekId', fields.dekId, 16);
  requireLength('objectId', fields.objectId, 16);
  requireLength('baseNonce', fields.baseNonce, 12);
  if (segmentCountFor(fields.plaintextLength) !== fields.segmentCount) fail();
  const bytes = new Uint8Array(OBJECT_HEADER_LENGTH);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  bytes.set(new Uint8Array(Buffer.from(OBJECT_MAGIC, 'ascii')), offsets.magic);
  view.setUint16(offsets.version, OBJECT_FORMAT_VERSION);
  bytes.set(fields.dekId, offsets.dekId);
  bytes.set(fields.objectId, offsets.objectId);
  bytes.set(fields.baseNonce, offsets.baseNonce);
  view.setUint32(offsets.segmentSize, OBJECT_SEGMENT_SIZE);
  view.setBigUint64(offsets.plaintextLength, BigInt(fields.plaintextLength));
  view.setUint32(offsets.segmentCount, fields.segmentCount);
  view.setUint32(offsets.headerLength, OBJECT_HEADER_LENGTH);
  return bytes;
}

export function parseObjectHeader(bytes: Uint8Array): ParsedObjectHeader {
  if (bytes.length !== OBJECT_HEADER_LENGTH) fail();
  if (Buffer.from(bytes.subarray(0, 8)).toString('ascii') !== OBJECT_MAGIC)
    fail();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  if (view.getUint16(offsets.version) !== OBJECT_FORMAT_VERSION) fail();
  if (view.getUint32(offsets.segmentSize) !== OBJECT_SEGMENT_SIZE) fail();
  if (view.getUint32(offsets.headerLength) !== OBJECT_HEADER_LENGTH) fail();
  const plaintextLength = Number(view.getBigUint64(offsets.plaintextLength));
  const segmentCount = view.getUint32(offsets.segmentCount);
  if (!Number.isSafeInteger(plaintextLength)) fail();
  if (segmentCountFor(plaintextLength) !== segmentCount) fail();
  // Copy the slices: the caller may reuse or mutate the input buffer.
  return {
    bytes: new Uint8Array(bytes),
    version: OBJECT_FORMAT_VERSION,
    dekId: bytes.slice(offsets.dekId, offsets.objectId),
    objectId: bytes.slice(offsets.objectId, offsets.baseNonce),
    baseNonce: bytes.slice(offsets.baseNonce, offsets.segmentSize),
    segmentSize: OBJECT_SEGMENT_SIZE,
    plaintextLength,
    segmentCount,
    headerLength: OBJECT_HEADER_LENGTH,
  };
}

export function segmentNonce(
  baseNonce: Uint8Array,
  segmentIndex: number,
): Uint8Array {
  requireLength('baseNonce', baseNonce, 12);
  if (
    !Number.isSafeInteger(segmentIndex) ||
    segmentIndex < 0 ||
    segmentIndex >= OBJECT_MAX_SEGMENTS
  )
    fail();
  const nonce = new Uint8Array(baseNonce);
  // XOR the big-endian index into the final four bytes. Because the index
  // is unique per segment within an object, no two segments of one object
  // ever share a nonce.
  const b8 = nonce[8] ?? 0;
  const b9 = nonce[9] ?? 0;
  const b10 = nonce[10] ?? 0;
  const b11 = nonce[11] ?? 0;
  nonce[8] = b8 ^ ((segmentIndex >>> 24) & 0xff);
  nonce[9] = b9 ^ ((segmentIndex >>> 16) & 0xff);
  nonce[10] = b10 ^ ((segmentIndex >>> 8) & 0xff);
  nonce[11] = b11 ^ (segmentIndex & 0xff);
  return nonce;
}

function aad(
  header: Uint8Array,
  segmentIndex: number,
  isFinal: boolean,
): Uint8Array {
  const bytes = new Uint8Array(OBJECT_HEADER_LENGTH + 5);
  bytes.set(header, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  view.setUint32(OBJECT_HEADER_LENGTH, segmentIndex);
  view.setUint8(OBJECT_HEADER_LENGTH + 4, isFinal ? 1 : 0);
  return bytes;
}

function expectedPlaintextLength(
  header: ParsedObjectHeader,
  segmentIndex: number,
  isFinal: boolean,
): number {
  if (segmentIndex < 0 || segmentIndex >= header.segmentCount) fail();
  const finalIndex = header.segmentCount - 1;
  if (isFinal !== (segmentIndex === finalIndex)) fail();
  if (!isFinal) return OBJECT_SEGMENT_SIZE;
  const remainder = header.plaintextLength - finalIndex * OBJECT_SEGMENT_SIZE;
  if (remainder < 1 || remainder > OBJECT_SEGMENT_SIZE) fail();
  return remainder;
}

function parsed(header: Uint8Array | ParsedObjectHeader): ParsedObjectHeader {
  return 'plaintextLength' in header && 'bytes' in header
    ? (header as ParsedObjectHeader)
    : parseObjectHeader(header as Uint8Array);
}

export interface SegmentCryptoInput {
  dek: Uint8Array;
  header: Uint8Array | ParsedObjectHeader;
  segmentIndex: number;
  isFinal: boolean;
}

export function encryptSegment(
  input: SegmentCryptoInput & { plaintext: Uint8Array },
): Uint8Array {
  requireLength('dek', input.dek, 32);
  const header = parsed(input.header);
  if (
    input.plaintext.length !==
    expectedPlaintextLength(header, input.segmentIndex, input.isFinal)
  )
    fail();
  const cipher = createCipheriv(
    'aes-256-gcm',
    Buffer.from(input.dek),
    Buffer.from(segmentNonce(header.baseNonce, input.segmentIndex)),
  );
  cipher.setAAD(
    Buffer.from(aad(header.bytes, input.segmentIndex, input.isFinal)),
  );
  const body = Buffer.concat([
    cipher.update(Buffer.from(input.plaintext)),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return new Uint8Array(Buffer.concat([body, tag]));
}

export function decryptSegment(
  input: SegmentCryptoInput & { encrypted: Uint8Array },
): Uint8Array {
  requireLength('dek', input.dek, 32);
  const header = parsed(input.header);
  const plaintextLength = expectedPlaintextLength(
    header,
    input.segmentIndex,
    input.isFinal,
  );
  if (input.encrypted.length !== plaintextLength + OBJECT_TAG_LENGTH) fail();
  const body = input.encrypted.subarray(
    0,
    input.encrypted.length - OBJECT_TAG_LENGTH,
  );
  const tag = input.encrypted.subarray(
    input.encrypted.length - OBJECT_TAG_LENGTH,
  );
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(input.dek),
    Buffer.from(segmentNonce(header.baseNonce, input.segmentIndex)),
  );
  decipher.setAAD(
    Buffer.from(aad(header.bytes, input.segmentIndex, input.isFinal)),
  );
  decipher.setAuthTag(Buffer.from(tag));
  try {
    return new Uint8Array(
      Buffer.concat([decipher.update(Buffer.from(body)), decipher.final()]),
    );
  } catch {
    // GCM authentication failure — never surface plaintext or causes.
    throw new Error('Encrypted object authentication failed');
  }
}
