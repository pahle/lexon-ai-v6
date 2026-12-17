// F7.1 task 6 RED — original-side validation for newly accepted types.
// These tests pin the security boundary before implementation: image facts
// come from bounded header reads only, TIFF frame counting never decodes
// image data, and DOC OLE2 inspection enforces entry/stream bounds.
import { describe, expect, it } from 'vitest';
import { validateDocument } from '../../src/modules/documents/pipeline/validate-stage.js';

const PNG_8X6 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAFElEQVR4nGO8IyLHgA0wYRWlkwQAoPABGk81PsIAAAAASUVORK5CYII=';
const JPEG_8X6 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAGAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDwKiiivzI/0IP/2Q==';
const TIFF_TWO_PAGE =
  'SUkqAAgAAAAKAAABBAABAAAACAAAAAEBBAABAAAABgAAAAIBAwADAAAAhgAAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAAjAAAABUBAwABAAAAAwAAABYBBAABAAAABgAAABcBBAABAAAAkAAAABwBAwABAAAAAQAAACgBAAAIAAgACADcFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB7cFB4AAAAASUkqAAgAAAAKAAABBAABAAAABwAAAAEBBAABAAAABQAAAAIBAwADAAAApgEAAAMBAwABAAAAAQAAAAYBAwABAAAAAgAAABEBBAABAAAArAEAABUBAwABAAAAAwAAABYBBAABAAAABQAAABcBBAABAAAAaQAAABwBAwABAAAAAQAAAAAAAAAIAAgACAAUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwUKNwAAAAAAAAAAAAAAA==';

function bytes(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function instrumentedSource(data: Uint8Array) {
  const stats = { bytesRead: 0, ranges: [] as [number, number][] };
  return {
    stats,
    source: {
      sizeBytes: data.length,
      read: async (start: number, endInclusive: number) => {
        stats.bytesRead += endInclusive - start + 1;
        stats.ranges.push([start, endInclusive]);
        return data.slice(start, endInclusive + 1);
      },
      readAll: async () => {
        stats.bytesRead += data.length;
        return data;
      },
    },
  };
}

async function validateWithSource(mediaType: string, data: Uint8Array) {
  const instrumented = instrumentedSource(data);
  const outcome = await validateDocument({
    mediaType,
    source: instrumented.source,
  } as never);
  return { outcome, stats: instrumented.stats };
}

function pngWithDimensions(width: number, height: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  out.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(out.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  out.set([8, 2, 0, 0, 0], 24);
  return out;
}

function tiffWithFrames(frameCount: number): Uint8Array {
  const entriesPerIfd = 2;
  const ifdLength = 2 + entriesPerIfd * 12 + 4;
  const out = new Uint8Array(8 + frameCount * ifdLength);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 0x2a, 0x00], 0);
  view.setUint32(4, 8, true);
  for (let frame = 0; frame < frameCount; frame++) {
    const at = 8 + frame * ifdLength;
    view.setUint16(at, entriesPerIfd, true);
    const writeEntry = (
      index: number,
      tag: number,
      type: number,
      count: number,
      value: number,
    ) => {
      const entry = at + 2 + index * 12;
      view.setUint16(entry, tag, true);
      view.setUint16(entry + 2, type, true);
      view.setUint32(entry + 4, count, true);
      view.setUint32(entry + 8, value, true);
    };
    writeEntry(0, 256, 4, 1, 8);
    writeEntry(1, 257, 4, 1, 6);
    const next = frame + 1 === frameCount ? 0 : at + ifdLength;
    view.setUint32(at + 2 + entriesPerIfd * 12, next, true);
  }
  return out;
}

function zipWithDeclaredStoredEntries(
  entries: Array<{ name: string; data: Uint8Array; declaredSize: number }>,
): Uint8Array {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.declaredSize, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, Buffer.from(entry.data));
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0, 10);
    header.writeUInt32LE(entry.data.length, 20);
    header.writeUInt32LE(entry.declaredSize, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += local.length + name.length + entry.data.length;
  }
  const centralStart = offset;
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(centralStart, 16);
  return new Uint8Array(Buffer.concat([...chunks, centralBytes, end]));
}

function oleFixture(input: { streams?: number; streamSize?: number } = {}) {
  const streams = input.streams ?? 1;
  const streamSize = input.streamSize ?? 128;
  const entries = streams + 1;
  const directorySectors = Math.ceil((entries * 128) / 512);
  const fatSectors = Math.ceil((1 + directorySectors) / 128);
  const sectorCount = fatSectors + directorySectors;
  const bytesOut = new Uint8Array(512 + sectorCount * 512);
  const view = new DataView(bytesOut.buffer);
  bytesOut.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x003e, true);
  view.setUint16(26, 0x0003, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, fatSectors, true);
  view.setUint32(48, fatSectors, true);
  view.setUint32(56, 4096, true);
  view.setUint32(60, 0xfffffffe, true);
  view.setUint32(64, 0, true);
  view.setUint32(68, 0xfffffffe, true);
  view.setUint32(72, 0, true);
  for (let fat = 0; fat < fatSectors; fat++)
    view.setUint32(76 + fat * 4, fat, true);
  for (let at = 76 + fatSectors * 4; at < 512; at += 4)
    view.setUint32(at, 0xffffffff, true);
  const fatAt = 512;
  for (let fat = 0; fat < fatSectors; fat++)
    view.setUint32(fatAt + fat * 4, 0xfffffffd, true);
  for (let sector = 0; sector < directorySectors; sector++) {
    const sid = fatSectors + sector;
    view.setUint32(
      fatAt + sid * 4,
      sector + 1 === directorySectors ? 0xfffffffe : sid + 1,
      true,
    );
  }
  for (let entry = fatSectors + directorySectors; entry < 128; entry++)
    view.setUint32(fatAt + entry * 4, 0xffffffff, true);
  const writeName = (entryAt: number, name: string) => {
    for (let index = 0; index < name.length; index++)
      view.setUint16(entryAt + index * 2, name.charCodeAt(index), true);
    view.setUint16(entryAt + 64, (name.length + 1) * 2, true);
  };
  for (let index = 0; index < entries; index++) {
    const entryAt = 512 + fatSectors * 512 + index * 128;
    const root = index === 0;
    writeName(entryAt, root ? 'Root Entry' : `WordDocument${index}`);
    bytesOut[entryAt + 66] = root ? 5 : 2;
    view.setUint32(entryAt + 68, 0xffffffff, true);
    view.setUint32(entryAt + 72, 0xffffffff, true);
    view.setUint32(entryAt + 76, 0xffffffff, true);
    view.setUint32(entryAt + 116, 0, true);
    view.setBigUint64(entryAt + 120, BigInt(root ? 4096 : streamSize), true);
  }
  return bytesOut;
}

describe('F7.1 image header validation', () => {
  it('reads PNG dimensions from the bounded header without consuming the image body', async () => {
    const valid = bytes(PNG_8X6);
    const padded = new Uint8Array(valid.length + 8192);
    padded.set(valid);
    padded.fill(0xaa, valid.length);
    const result = await validateWithSource('image/png', padded);
    expect(result.outcome).toBe('valid');
    expect(result.stats.bytesRead).toBeLessThan(1024);
  });

  it('accepts a truncated PNG after a complete IHDR because header facts are sufficient at validation', async () => {
    const headerOnly = bytes(PNG_8X6).slice(0, 33);
    const result = await validateWithSource('image/png', headerOnly);
    expect(result.outcome).toBe('valid');
    expect(result.stats.bytesRead).toBeLessThanOrEqual(64);
  });

  it('rejects a PNG whose header claims more than the megapixel ceiling', async () => {
    const result = await validateWithSource(
      'image/png',
      pngWithDimensions(10000, 5001),
    );
    expect(result.outcome).toBe('image_decode_failed');
  });

  it('reads JPEG dimensions from SOF header bytes without a full decode', async () => {
    const prefix = bytes(JPEG_8X6).slice(0, 220);
    const padded = new Uint8Array(8192);
    padded.set(prefix);
    const result = await validateWithSource('image/jpeg', padded);
    expect(result.outcome).toBe('valid');
    expect(result.stats.bytesRead).toBeLessThan(1024);
  });

  it('accepts big-endian TIFF headers and counts their frames', async () => {
    // Same minimal two-frame IFD shape as the little-endian fixture, but MM/002A
    // byte order. Complete-time magic already admits both TIFF byte orders, so
    // original validation must not narrow the accepted type.
    const entriesPerIfd = 2;
    const ifdLength = 2 + entriesPerIfd * 12 + 4;
    const tiff = new Uint8Array(8 + 2 * ifdLength);
    const view = new DataView(tiff.buffer);
    tiff.set([0x4d, 0x4d, 0x00, 0x2a], 0);
    view.setUint32(4, 8, false);
    for (let frame = 0; frame < 2; frame++) {
      const at = 8 + frame * ifdLength;
      view.setUint16(at, entriesPerIfd, false);
      for (const [index, tag] of [
        [0, 256],
        [1, 257],
      ] as const) {
        const entry = at + 2 + index * 12;
        view.setUint16(entry, tag, false);
        view.setUint16(entry + 2, 4, false);
        view.setUint32(entry + 4, 1, false);
        view.setUint32(entry + 8, index === 0 ? 8 : 6, false);
      }
      view.setUint32(
        at + 2 + entriesPerIfd * 12,
        frame === 0 ? at + ifdLength : 0,
        false,
      );
    }
    const result = await validateWithSource('image/tiff', tiff);
    expect(result.outcome).toBe('valid');
    expect(result.stats.bytesRead).toBeLessThan(1024);
  });

  it('counts TIFF frames through IFD headers without decoding frame pixels', async () => {
    const tiff = bytes(TIFF_TWO_PAGE);
    const padded = new Uint8Array(tiff.length + 8192);
    padded.set(tiff);
    const result = await validateWithSource('image/tiff', padded);
    expect(result.outcome).toBe('valid');
    expect(result.stats.bytesRead).toBeLessThan(1024);
  });

  it('rejects a TIFF over the PDF page limit before conversion', async () => {
    const result = await validateWithSource('image/tiff', tiffWithFrames(2001));
    expect(result.outcome).toBe('page_limit');
  });

  it('returns image_decode_failed rather than throwing for a truncated header', async () => {
    const result = await validateWithSource(
      'image/png',
      bytes(PNG_8X6).slice(0, 18),
    );
    expect(result.outcome).toBe('image_decode_failed');
  });
});

function oleExtendedDifatFixture(): Uint8Array {
  // 110 FAT sectors exceed the 109 DIFAT slots in the fixed header, forcing
  // one valid extended-DIFAT sector. The compound file is small physically but
  // exercises the exact large-file chain a real >7 MiB OLE document uses.
  const fatSectors = 110;
  const directorySector = fatSectors;
  const difatSector = fatSectors + 1;
  const sectorCount = fatSectors + 2;
  const bytesOut = new Uint8Array(512 + sectorCount * 512);
  const view = new DataView(bytesOut.buffer);
  bytesOut.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(24, 0x003e, true);
  view.setUint16(26, 0x0003, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, fatSectors, true);
  view.setUint32(48, directorySector, true);
  view.setUint32(56, 4096, true);
  view.setUint32(60, 0xfffffffe, true);
  view.setUint32(64, 0, true);
  view.setUint32(68, difatSector, true);
  view.setUint32(72, 1, true);
  for (let index = 0; index < 109; index++)
    view.setUint32(76 + index * 4, index, true);
  const fatAt = 512;
  for (let fat = 0; fat < fatSectors; fat++)
    for (let entry = 0; entry < 128; entry++)
      view.setUint32(fatAt + fat * 512 + entry * 4, 0xffffffff, true);
  for (let sector = 0; sector < fatSectors; sector++)
    view.setUint32(fatAt + sector * 4, 0xfffffffd, true);
  view.setUint32(fatAt + directorySector * 4, 0xfffffffe, true);
  view.setUint32(fatAt + difatSector * 4, 0xfffffffc, true);
  const directoryAt = 512 + directorySector * 512;
  for (let index = 0; index < 'Root Entry'.length; index++)
    view.setUint16(
      directoryAt + index * 2,
      'Root Entry'.charCodeAt(index),
      true,
    );
  view.setUint16(directoryAt + 64, ('Root Entry'.length + 1) * 2, true);
  bytesOut[directoryAt + 66] = 5;
  view.setUint32(directoryAt + 68, 0xffffffff, true);
  view.setUint32(directoryAt + 72, 0xffffffff, true);
  view.setUint32(directoryAt + 76, 0xffffffff, true);
  view.setBigUint64(directoryAt + 120, 4096n, true);
  const difatAt = 512 + difatSector * 512;
  view.setUint32(difatAt, fatSectors - 1, true);
  for (let index = 1; index < 127; index++)
    view.setUint32(difatAt + index * 4, 0xffffffff, true);
  view.setUint32(difatAt + 127 * 4, 0xfffffffe, true);
  return bytesOut;
}

describe('F7.1 DOC OLE2 validation', () => {
  it('accepts an OLE2 compound document whose FAT requires extended DIFAT sectors', async () => {
    const result = await validateWithSource(
      'application/msword',
      oleExtendedDifatFixture(),
    );
    expect(result.outcome).toBe('valid');
  });

  it('accepts a bounded OLE2 compound document structure', async () => {
    const result = await validateWithSource('application/msword', oleFixture());
    expect(result.outcome).toBe('valid');
  });

  it('rejects an OLE2 compound document over the entry bound', async () => {
    const result = await validateWithSource(
      'application/msword',
      oleFixture({ streams: 2000 }),
    );
    expect(result.outcome).toBe('archive_limits');
  });

  it('rejects an OLE2 compound document over the stream-size bound', async () => {
    const result = await validateWithSource(
      'application/msword',
      oleFixture({ streamSize: 200 * 1024 * 1024 + 1 }),
    );
    expect(result.outcome).toBe('archive_limits');
  });

  it('rejects malformed OLE2 bytes as invalid Word input', async () => {
    const malformed = oleFixture();
    malformed[520] = 0x11;
    const result = await validateWithSource('application/msword', malformed);
    expect(result.outcome).toBe('invalid_docx');
  });
});

describe('F7.1 DOCX archive validation', () => {
  it('rejects an archive whose cumulative declared uncompressed size exceeds the ceiling before extraction', async () => {
    const xml = new TextEncoder().encode(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    );
    const archive = zipWithDeclaredStoredEntries([
      {
        name: '[Content_Types].xml',
        data: xml,
        declaredSize: xml.length,
      },
      {
        name: 'word/media/first.bin',
        data: new Uint8Array(),
        declaredSize: 150 * 1024 * 1024,
      },
      {
        name: 'word/media/second.bin',
        data: new Uint8Array(),
        declaredSize: 60 * 1024 * 1024,
      },
    ]);
    const result = await validateDocument({
      mediaType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: archive,
    });
    expect(result).toBe('archive_limits');
  });
});
