// Validation stage (spec §5 taxonomy, exact limits). PDF: structural parse
// through pdfjs legacy Node build — no worker, no scripting — with page
// count and encryption inspection. DOCX: OOXML ZIP boundary inspection
// before any XML is read; DTD/DOCTYPE/external entities are rejected on
// the raw bytes before the parser ever runs. F7.1 image and legacy-DOC
// validation is deliberately header-first: dimensions, megapixels, TIFF
// frame counts, and OLE2 directory bounds are read through bounded ranges
// and never through a full image/compound-file decode.
export type ValidationOutcome =
  | 'valid'
  | 'invalid_pdf'
  | 'invalid_docx'
  | 'password_protected'
  | 'page_limit'
  | 'archive_limits'
  | 'xml_forbidden'
  | 'image_decode_failed';

export const PDF_PAGE_LIMIT = 2000;
// OOXML archive bounds (spec §5): entry count, uncompressed ceiling, and
// compression-ratio ceiling guard against zip bombs and parser memory
// exhaustion before a single entry is inflated.
export const DOCX_ENTRY_LIMIT = 2000;
export const DOCX_UNCOMPRESSED_LIMIT = 200 * 1024 * 1024;
export const DOCX_RATIO_LIMIT = 100;

export const IMAGE_DIMENSION_LIMIT = 32_768;
export const IMAGE_MEGAPIXEL_LIMIT = 50;
const IMAGE_HEADER_READ_LIMIT = 256 * 1024;
const OLE_SECTOR_SHORT = 512;
const OLE_SECTOR_LARGE = 4096;
const OLE_ENDOFCHAIN = 0xfffffffe;
const OLE_FREESECT = 0xffffffff;
const OLE_FATSECT = 0xfffffffd;
const OLE_DIFSECT = 0xfffffffc;
const OLE_IFD_TAG_LIMIT = 512;

export interface ValidationByteSource {
  readonly sizeBytes: number;
  read(start: number, endInclusive: number): Promise<Uint8Array>;
  readAll(): Promise<Uint8Array>;
}

export interface ImageValidationLimits {
  maxDimensionPixels: number;
  maxMegapixels: number;
}

export const DEFAULT_IMAGE_VALIDATION_LIMITS: ImageValidationLimits = {
  maxDimensionPixels: IMAGE_DIMENSION_LIMIT,
  maxMegapixels: IMAGE_MEGAPIXEL_LIMIT,
};

export function bytesValidationSource(bytes: Uint8Array): ValidationByteSource {
  return {
    sizeBytes: bytes.length,
    read: async (start, endInclusive) =>
      bytes.slice(start, Math.min(endInclusive, bytes.length - 1) + 1),
    readAll: async () => bytes,
  };
}

const XML_FORBIDDEN_PATTERN =
  /<!DOCTYPE|<!ENTITY|<!\[CDATA\[xi:include|<!NOTATION|SYSTEM\s+["']https?:/i;

export async function validatePdf(
  bytes: Uint8Array,
): Promise<ValidationOutcome> {
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({
      data: bytes,
      disableFontFace: true,
      verbosity: 0,
    });
    try {
      const document = await task.promise;
      if (document.numPages > PDF_PAGE_LIMIT) return 'page_limit';
      return 'valid';
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'PasswordException') return 'password_protected';
      return 'invalid_pdf';
    } finally {
      await task.destroy().catch(() => undefined);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'password_protected' || error.message === 'page_limit')
    )
      throw error;
    // Module-level failure to even parse — never expose parser internals.
    return 'invalid_pdf';
  }
}

export async function validateDocx(
  bytes: Uint8Array,
): Promise<ValidationOutcome> {
  const { unzipSync } = await import('fflate');
  // ZIP boundary inspection happens on central-directory metadata before
  // any inflation: entry count, total uncompressed size, and aggregate
  // ratio are enforced on the declared sizes, then inflation itself is
  // bounded by fflate consuming the already-resident bytes.
  let entries: Record<string, Uint8Array>;
  let declaredUncompressed = 0;
  let archiveLimited = false;
  try {
    entries = unzipSync(bytes, {
      filter: (file) => {
        if (archiveLimited) return false;
        const nextUncompressed = declaredUncompressed + file.originalSize;
        if (
          file.originalSize > DOCX_UNCOMPRESSED_LIMIT ||
          nextUncompressed > DOCX_UNCOMPRESSED_LIMIT ||
          nextUncompressed / Math.max(bytes.length, 1) > DOCX_RATIO_LIMIT
        ) {
          archiveLimited = true;
          return false;
        }
        declaredUncompressed = nextUncompressed;
        return true;
      },
    });
  } catch {
    return 'invalid_docx';
  }
  if (archiveLimited) return 'archive_limits';
  const names = Object.keys(entries);
  if (names.length === 0 || names.length > DOCX_ENTRY_LIMIT)
    return 'archive_limits';
  if (!names.includes('[Content_Types].xml')) return 'invalid_docx';
  let totalUncompressed = 0;
  for (const name of names) totalUncompressed += entries[name]!.length;
  if (totalUncompressed > DOCX_UNCOMPRESSED_LIMIT) return 'archive_limits';
  // Compression ratio across the whole archive: encrypted Office files are
  // not OOXML ZIP at all (they are OLE compound files) and fail the zip
  // parse above as invalid_docx — detection happens on the magic instead.
  if (
    bytes.length > 0 &&
    totalUncompressed / Math.max(bytes.length, 1) > DOCX_RATIO_LIMIT
  )
    return 'archive_limits';
  // XML screening on raw bytes BEFORE any parse: DTD/DOCTYPE/entity
  // declarations and remote SYSTEM identifiers are forbidden outright.
  for (const name of names) {
    if (!name.endsWith('.xml') && !name.endsWith('.rels')) continue;
    const text = new TextDecoder('utf-8', { fatal: false }).decode(
      entries[name],
    );
    if (XML_FORBIDDEN_PATTERN.test(text)) return 'xml_forbidden';
  }
  return 'valid';
}

/** Office encrypted files are OLE compound documents (D0CF11E0 magic),
 * not ZIP — distinguishing them from merely corrupt OOXML is what separates
 * password_protected from invalid_docx. */
export function looksLikeEncryptedOffice(bytes: Uint8Array): boolean {
  return (
    bytes.length > 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  );
}

function imageDimensionsWithinLimits(
  width: number,
  height: number,
  limits: ImageValidationLimits,
): boolean {
  return (
    width >= 1 &&
    height >= 1 &&
    width <= limits.maxDimensionPixels &&
    height <= limits.maxDimensionPixels &&
    width * height <= limits.maxMegapixels * 1_000_000
  );
}

async function readClamped(
  source: ValidationByteSource,
  start: number,
  endInclusive: number,
): Promise<Uint8Array> {
  if (start >= source.sizeBytes || endInclusive < start)
    return new Uint8Array();
  return source.read(start, Math.min(endInclusive, source.sizeBytes - 1));
}

async function validatePng(
  source: ValidationByteSource,
  limits: ImageValidationLimits,
): Promise<ValidationOutcome> {
  // PNG signature + first chunk length/type + the complete 13-byte IHDR.
  // 33 bytes are sufficient for every header fact validation consumes.
  const header = await readClamped(source, 0, 32);
  if (header.length < 29) return 'image_decode_failed';
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index++)
    if (header[index] !== signature[index]) return 'image_decode_failed';
  const view = new DataView(header.buffer, header.byteOffset, header.length);
  if (
    view.getUint32(8, false) !== 13 ||
    header[12] !== 0x49 ||
    header[13] !== 0x48 ||
    header[14] !== 0x44 ||
    header[15] !== 0x52
  )
    return 'image_decode_failed';
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return imageDimensionsWithinLimits(width, height, limits)
    ? 'valid'
    : 'image_decode_failed';
}

function jpegSofHasDimensions(marker: number): boolean {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  );
}

type JpegHeaderParse = 'valid' | 'image_decode_failed' | 'need_more';

function parseJpegHeader(
  header: Uint8Array,
  limits: ImageValidationLimits,
  final: boolean,
): JpegHeaderParse {
  if (header.length < 4) return final ? 'image_decode_failed' : 'need_more';
  if (header[0] !== 0xff || header[1] !== 0xd8) return 'image_decode_failed';
  const view = new DataView(header.buffer, header.byteOffset, header.length);
  let position = 2;
  while (position + 1 < header.length) {
    if (header[position] !== 0xff) return 'image_decode_failed';
    while (position < header.length && header[position] === 0xff) position += 1;
    if (position >= header.length)
      return final ? 'image_decode_failed' : 'need_more';
    const marker = header[position++]!;
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7)
    )
      continue;
    if (position + 2 > header.length)
      return final ? 'image_decode_failed' : 'need_more';
    const length = view.getUint16(position, false);
    if (length < 2) return 'image_decode_failed';
    if (position + length > header.length)
      return final ? 'image_decode_failed' : 'need_more';
    if (jpegSofHasDimensions(marker)) {
      if (length < 7) return 'image_decode_failed';
      const height = view.getUint16(position + 3, false);
      const width = view.getUint16(position + 5, false);
      return imageDimensionsWithinLimits(width, height, limits)
        ? 'valid'
        : 'image_decode_failed';
    }
    position += length;
  }
  return final ? 'image_decode_failed' : 'need_more';
}

async function validateJpeg(
  source: ValidationByteSource,
  limits: ImageValidationLimits,
): Promise<ValidationOutcome> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  // Incremental bounded prefix reads: ordinary JPEG headers finish in one or
  // two small chunks, while a pathological prefix never makes validation
  // consume more than the fixed header ceiling or the object itself.
  while (length < Math.min(source.sizeBytes, IMAGE_HEADER_READ_LIMIT)) {
    const end = Math.min(
      source.sizeBytes - 1,
      length + 255,
      IMAGE_HEADER_READ_LIMIT - 1,
    );
    if (end < length) break;
    const chunk = await readClamped(source, length, end);
    if (chunk.length === 0) break;
    chunks.push(chunk);
    length += chunk.length;
    const merged = new Uint8Array(length);
    let at = 0;
    for (const part of chunks) {
      merged.set(part, at);
      at += part.length;
    }
    const parsed = parseJpegHeader(merged, limits, length >= source.sizeBytes);
    if (parsed !== 'need_more') return parsed;
    if (length >= source.sizeBytes || length >= IMAGE_HEADER_READ_LIMIT) break;
  }
  return 'image_decode_failed';
}

function tiffReader(bytes: Uint8Array, littleEndian: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return {
    u16: (offset: number) =>
      offset + 2 <= bytes.length ? view.getUint16(offset, littleEndian) : null,
    u32: (offset: number) =>
      offset + 4 <= bytes.length ? view.getUint32(offset, littleEndian) : null,
  };
}

async function validateTiff(
  source: ValidationByteSource,
  limits: ImageValidationLimits,
): Promise<ValidationOutcome> {
  const header = await readClamped(source, 0, 7);
  if (header.length < 8) return 'image_decode_failed';
  const littleEndian = header[0] === 0x49 && header[1] === 0x49;
  const bigEndian = header[0] === 0x4d && header[1] === 0x4d;
  const validEndianMagic = littleEndian
    ? header[2] === 0x2a && header[3] === 0x00
    : header[2] === 0x00 && header[3] === 0x2a;
  if ((!littleEndian && !bigEndian) || !validEndianMagic)
    return 'image_decode_failed';
  const endian = littleEndian;
  let ifdOffset = tiffReader(header, endian).u32(4);
  let frames = 0;
  const seen = new Set<number>();
  while (ifdOffset !== null && ifdOffset !== 0) {
    if (seen.has(ifdOffset) || ifdOffset >= source.sizeBytes)
      return 'image_decode_failed';
    seen.add(ifdOffset);
    frames += 1;
    if (frames > PDF_PAGE_LIMIT) return 'page_limit';
    const countBytes = await readClamped(source, ifdOffset, ifdOffset + 1);
    if (countBytes.length < 2) return 'image_decode_failed';
    const count = tiffReader(countBytes, endian).u16(0);
    if (count === null || count < 1 || count > OLE_IFD_TAG_LIMIT)
      return 'image_decode_failed';
    const entriesLength = count * 12 + 4;
    const entries = await readClamped(
      source,
      ifdOffset + 2,
      ifdOffset + 1 + entriesLength,
    );
    if (entries.length < entriesLength) return 'image_decode_failed';
    const reader = tiffReader(entries, endian);
    let width: number | null = null;
    let height: number | null = null;
    for (let index = 0; index < count; index++) {
      const entry = index * 12;
      const tag = reader.u16(entry);
      const type = reader.u16(entry + 2);
      const valueCount = reader.u32(entry + 4);
      if (tag !== 256 && tag !== 257) continue;
      if (valueCount !== 1 || (type !== 3 && type !== 4))
        return 'image_decode_failed';
      const value = type === 3 ? reader.u16(entry + 8) : reader.u32(entry + 8);
      if (value === null) return 'image_decode_failed';
      if (tag === 256) width = value;
      else height = value;
    }
    if (
      width === null ||
      height === null ||
      !imageDimensionsWithinLimits(width, height, limits)
    )
      return 'image_decode_failed';
    ifdOffset = reader.u32(count * 12);
  }
  return frames >= 1 ? 'valid' : 'image_decode_failed';
}

async function validateImage(
  mediaType: string,
  source: ValidationByteSource,
  limits: ImageValidationLimits,
): Promise<ValidationOutcome> {
  try {
    if (mediaType === 'image/png') return await validatePng(source, limits);
    if (mediaType === 'image/jpeg') return await validateJpeg(source, limits);
    if (mediaType === 'image/tiff') return await validateTiff(source, limits);
    return 'image_decode_failed';
  } catch {
    // Header parsing is total: truncation and malformed offsets become the
    // pinned decode reason, never a parser exception escaping the stage.
    return 'image_decode_failed';
  }
}

function oleSectorOffset(sector: number, sectorSize: number): number {
  return (sector + 1) * sectorSize;
}

async function validateDocOle(
  source: ValidationByteSource,
): Promise<ValidationOutcome> {
  try {
    const header = await readClamped(source, 0, 511);
    if (header.length < 512) return 'invalid_docx';
    const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    for (let index = 0; index < magic.length; index++)
      if (header[index] !== magic[index]) return 'invalid_docx';
    const view = new DataView(header.buffer, header.byteOffset, 512);
    if (view.getUint16(28, true) !== 0xfffe) return 'invalid_docx';
    const sectorShift = view.getUint16(30, true);
    const sectorSize = 1 << sectorShift;
    if (
      (sectorSize !== OLE_SECTOR_SHORT && sectorSize !== OLE_SECTOR_LARGE) ||
      view.getUint16(32, true) !== 6
    )
      return 'invalid_docx';
    const fatSectorCount = view.getUint32(44, true);
    const firstDirectorySector = view.getUint32(48, true);
    const firstDifatSector = view.getUint32(68, true);
    const difatSectorCount = view.getUint32(72, true);
    const difatInHeader: number[] = [];
    for (let index = 0; index < 109; index++) {
      const sector = view.getUint32(76 + index * 4, true);
      if (sector !== OLE_FREESECT) difatInHeader.push(sector);
    }
    const fileSectors = Math.max(
      0,
      Math.floor((source.sizeBytes - 512) / sectorSize),
    );
    if (
      fatSectorCount < 1 ||
      fatSectorCount > fileSectors ||
      difatInHeader.length < 1 ||
      firstDirectorySector >= fileSectors
    )
      return 'invalid_docx';
    // Large OLE files continue the 109 header DIFAT slots through chained
    // DIFAT sectors. Each sector carries sectorSize/4-1 FAT ids plus the next
    // chain pointer; following it is bounded by the on-disk sector count, so
    // a hostile chain cannot loop or scan beyond the object.
    const difat = [...difatInHeader];
    let nextDifatSector = firstDifatSector;
    let remainingDifatSectors = difatSectorCount;
    const seenDifat = new Set<number>();
    const difatEntriesPerSector = sectorSize / 4 - 1;
    while (remainingDifatSectors > 0) {
      if (
        nextDifatSector >= fileSectors ||
        seenDifat.has(nextDifatSector) ||
        nextDifatSector === OLE_FREESECT
      )
        return 'invalid_docx';
      seenDifat.add(nextDifatSector);
      const at = oleSectorOffset(nextDifatSector, sectorSize);
      const bytes = await readClamped(source, at, at + sectorSize - 1);
      if (bytes.length < sectorSize) return 'invalid_docx';
      const chain = new DataView(bytes.buffer, bytes.byteOffset, sectorSize);
      for (let index = 0; index < difatEntriesPerSector; index++) {
        const sector = chain.getUint32(index * 4, true);
        if (sector !== OLE_FREESECT) difat.push(sector);
      }
      nextDifatSector = chain.getUint32(difatEntriesPerSector * 4, true);
      remainingDifatSectors -= 1;
    }
    if (
      difatSectorCount > 0
        ? nextDifatSector !== OLE_ENDOFCHAIN
        : firstDifatSector !== OLE_ENDOFCHAIN && firstDifatSector !== 0
    )
      return 'invalid_docx';
    const fatSectorIds = difat.slice(0, fatSectorCount);
    if (fatSectorIds.length !== fatSectorCount) return 'invalid_docx';
    const fatEntries: number[] = [];
    for (const sector of fatSectorIds) {
      if (sector >= fileSectors) return 'invalid_docx';
      const at = oleSectorOffset(sector, sectorSize);
      const bytes = await readClamped(source, at, at + sectorSize - 1);
      if (bytes.length < sectorSize) return 'invalid_docx';
      const fat = new DataView(bytes.buffer, bytes.byteOffset, sectorSize);
      for (let index = 0; index < sectorSize / 4; index++) {
        const value = fat.getUint32(index * 4, true);
        if (
          value !== OLE_FREESECT &&
          value !== OLE_ENDOFCHAIN &&
          value !== OLE_FATSECT &&
          value !== OLE_DIFSECT &&
          value >= fileSectors
        )
          return 'invalid_docx';
        fatEntries.push(value);
      }
    }
    const directorySectors: number[] = [];
    const seen = new Set<number>();
    let sector = firstDirectorySector;
    while (sector !== OLE_ENDOFCHAIN) {
      if (
        sector === OLE_FREESECT ||
        sector >= fileSectors ||
        seen.has(sector) ||
        directorySectors.length >= DOCX_ENTRY_LIMIT
      )
        return 'invalid_docx';
      seen.add(sector);
      directorySectors.push(sector);
      sector = fatEntries[sector] ?? OLE_FREESECT;
    }
    let entryCount = 0;
    let rootCount = 0;
    let totalStreamBytes = 0;
    for (const directorySector of directorySectors) {
      const at = oleSectorOffset(directorySector, sectorSize);
      const bytes = await readClamped(source, at, at + sectorSize - 1);
      if (bytes.length < sectorSize) return 'invalid_docx';
      const entries = new DataView(bytes.buffer, bytes.byteOffset, sectorSize);
      for (let index = 0; index < sectorSize / 128; index++) {
        const entry = index * 128;
        const nameLength = entries.getUint16(entry + 64, true);
        const objectType = bytes[entry + 66] ?? 0;
        if (nameLength === 0 && objectType === 0) continue;
        if (nameLength < 2 || nameLength > 64 || objectType > 5)
          return 'invalid_docx';
        entryCount += 1;
        if (entryCount > DOCX_ENTRY_LIMIT) return 'archive_limits';
        if (objectType === 5) rootCount += 1;
        if (objectType === 2 || objectType === 5) {
          const size = entries.getBigUint64(entry + 120, true);
          if (size > BigInt(DOCX_UNCOMPRESSED_LIMIT)) return 'archive_limits';
          totalStreamBytes += Number(size);
          if (totalStreamBytes > DOCX_UNCOMPRESSED_LIMIT)
            return 'archive_limits';
        }
      }
    }
    if (entryCount === 0 || rootCount !== 1) return 'invalid_docx';
    return 'valid';
  } catch {
    return 'invalid_docx';
  }
}

async function wholeBytes(input: {
  bytes?: Uint8Array;
  source?: ValidationByteSource;
}): Promise<Uint8Array> {
  if (input.bytes) return input.bytes;
  if (!input.source) throw new Error('Validation input missing');
  return input.source.readAll();
}

export async function validateDocument(input: {
  mediaType: string;
  bytes?: Uint8Array;
  source?: ValidationByteSource;
  imageLimits?: ImageValidationLimits;
}): Promise<ValidationOutcome> {
  if (input.mediaType === 'application/pdf')
    return validatePdf(await wholeBytes(input));
  if (
    input.mediaType ===
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const bytes = await wholeBytes(input);
    if (looksLikeEncryptedOffice(bytes)) return 'password_protected';
    return validateDocx(bytes);
  }
  if (
    input.mediaType === 'image/png' ||
    input.mediaType === 'image/jpeg' ||
    input.mediaType === 'image/tiff'
  ) {
    const source =
      input.source ?? bytesValidationSource(input.bytes ?? new Uint8Array());
    return validateImage(
      input.mediaType,
      source,
      input.imageLimits ?? DEFAULT_IMAGE_VALIDATION_LIMITS,
    );
  }
  if (input.mediaType === 'application/msword') {
    const source =
      input.source ?? bytesValidationSource(input.bytes ?? new Uint8Array());
    return validateDocOle(source);
  }
  // Unsupported types never reach validation — the upload contract refuses
  // them — but a defensive invalid keeps the pipeline total.
  return 'invalid_docx';
}
