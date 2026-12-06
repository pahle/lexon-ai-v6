import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LibreOfficeConversionPort } from './libreoffice-client.js';

/* ---- DOC encryption probe -----------------------------------------------
 * A password-protected legacy DOC is classified worker-side so the pipeline
 * can fail it non-retryable instead of burning sandbox attempts. The
 * authoritative marker is MS-DOC FibBase.fEncrypted — bit 0x0100 of the
 * 16-bit flags at offset 10 of the WordDocument stream — which every legacy
 * encryption mechanism (XOR obfuscation, RC4, RC4 CryptoAPI) is required to
 * set; an EncryptionInfo stream is an additional standard/agile marker. The
 * probe is a bounded structural OLE2 parse with mini-stream extraction:
 * small documents keep their WordDocument stream in the mini stream, so both
 * paths are required. Input here has already passed original-side OLE
 * validation, but every read is still bounds-checked — any parse failure is
 * "not provably encrypted" (false), because conversion failure is then the
 * honest retryable classification. */

const OLE2_MAGIC_BYTES = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const OLE_ENDOFCHAIN = 0xfffffffe;
const OLE_FREESECT = 0xffffffff;
const OLE_PROBE_MAX_SECTORS = 200_000;
const OLE_PROBE_MAX_ENTRIES = 2000;

function u32le(view: DataView, offset: number): number | null {
  return offset + 4 <= view.byteLength ? view.getUint32(offset, true) : null;
}

export function probeDocEncryption(bytes: Uint8Array): boolean {
  try {
    if (bytes.length < 512) return false;
    for (let index = 0; index < OLE2_MAGIC_BYTES.length; index += 1)
      if (bytes[index] !== OLE2_MAGIC_BYTES[index]) return false;
    const header = new DataView(bytes.buffer, bytes.byteOffset, 512);
    if (header.getUint16(28, true) !== 0xfffe) return false;
    const sectorShift = header.getUint16(30, true);
    const sectorSize = 1 << sectorShift;
    if (sectorSize !== 512 && sectorSize !== 4096) return false;
    const miniSectorShift = header.getUint16(32, true);
    const miniSectorSize = 1 << miniSectorShift;
    if (miniSectorSize !== 64) return false;
    const fatSectorCount = u32le(header, 44);
    const firstDirectorySector = u32le(header, 48);
    const miniCutoff = u32le(header, 56);
    const firstMiniFatSector = u32le(header, 60);
    if (
      fatSectorCount === null ||
      firstDirectorySector === null ||
      miniCutoff === null ||
      firstMiniFatSector === null ||
      fatSectorCount < 1
    )
      return false;
    const fileSectors = Math.max(
      0,
      Math.floor((bytes.length - 512) / sectorSize),
    );
    if (fileSectors < 1 || fileSectors > OLE_PROBE_MAX_SECTORS) return false;
    const readSector = (sector: number): Uint8Array | null => {
      if (sector >= fileSectors) return null;
      const at = 512 + sector * sectorSize;
      if (at + sectorSize > bytes.length) return null;
      return bytes.subarray(at, at + sectorSize);
    };
    // DIFAT: the 109 header slots (files beyond that need chained DIFAT
    // sectors — follow them the same bounded way the validator does).
    const difat: number[] = [];
    for (let index = 0; index < 109; index += 1) {
      const sector = u32le(header, 76 + index * 4);
      if (sector !== null && sector !== OLE_FREESECT) difat.push(sector);
    }
    let nextDifatSector = u32le(header, 68) ?? OLE_ENDOFCHAIN;
    let remainingDifat = u32le(header, 72) ?? 0;
    const seenDifat = new Set<number>();
    const difatEntriesPerSector = sectorSize / 4 - 1;
    while (remainingDifat > 0) {
      if (
        nextDifatSector >= fileSectors ||
        seenDifat.has(nextDifatSector) ||
        nextDifatSector === OLE_FREESECT
      )
        return false;
      seenDifat.add(nextDifatSector);
      const sectorBytes = readSector(nextDifatSector);
      if (!sectorBytes) return false;
      const view = new DataView(
        sectorBytes.buffer,
        sectorBytes.byteOffset,
        sectorSize,
      );
      for (let index = 0; index < difatEntriesPerSector; index += 1) {
        const sector = u32le(view, index * 4);
        if (sector !== null && sector !== OLE_FREESECT) difat.push(sector);
      }
      nextDifatSector =
        u32le(view, difatEntriesPerSector * 4) ?? OLE_ENDOFCHAIN;
      remainingDifat -= 1;
    }
    if (difat.length < fatSectorCount) return false;
    // FAT entries in order.
    const fat: number[] = [];
    for (const sector of difat.slice(0, fatSectorCount)) {
      const sectorBytes = readSector(sector);
      if (!sectorBytes) return false;
      const view = new DataView(
        sectorBytes.buffer,
        sectorBytes.byteOffset,
        sectorSize,
      );
      for (let index = 0; index < sectorSize / 4; index += 1)
        fat.push(view.getUint32(index * 4, true));
    }
    const followChain = (start: number, cap: number): number[] | null => {
      // Stops at the cap rather than failing: callers reading a stream prefix
      // need only the leading sectors, and a too-short chain still surfaces
      // as a short read below. Loops and out-of-file sectors stay fatal.
      const out: number[] = [];
      const seen = new Set<number>();
      let sector = start;
      while (sector !== OLE_ENDOFCHAIN && out.length < cap) {
        if (
          sector === OLE_FREESECT ||
          sector >= fileSectors ||
          seen.has(sector)
        )
          return null;
        seen.add(sector);
        out.push(sector);
        const next = fat[sector];
        if (next === undefined) return null;
        sector = next;
      }
      return out;
    };
    const readRegularStream = (
      start: number,
      size: number,
    ): Uint8Array | null => {
      const sectorsNeeded = Math.ceil(size / sectorSize) || 1;
      const chain = followChain(start, Math.max(sectorsNeeded, 1));
      if (!chain) return null;
      const out = new Uint8Array(size);
      let written = 0;
      for (const sector of chain) {
        const sectorBytes = readSector(sector);
        if (!sectorBytes) return null;
        const take = Math.min(sectorSize, size - written);
        out.set(sectorBytes.subarray(0, take), written);
        written += take;
        if (written >= size) return out;
      }
      return written >= size ? out : null;
    };
    // Directory walk.
    const directorySectors = followChain(firstDirectorySector, 1024);
    if (!directorySectors) return false;
    interface OleEntry {
      name: string;
      type: number;
      start: number;
      size: number;
    }
    const entries: OleEntry[] = [];
    for (const directorySector of directorySectors) {
      const sectorBytes = readSector(directorySector);
      if (!sectorBytes) return false;
      for (let index = 0; index < sectorSize / 128; index += 1) {
        const entry = index * 128;
        if (entry + 128 > sectorBytes.length) return false;
        const nameLength = new DataView(
          sectorBytes.buffer,
          sectorBytes.byteOffset + entry,
          128,
        ).getUint16(64, true);
        const type = sectorBytes[entry + 66] ?? 0;
        if (nameLength === 0 && type === 0) continue;
        if (nameLength < 2 || nameLength > 64) return false;
        const nameBytes = sectorBytes.subarray(entry, entry + nameLength - 2);
        let name = '';
        for (let char = 0; char + 1 < nameBytes.length; char += 2)
          name += String.fromCharCode(
            nameBytes[char]! | (nameBytes[char + 1]! << 8),
          );
        const entryView = new DataView(
          sectorBytes.buffer,
          sectorBytes.byteOffset + entry,
          128,
        );
        entries.push({
          name,
          type,
          start: entryView.getUint32(116, true),
          size: Number(entryView.getBigUint64(120, true)),
        });
        if (entries.length > OLE_PROBE_MAX_ENTRIES) return false;
      }
    }
    if (
      entries.some(
        (entry) => entry.type === 2 && entry.name === 'EncryptionInfo',
      )
    )
      return true;
    const wordDocument = entries.find(
      (entry) => entry.type === 2 && entry.name === 'WordDocument',
    );
    if (!wordDocument || wordDocument.size < 12) return false;
    let fib: Uint8Array | null = null;
    if (wordDocument.size >= miniCutoff) {
      fib = readRegularStream(wordDocument.start, 12);
    } else {
      // Mini-stream path: mini sectors live inside the root entry's regular
      // stream, indexed through the mini FAT chain.
      const root = entries.find((entry) => entry.type === 5);
      if (!root || root.size < 1) return false;
      const miniStream = readRegularStream(root.start, root.size);
      if (!miniStream) return false;
      const miniFatSectors = followChain(firstMiniFatSector, 256);
      if (!miniFatSectors) return false;
      const miniFat: number[] = [];
      for (const sector of miniFatSectors) {
        const sectorBytes = readSector(sector);
        if (!sectorBytes) return false;
        const view = new DataView(
          sectorBytes.buffer,
          sectorBytes.byteOffset,
          sectorSize,
        );
        for (let index = 0; index < sectorSize / 4; index += 1)
          miniFat.push(view.getUint32(index * 4, true));
      }
      const out = new Uint8Array(12);
      let written = 0;
      let miniSector = wordDocument.start;
      const seenMini = new Set<number>();
      const miniSectorsNeeded = Math.ceil(12 / miniSectorSize);
      while (written < 12) {
        if (
          miniSector === OLE_ENDOFCHAIN ||
          miniSector === OLE_FREESECT ||
          seenMini.has(miniSector) ||
          seenMini.size >= miniSectorsNeeded + 1 ||
          miniSector >= miniFat.length
        )
          return false;
        seenMini.add(miniSector);
        const at = miniSector * miniSectorSize;
        if (at + miniSectorSize > miniStream.length) return false;
        const take = Math.min(miniSectorSize, 12 - written);
        out.set(miniStream.subarray(at, at + take), written);
        written += take;
        miniSector = miniFat[miniSector] ?? OLE_ENDOFCHAIN;
      }
      fib = out;
    }
    if (!fib || fib.length < 12) return false;
    const flags = fib[10]! | (fib[11]! << 8);
    return (flags & 0x0100) !== 0;
  } catch {
    return false;
  }
}

/** Image conversion boundary. img2pdf runs out-of-process so Pillow decode
 * failures and memory pressure cannot compromise the worker; the input file
 * is already original-side validated (M1) and is bounded by the 50 MiB upload
 * contract. Process stderr is deliberately discarded beyond a capped length:
 * image parsers can echo input-adjacent metadata and no content may enter logs. */
export interface ImageConversionResult {
  bytes: Uint8Array;
  dpiFallbackUsed: boolean;
  dpiDefault: number;
  frames: number;
}

export interface ImageConversionPort {
  convertImageToPdf(input: {
    mediaType: string;
    plaintext: Uint8Array;
    defaultDpi: number;
  }): Promise<ImageConversionResult>;
}

export class ImageDecodeError extends Error {
  constructor() {
    super('image_decode_failed');
  }
}
export class ImageConversionUnavailableError extends Error {
  constructor() {
    super('processing_unavailable');
  }
}

export function convertedPdfObjectKey(input: {
  orgId: string;
  documentId: string;
  versionId: string;
  objectId: string;
}): string {
  return `active/${input.orgId}/${input.documentId}/${input.versionId}/converted-pdf/${input.objectId}`;
}

export interface Img2pdfConverterOptions {
  pythonPath: string;
  runnerPath: string;
  timeoutMs?: number;
  workdir?: string;
}

async function runProcess(input: {
  command: string;
  args: string[];
  timeoutMs: number;
  cwd: string;
}): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(input.command, input.args, {
      cwd: input.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) child.kill('SIGKILL');
    }, input.timeoutMs);
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096)
        stderr += chunk.toString('utf8').slice(0, 4096 - stderr.length);
    });
    child.stdout.on('data', () => undefined);
    child.on('error', () => {
      settled = true;
      clearTimeout(timer);
      reject(new ImageConversionUnavailableError());
    });
    child.on('close', (code) => {
      settled = true;
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

export class Img2pdfImageConverter implements ImageConversionPort {
  readonly #options: Required<Omit<Img2pdfConverterOptions, 'workdir'>> & {
    workdir: string;
  };

  constructor(options: Img2pdfConverterOptions) {
    this.#options = {
      pythonPath: options.pythonPath,
      runnerPath: options.runnerPath,
      timeoutMs: options.timeoutMs ?? 60_000,
      workdir: options.workdir ?? tmpdir(),
    };
  }

  async convertImageToPdf(input: {
    mediaType: string;
    plaintext: Uint8Array;
    defaultDpi: number;
  }): Promise<ImageConversionResult> {
    const directory = await mkdtemp(
      join(this.#options.workdir, 'lexon-img2pdf-'),
    );
    try {
      const source = join(directory, 'input-image');
      const output = join(directory, 'output.pdf');
      const metadata = join(directory, 'metadata.json');
      await writeFile(source, input.plaintext, { mode: 0o600 });
      const ran = await runProcess({
        command: this.#options.pythonPath,
        args: [
          this.#options.runnerPath,
          source,
          output,
          metadata,
          String(input.defaultDpi),
        ],
        timeoutMs: this.#options.timeoutMs,
        cwd: directory,
      });
      if (ran.code !== 0) throw new ImageDecodeError();
      const [pdf, rawMetadata] = await Promise.all([
        readFile(output),
        readFile(metadata, 'utf8'),
      ]);
      if (pdf.length < 5 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-')
        throw new ImageConversionUnavailableError();
      const parsed = JSON.parse(rawMetadata) as {
        dpiFallbackUsed?: unknown;
        dpiDefault?: unknown;
        frames?: unknown;
      };
      if (
        typeof parsed.dpiFallbackUsed !== 'boolean' ||
        parsed.dpiDefault !== input.defaultDpi ||
        !Number.isSafeInteger(parsed.frames) ||
        (parsed.frames as number) < 1
      )
        throw new ImageConversionUnavailableError();
      return {
        bytes: new Uint8Array(pdf),
        dpiFallbackUsed: parsed.dpiFallbackUsed,
        dpiDefault: input.defaultDpi,
        frames: parsed.frames as number,
      };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
}

/* ---- DOC conversion through the LibreOffice sandbox ----------------------
 * Legacy DOC converts inside the no-egress sandbox (spec §3.5), never in the
 * worker. The converter is a thin classification layer over the client
 * protocol outcomes: busy is the retryable wait, a killed conversion is the
 * retryable timeout failure, and a corrupt conversion is retryable per
 * decision 12 because nothing can be read without it — except when the OLE
 * probe proves password protection, which no retry can ever fix. */

export interface DocConversionResult {
  bytes: Uint8Array;
}

export interface DocConversionPort {
  convertDocToPdf(input: {
    plaintext: Uint8Array;
  }): Promise<DocConversionResult>;
}

/** Non-retryable: the OLE probe proved FibBase.fEncrypted — retrying the same
 * bytes can never succeed, so the version fails immediately. */
export class DocPasswordProtectedError extends Error {
  constructor() {
    super('password_protected');
    this.name = 'DocPasswordProtectedError';
  }
}

/** Retryable conversion failure (decision 12): corrupt input the sandbox
 * could not convert, or a conversion killed at the wrapper timeout. */
export class DocConversionFailedError extends Error {
  constructor() {
    super('conversion_failed');
    this.name = 'DocConversionFailedError';
  }
}

/** Retryable wait: the sandbox answered busy inside its bounded queue wait. */
export class DocConversionBusyError extends Error {
  constructor() {
    super('conversion_busy');
    this.name = 'DocConversionBusyError';
  }
}

export class SandboxDocConverter implements DocConversionPort {
  constructor(private readonly client: LibreOfficeConversionPort) {}

  async convertDocToPdf(input: {
    plaintext: Uint8Array;
  }): Promise<DocConversionResult> {
    const outcome = await this.client.convertToPdf(input.plaintext);
    if (outcome.status === 'converted') return { bytes: outcome.pdf };
    if (outcome.status === 'busy') throw new DocConversionBusyError();
    if (outcome.status === 'timeout') throw new DocConversionFailedError();
    // conversion_failed: the sandbox could not convert. Probe the plaintext
    // for the encryption marker — a password-protected file must fail
    // non-retryable with its own reason, everything else is the retryable
    // conversion failure of decision 12.
    if (probeDocEncryption(input.plaintext))
      throw new DocPasswordProtectedError();
    throw new DocConversionFailedError();
  }
}
