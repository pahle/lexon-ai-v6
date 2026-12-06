import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
