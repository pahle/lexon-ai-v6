import { describe, expect, it } from 'vitest';
import {
  buildObjectHeader,
  parseObjectHeader,
  segmentNonce,
  encryptSegment,
  decryptSegment,
  segmentCountFor,
  OBJECT_MAGIC,
  OBJECT_HEADER_LENGTH,
  OBJECT_SEGMENT_SIZE,
  OBJECT_TAG_LENGTH,
} from '../../src/infrastructure/storage/object-format.js';

function flipByte(bytes: Uint8Array, index: number): void {
  const current = bytes[index];
  if (current === undefined) throw new Error('tamper index out of range');
  bytes[index] = current ^ 1;
}

const dek = Buffer.alloc(32, 7);
const dekId = Buffer.alloc(16, 1);
const objectId = Buffer.alloc(16, 2);
const baseNonce = Buffer.alloc(12, 3);

function header(overrides?: {
  plaintextLength?: number;
  segmentCount?: number;
}) {
  return buildObjectHeader({
    dekId: new Uint8Array(dekId),
    objectId: new Uint8Array(objectId),
    baseNonce: new Uint8Array(baseNonce),
    plaintextLength: overrides?.plaintextLength ?? 100,
    segmentCount: overrides?.segmentCount ?? 1,
  });
}

describe('object header', () => {
  it('builds the canonical 74-byte header and parses it back', () => {
    const bytes = header({ plaintextLength: 150000, segmentCount: 3 });
    expect(bytes.length).toBe(OBJECT_HEADER_LENGTH);
    expect(OBJECT_HEADER_LENGTH).toBe(74);
    expect(Buffer.from(bytes.subarray(0, 8)).toString('ascii')).toBe(
      OBJECT_MAGIC,
    );
    const parsed = parseObjectHeader(bytes);
    expect(parsed.version).toBe(1);
    expect(Buffer.from(parsed.dekId)).toEqual(dekId);
    expect(Buffer.from(parsed.objectId)).toEqual(objectId);
    expect(Buffer.from(parsed.baseNonce)).toEqual(baseNonce);
    expect(parsed.segmentSize).toBe(OBJECT_SEGMENT_SIZE);
    expect(parsed.plaintextLength).toBe(150000);
    expect(parsed.segmentCount).toBe(3);
    expect(parsed.headerLength).toBe(OBJECT_HEADER_LENGTH);
  });

  it('rejects malformed headers before any decryption', () => {
    expect(() => parseObjectHeader(new Uint8Array(10))).toThrow();
    const bad = new Uint8Array(header());
    flipByte(bad, 72); // header length field
    expect(() => parseObjectHeader(bad)).toThrow();
    const badMagic = new Uint8Array(header());
    flipByte(badMagic, 0);
    expect(() => parseObjectHeader(badMagic)).toThrow();
    const badVersion = new Uint8Array(header());
    flipByte(badVersion, 9); // version low byte
    expect(() => parseObjectHeader(badVersion)).toThrow();
    const zeroCount = new Uint8Array(header());
    zeroCount[69] = 0; // segmentCount low byte -> 0
    expect(() => parseObjectHeader(zeroCount)).toThrow();
    const mismatch = new Uint8Array(header());
    mismatch[69] = 9; // segmentCount low byte -> inconsistent count
    expect(() => parseObjectHeader(mismatch)).toThrow();
  });

  it('derives segment counts from plaintext length', () => {
    expect(segmentCountFor(1)).toBe(1);
    expect(segmentCountFor(OBJECT_SEGMENT_SIZE)).toBe(1);
    expect(segmentCountFor(OBJECT_SEGMENT_SIZE + 1)).toBe(2);
    expect(segmentCountFor(3 * OBJECT_SEGMENT_SIZE)).toBe(3);
    expect(() => segmentCountFor(0)).toThrow();
    expect(() => segmentCountFor(2 ** 32 * OBJECT_SEGMENT_SIZE)).toThrow();
  });
});

describe('segment nonce', () => {
  it('is unique across the full segment index range', () => {
    const n0 = segmentNonce(new Uint8Array(baseNonce), 0);
    const n1 = segmentNonce(new Uint8Array(baseNonce), 1);
    const nMax = segmentNonce(new Uint8Array(baseNonce), 2 ** 32 - 1);
    expect(Buffer.from(n0)).not.toEqual(Buffer.from(n1));
    expect(Buffer.from(n0)).not.toEqual(Buffer.from(nMax));
    expect(Buffer.from(n1)).not.toEqual(Buffer.from(nMax));
    expect(n0.length).toBe(12);
  });

  it('differs across objects because base nonces are random', () => {
    const other = Buffer.alloc(12, 9);
    expect(Buffer.from(segmentNonce(new Uint8Array(baseNonce), 0))).not.toEqual(
      Buffer.from(segmentNonce(new Uint8Array(other), 0)),
    );
  });

  it('rejects out-of-range indexes rather than reusing a nonce', () => {
    expect(() => segmentNonce(new Uint8Array(baseNonce), -1)).toThrow();
    expect(() => segmentNonce(new Uint8Array(baseNonce), 2 ** 32)).toThrow();
    expect(() => segmentNonce(new Uint8Array(baseNonce), 1.5)).toThrow();
  });
});

describe('segment encryption', () => {
  const plaintext = new Uint8Array(Buffer.from('hello lexon', 'utf8'));

  function cryptoHeader() {
    return header({ plaintextLength: plaintext.length, segmentCount: 1 });
  }

  function seal(index = 0, isFinal = true, hdr = cryptoHeader()) {
    return encryptSegment({
      dek: new Uint8Array(dek),
      header: hdr,
      segmentIndex: index,
      plaintext,
      isFinal,
    });
  }

  it('round trips a final segment', () => {
    const hdr = cryptoHeader();
    const sealed = seal(0, true, hdr);
    expect(sealed.length).toBe(plaintext.length + OBJECT_TAG_LENGTH);
    const opened = decryptSegment({
      dek: new Uint8Array(dek),
      header: hdr,
      segmentIndex: 0,
      encrypted: sealed,
      isFinal: true,
    });
    expect(Buffer.from(opened)).toEqual(Buffer.from(plaintext));
  });

  it('authenticates the segment index: swapping two segments fails', () => {
    const size = OBJECT_SEGMENT_SIZE;
    const hdr = header({ plaintextLength: size + 1, segmentCount: 2 });
    const seg0 = encryptSegment({
      dek: new Uint8Array(dek),
      header: hdr,
      segmentIndex: 0,
      plaintext: new Uint8Array(size).fill(65),
      isFinal: false,
    });
    const seg1 = encryptSegment({
      dek: new Uint8Array(dek),
      header: hdr,
      segmentIndex: 1,
      plaintext: new Uint8Array([66]),
      isFinal: true,
    });
    // Reading slot 0 with the bytes of slot 1 must fail authentication.
    expect(() =>
      decryptSegment({
        dek: new Uint8Array(dek),
        header: hdr,
        segmentIndex: 0,
        encrypted: seg1,
        isFinal: true,
      }),
    ).toThrow();
    expect(() =>
      decryptSegment({
        dek: new Uint8Array(dek),
        header: hdr,
        segmentIndex: 1,
        encrypted: seg0,
        isFinal: false,
      }),
    ).toThrow();
  });

  it('authenticates the final flag: truncation of the final segment fails', () => {
    const hdr = cryptoHeader();
    const sealed = seal();
    expect(() =>
      decryptSegment({
        dek: new Uint8Array(dek),
        header: hdr,
        segmentIndex: 0,
        encrypted: sealed.subarray(0, sealed.length - 1),
        isFinal: true,
      }),
    ).toThrow();
    // Same bytes, wrong final flag (a non-final read of a final segment).
    expect(() =>
      decryptSegment({
        dek: new Uint8Array(dek),
        header: hdr,
        segmentIndex: 0,
        encrypted: sealed,
        isFinal: false,
      }),
    ).toThrow();
  });

  it('authenticates the header: editing any header field fails', () => {
    for (const byteIndex of [10, 26, 42, 54, 62, 70]) {
      // dekId, objectId, baseNonce, segmentSize, plaintextLength, segmentCount fields
      const hdr = cryptoHeader();
      const sealed = seal(0, true, hdr);
      const tampered = new Uint8Array(hdr);
      flipByte(tampered, byteIndex);
      expect(() =>
        decryptSegment({
          dek: new Uint8Array(dek),
          header: tampered,
          segmentIndex: 0,
          encrypted: sealed,
          isFinal: true,
        }),
      ).toThrow();
    }
  });

  it('fails on a flipped ciphertext or tag bit without leaking plaintext', () => {
    const hdr = cryptoHeader();
    const sealed = seal();
    for (const byteIndex of [0, sealed.length - 1]) {
      const tampered = new Uint8Array(sealed);
      flipByte(tampered, byteIndex);
      let leaked: Uint8Array | null = null;
      try {
        leaked = decryptSegment({
          dek: new Uint8Array(dek),
          header: hdr,
          segmentIndex: 0,
          encrypted: tampered,
          isFinal: true,
        });
      } catch (error) {
        expect((error as Error).message).not.toContain('hello');
      }
      expect(leaked).toBeNull();
    }
  });

  it('rejects wrong keys and malformed inputs', () => {
    const hdr = cryptoHeader();
    const sealed = seal();
    const wrongKey = new Uint8Array(32).fill(8);
    expect(() =>
      decryptSegment({
        dek: wrongKey,
        header: hdr,
        segmentIndex: 0,
        encrypted: sealed,
        isFinal: true,
      }),
    ).toThrow();
    expect(() =>
      decryptSegment({
        dek: new Uint8Array(dek),
        header: hdr,
        segmentIndex: 0,
        encrypted: new Uint8Array(3),
        isFinal: true,
      }),
    ).toThrow();
    expect(() =>
      encryptSegment({
        dek: new Uint8Array(16),
        header: hdr,
        segmentIndex: 0,
        plaintext,
        isFinal: true,
      }),
    ).toThrow();
  });
});
