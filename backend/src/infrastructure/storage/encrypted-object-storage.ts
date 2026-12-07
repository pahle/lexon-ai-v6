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
    // Large OCR checkpoints are multi-hundred-megabyte objects inside a hard
    // 3 GiB cgroup. Encrypt one 64 KiB segment at a time straight into the
    // storage stream: neither a second plaintext copy nor a whole-object
    // ciphertext buffer is ever materialized in the worker.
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

    const plaintextSegments = async function* (): AsyncGenerator<Uint8Array> {
      if (input.plaintext instanceof Uint8Array) {
        for (
          let start = 0;
          start < input.plaintext.length;
          start += OBJECT_SEGMENT_SIZE
        ) {
          yield input.plaintext.subarray(
            start,
            Math.min(start + OBJECT_SEGMENT_SIZE, input.plaintext.length),
          );
        }
        return;
      }
      let pending = new Uint8Array();
      for await (const chunk of input.plaintext) {
        let bytes =
          pending.length === 0
            ? chunk
            : new Uint8Array(
                Buffer.concat([Buffer.from(pending), Buffer.from(chunk)]),
              );
        while (bytes.length >= OBJECT_SEGMENT_SIZE) {
          yield bytes.subarray(0, OBJECT_SEGMENT_SIZE);
          bytes = bytes.subarray(OBJECT_SEGMENT_SIZE);
        }
        pending = new Uint8Array(bytes);
      }
      if (pending.length > 0) yield pending;
    };

    const ciphertextLength =
      OBJECT_HEADER_LENGTH +
      input.plaintextLength +
      segmentCount * OBJECT_TAG_LENGTH;
    const ciphertext = async function* (): AsyncGenerator<Uint8Array> {
      yield headerBytes;
      let index = 0;
      let plaintextLength = 0;
      for await (const plaintext of plaintextSegments()) {
        if (index >= segmentCount) fail();
        plaintextLength += plaintext.length;
        const isFinal = index === segmentCount - 1;
        yield encryptSegment({
          dek: input.dek,
          header,
          segmentIndex: index,
          plaintext,
          isFinal,
        });
        index += 1;
      }
      if (index !== segmentCount || plaintextLength !== input.plaintextLength)
        fail();
    };
    await this.storage.putStream(
      input.key,
      Readable.from(ciphertext(), { objectMode: false }),
      ciphertextLength,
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
      // Same large-object discipline on read: ciphertext + exactly one
      // plaintext output, with only one decrypted segment live at a time.
      const plaintext = Buffer.allocUnsafe(header.plaintextLength);
      let cursor = OBJECT_HEADER_LENGTH;
      for (let index = 0; index < header.segmentCount; index += 1) {
        const isFinal = index === header.segmentCount - 1;
        const plainLength = isFinal
          ? header.plaintextLength - index * OBJECT_SEGMENT_SIZE
          : OBJECT_SEGMENT_SIZE;
        const storedLength = plainLength + OBJECT_TAG_LENGTH;
        if (cursor + storedLength > whole.length) fail();
        const decrypted = decryptSegment({
          dek: input.dek,
          header,
          segmentIndex: index,
          encrypted: whole.subarray(cursor, cursor + storedLength),
          isFinal,
        });
        plaintext.set(decrypted, index * OBJECT_SEGMENT_SIZE);
        cursor += storedLength;
      }
      if (cursor !== whole.length) fail();
      return new Uint8Array(plaintext);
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
    // Small-span ranged reads: peak plaintext memory is bounded independent
    // of object size (128 segments, about 8 MiB, per storage round trip).
    const stream = Readable.from(
      (async function* () {
        // Bound memory without turning a large object into thousands of
        // object-store round trips: 128 segments are about 8.5 MiB ciphertext.
        const segmentsPerRead = 128;
        for (
          let first = 0;
          first < header.segmentCount;
          first += segmentsPerRead
        ) {
          const last = Math.min(
            first + segmentsPerRead - 1,
            header.segmentCount - 1,
          );
          const span = storedSpan(header, first, last);
          const bytes = await storage.get(key, span);
          for (const segment of decryptSpan(header, dek, bytes, first, last))
            yield segment;
        }
      })(),
      { objectMode: false },
    );
    return { plaintextLength: header.plaintextLength, stream };
  }
}
