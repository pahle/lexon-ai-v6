import { Readable } from 'node:stream';
import type { StoragePort } from './storage-port.js';
import {
  buildObjectHeader,
  decryptSegment,
  encryptSegment,
  generateBaseNonce,
  parseObjectHeader,
  segmentCountFor,
  OBJECT_HEADER_LENGTH,
  OBJECT_SEGMENT_SIZE,
  OBJECT_TAG_LENGTH,
  type ParsedObjectHeader,
} from './object-format.js';

/**
 * F7 task 4 — encrypted active-object access. Documents at rest are
 * LXONDOC1 segmented ciphertexts; this class is the only path that reads
 * or writes them. Range reads fetch the header plus exactly the segment
 * span the range touches — never the whole object — and decryption is
 * segment-aligned by construction, so plaintext memory stays bounded by
 * the span rather than the object.
 */
export interface ActiveObjectWriteInput {
  key: string;
  orgId: string;
  objectId: string;
  plaintextLength: number;
  plaintext: AsyncIterable<Uint8Array> | Uint8Array;
  dekId: string;
  dek: Uint8Array;
}
export interface ActiveObjectReadInput {
  key: string;
  orgId: string;
  objectId: string;
  dekId: string;
  dek: Uint8Array;
  range?: { start: number; endInclusive: number };
}

const STORED_SEGMENT = OBJECT_SEGMENT_SIZE + OBJECT_TAG_LENGTH;

function fail(): never {
  // Read/write errors carry no key material, no ciphertext, no plaintext.
  throw new Error('Encrypted object access failed');
}

function bindOrFail(
  header: ParsedObjectHeader,
  input: { objectId: string; dekId: string },
) {
  // The header is authenticated: a cross-object or cross-key swap fails
  // here before a single segment is decrypted, and GCM would fail anyway.
  if (
    Buffer.from(header.objectId).toString('hex') !==
      input.objectId.replaceAll('-', '') ||
    Buffer.from(header.dekId).toString('hex') !==
      input.dekId.replaceAll('-', '')
  )
    fail();
}

function segmentFloor(offset: number): number {
  return Math.floor(offset / OBJECT_SEGMENT_SIZE);
}

/** Stored byte range of segments [first, lastInclusive] within the object. */
function storedSpan(
  header: ParsedObjectHeader,
  first: number,
  lastInclusive: number,
): { start: number; endInclusive: number } {
  const start = OBJECT_HEADER_LENGTH + first * STORED_SEGMENT;
  const finalIndex = header.segmentCount - 1;
  const lastLength =
    lastInclusive === finalIndex
      ? header.plaintextLength -
        finalIndex * OBJECT_SEGMENT_SIZE +
        OBJECT_TAG_LENGTH
      : STORED_SEGMENT;
  const endInclusive =
    OBJECT_HEADER_LENGTH + lastInclusive * STORED_SEGMENT + lastLength - 1;
  return { start, endInclusive };
}

function decryptSpan(
  header: ParsedObjectHeader,
  dek: Uint8Array,
  bytes: Uint8Array,
  first: number,
  lastInclusive: number,
): Uint8Array[] {
  const segments: Uint8Array[] = [];
  let cursor = 0;
  for (let index = first; index <= lastInclusive; index += 1) {
    const isFinal = index === header.segmentCount - 1;
    const plainLength = isFinal
      ? header.plaintextLength - index * OBJECT_SEGMENT_SIZE
      : OBJECT_SEGMENT_SIZE;
    const storedLength = plainLength + OBJECT_TAG_LENGTH;
    if (cursor + storedLength > bytes.length) fail();
    segments.push(
      decryptSegment({
        dek,
        header,
        segmentIndex: index,
        encrypted: bytes.subarray(cursor, cursor + storedLength),
        isFinal,
      }),
    );
    cursor += storedLength;
  }
  return segments;
}

export class EncryptedObjectStorage {
  constructor(private readonly storage: StoragePort) {}

  async writeActive(input: ActiveObjectWriteInput): Promise<void> {
    const collected: Buffer[] = [];
    if (input.plaintext instanceof Uint8Array)
      collected.push(Buffer.from(input.plaintext));
    else
      for await (const chunk of input.plaintext)
        collected.push(Buffer.from(chunk));
    const plaintext = Buffer.concat(collected);
    if (plaintext.length !== input.plaintextLength) fail();
    const segmentCount = segmentCountFor(input.plaintextLength);
    const headerBytes = buildObjectHeader({
      dekId: new Uint8Array(
        Buffer.from(input.dekId.replaceAll('-', ''), 'hex'),
      ),
      objectId: new Uint8Array(
        Buffer.from(input.objectId.replaceAll('-', ''), 'hex'),
      ),
      baseNonce: generateBaseNonce(),
      plaintextLength: input.plaintextLength,
      segmentCount,
    });
    const header = parseObjectHeader(headerBytes);
    const parts: Uint8Array[] = [headerBytes];
    for (let index = 0; index < segmentCount; index += 1) {
      const isFinal = index === segmentCount - 1;
      const start = index * OBJECT_SEGMENT_SIZE;
      const end = Math.min(start + OBJECT_SEGMENT_SIZE, input.plaintextLength);
      parts.push(
        encryptSegment({
          dek: input.dek,
          header,
          segmentIndex: index,
          plaintext: new Uint8Array(plaintext.subarray(start, end)),
          isFinal,
        }),
      );
    }
    await this.storage.put(
      input.key,
      new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p)))),
    );
  }

  async #header(key: string): Promise<ParsedObjectHeader> {
    const bytes = await this.storage.get(key, {
      start: 0,
      endInclusive: OBJECT_HEADER_LENGTH - 1,
    });
    try {
      return parseObjectHeader(bytes);
    } catch {
      fail();
    }
  }

  /** Reads and binds only the authenticated object header. Derived document
   * objects do not have their plaintext length on document_versions, so the
   * content route uses this to establish Range totals without decrypting the
   * object body. */
  async headActive(
    input: Omit<ActiveObjectReadInput, 'range'>,
  ): Promise<{ plaintextLength: number }> {
    const header = await this.#header(input.key);
    bindOrFail(header, input);
    return { plaintextLength: header.plaintextLength };
  }

  async readActive(input: ActiveObjectReadInput): Promise<Uint8Array> {
    if (!input.range) {
      const whole = await this.storage.get(input.key);
      let header: ParsedObjectHeader;
      try {
        header = parseObjectHeader(whole.subarray(0, OBJECT_HEADER_LENGTH));
      } catch {
        fail();
      }
      bindOrFail(header, input);
      const segments = decryptSpan(
        header,
        input.dek,
        whole.subarray(OBJECT_HEADER_LENGTH),
        0,
        header.segmentCount - 1,
      );
      return new Uint8Array(Buffer.concat(segments.map((s) => Buffer.from(s))));
    }
    const { start, endInclusive } = input.range;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(endInclusive) ||
      start < 0 ||
      endInclusive < start
    )
      fail();
    const header = await this.#header(input.key);
    bindOrFail(header, input);
    if (endInclusive >= header.plaintextLength) fail();
    const first = segmentFloor(start);
    const last = segmentFloor(endInclusive);
    const span = storedSpan(header, first, last);
    const bytes = await this.storage.get(input.key, span);
    const segments = decryptSpan(header, input.dek, bytes, first, last);
    const joined = Buffer.concat(segments.map((s) => Buffer.from(s)));
    const offset = start - first * OBJECT_SEGMENT_SIZE;
    return new Uint8Array(
      joined.subarray(offset, offset + (endInclusive - start + 1)),
    );
  }

  async openActive(
    input: Omit<ActiveObjectReadInput, 'range'>,
  ): Promise<{ plaintextLength: number; stream: NodeJS.ReadableStream }> {
    const header = await this.#header(input.key);
    bindOrFail(header, input);
    const storage = this.storage;
    const key = input.key;
    const dek = input.dek;
    // Segment-at-a-time ranged reads: peak plaintext memory is one segment
    // regardless of object size.
    const stream = Readable.from(
      (async function* () {
        for (let index = 0; index < header.segmentCount; index += 1) {
          const span = storedSpan(header, index, index);
          const bytes = await storage.get(key, span);
          const [segment] = decryptSpan(header, dek, bytes, index, index);
          if (!segment) fail();
          yield segment;
        }
      })(),
    );
    return { plaintextLength: header.plaintextLength, stream };
  }
}
