import { crc32 } from 'node:zlib';

export interface ZipStreamEntry {
  readonly name: string;
  readonly size: number;
  readonly open: () => AsyncIterable<Uint8Array>;
}

interface CentralRecord {
  readonly nameBytes: Uint8Array;
  readonly crc: number;
  readonly size: number;
  readonly localOffset: number;
}

const encoder = new TextEncoder();

function u16(value: number): number {
  return value & 0xffff;
}

function writeUInt32(target: Uint8Array, offset: number, value: number): void {
  new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(
    offset,
    value >>> 0,
    true,
  );
}

function writeUInt16(target: Uint8Array, offset: number, value: number): void {
  new DataView(target.buffer, target.byteOffset, target.byteLength).setUint16(
    offset,
    u16(value),
    true,
  );
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function assertZip32(entries: readonly ZipStreamEntry[]): void {
  if (entries.length > 0xffff) throw new Error('ZIP64 export unsupported');
  let offset = 22;
  for (const entry of entries) {
    const nameLength = encoder.encode(entry.name).length;
    if (!Number.isSafeInteger(entry.size) || entry.size < 0)
      throw new Error('Invalid archive entry size');
    if (nameLength > 0xffff || entry.size > 0xffffffff)
      throw new Error('ZIP64 export unsupported');
    offset += 92 + nameLength * 2 + entry.size;
  }
  if (offset > 0xffffffff) throw new Error('ZIP64 export unsupported');
}

/** Exact uncompressed ZIP length for streaming entries. Layout is local
 * header + bytes + data descriptor per file, then central directory and end
 * record. The writer below is the single implementation of this layout. */
export function zipStreamLength(entries: readonly ZipStreamEntry[]): number {
  assertZip32(entries);
  let length = 22;
  for (const entry of entries) {
    const nameLength = encoder.encode(entry.name).length;
    length += 92 + nameLength * 2 + entry.size;
  }
  return length;
}

/** Streams a deterministic uncompressed ZIP. Unlike fflate's aggregate Zip
 * helper, this never buffers a large file entry: local bytes are emitted as
 * the source yields them, while CRC and size are written in the data
 * descriptor required by the ZIP format. */
export async function* streamZip(
  entries: readonly ZipStreamEntry[],
): AsyncIterable<Uint8Array> {
  assertZip32(entries);
  const central: CentralRecord[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const localOffset = offset;
    const local = new Uint8Array(30);
    writeUInt32(local, 0, 0x04034b50);
    writeUInt16(local, 4, 20);
    writeUInt16(local, 6, 0x0808); // data descriptor + UTF-8 names
    writeUInt16(local, 8, 0); // stored, uncompressed
    writeUInt16(local, 26, nameBytes.length);
    const header = concat([local, nameBytes]);
    yield header;
    offset += header.length;

    let crc = 0;
    let size = 0;
    for await (const chunk of entry.open()) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      yield chunk;
      offset += chunk.length;
    }
    if (size !== entry.size) throw new Error('Archive entry size mismatch');

    const descriptor = new Uint8Array(16);
    writeUInt32(descriptor, 0, 0x08074b50);
    writeUInt32(descriptor, 4, crc);
    writeUInt32(descriptor, 8, size);
    writeUInt32(descriptor, 12, size);
    yield descriptor;
    offset += descriptor.length;
    central.push({ nameBytes, crc, size, localOffset });
  }

  const centralStart = offset;
  for (const record of central) {
    const fixed = new Uint8Array(46);
    writeUInt32(fixed, 0, 0x02014b50);
    writeUInt16(fixed, 4, 20);
    writeUInt16(fixed, 6, 20);
    writeUInt16(fixed, 8, 0x0808);
    writeUInt16(fixed, 10, 0);
    writeUInt32(fixed, 16, record.crc);
    writeUInt32(fixed, 20, record.size);
    writeUInt32(fixed, 24, record.size);
    writeUInt16(fixed, 28, record.nameBytes.length);
    writeUInt32(fixed, 42, record.localOffset);
    const header = concat([fixed, record.nameBytes]);
    yield header;
    offset += header.length;
  }

  const end = new Uint8Array(22);
  writeUInt32(end, 0, 0x06054b50);
  writeUInt16(end, 8, central.length);
  writeUInt16(end, 10, central.length);
  writeUInt32(end, 12, offset - centralStart);
  writeUInt32(end, 16, centralStart);
  yield end;
}
