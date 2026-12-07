import { spawn } from 'node:child_process';
import {
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';

/** F7.1 task 8 — the Node side of the OCR driver boundary. The decrypted
 * source is written tmpfs-only with mode 0600, the Python driver child runs
 * bounded by a wall-clock timeout and a memory limit, and the resulting
 * artifact is read back once and handed to the encrypting sink. No content of
 * any kind enters logs: the child's stderr is discarded beyond a small cap
 * and never surfaced, exactly like the img2pdf boundary.
 *
 * Memory-limit mechanism (reviewer addition A3, uncertainty register
 * resolution): Node spawn has no rlimit option. prlimit is chosen over a
 * cgroup-level bound because it is part of util-linux — Essential in Debian,
 * verified present in the pinned production base image — applies per child,
 * is inherited by the whole tesseract process tree, and needs no cgroup
 * delegation inside the container. When memoryLimitBytes is configured the
 * driver is spawned through `prlimit --as=<bytes> --`; a missing prlimit
 * fails the spawn, which the runner reports as environmental (fail-closed,
 * never silent). The in-container proof lives in the task-8 integration
 * suite. This module deliberately uses erasable-only TypeScript syntax and
 * node-core imports so the production-image proof can execute it directly
 * with Node 24 type stripping. */

export interface OcrPageFact {
  page: number;
  hocr: string;
  wordCount: number;
  weightedConfidenceSum: number;
  weightedLengthSum: number;
  outcome: string;
  confidence: number | null;
}

export interface OcrRunSuccess {
  outcome: 'success';
  argv: string[];
  pages: OcrPageFact[];
}

export interface OcrRunFailure {
  outcome: 'failed';
  classification: 'environmental' | 'corrupt_input';
  detail: string;
}

export type OcrRunResult = OcrRunSuccess | OcrRunFailure;

export interface OcrArtifactSink {
  storeArtifact(plaintext: Uint8Array): Promise<void>;
}

export interface OcrRunnerOptions {
  pythonPath: string;
  driverPath: string;
  workdirRoot: string;
  timeoutMs: number;
  memoryLimitBytes?: number;
  jobs?: number;
  tesseractTimeoutSec?: number;
  skipBigMp?: number;
  /** Low-confidence threshold per spec §3.2 — configuration, default 60. */
  confidenceThreshold?: number;
  env?: Record<string, string | undefined>;
}

interface SpawnedResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  timedOut: boolean;
  spawnError: boolean;
}

function spawnBounded(input: {
  command: string;
  args: string[];
  timeoutMs: number;
  cwd: string;
  env: Record<string, string | undefined>;
}): Promise<SpawnedResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    let timedOut = false;
    let spawnError = false;
    let child;
    try {
      child = spawn(input.command, input.args, {
        cwd: input.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: input.env,
      });
    } catch {
      resolve({
        code: null,
        signal: null,
        stdout,
        timedOut: false,
        spawnError: true,
      });
      return;
    }
    const timer = setTimeout(() => {
      if (!settled) {
        timedOut = true;
        child.kill('SIGKILL');
      }
    }, input.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 65536)
        stdout += chunk.toString('utf8').slice(0, 65536 - stdout.length);
    });
    // stderr is deliberately drained and discarded: OCRmyPDF/Tesseract
    // diagnostics can echo input-adjacent bytes and no content may enter logs.
    child.stderr.on('data', () => undefined);
    child.on('error', () => {
      spawnError = true;
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, signal, stdout, timedOut, spawnError });
    });
  });
}

function failure(
  classification: 'environmental' | 'corrupt_input',
  detail: string,
): OcrRunFailure {
  return { outcome: 'failed', classification, detail };
}

function parseEnvelope(stdout: string): Record<string, unknown> | null {
  const line = stdout.trim().split('\n').pop() ?? '';
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value === 'object' && value !== null && 'ok' in value)
      return value as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

function pageFacts(value: unknown): OcrPageFact[] | null {
  if (!Array.isArray(value)) return null;
  const facts: OcrPageFact[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.page !== 'number' ||
      typeof record.hocr !== 'string' ||
      typeof record.wordCount !== 'number' ||
      typeof record.weightedConfidenceSum !== 'number' ||
      typeof record.weightedLengthSum !== 'number' ||
      typeof record.outcome !== 'string' ||
      !(record.confidence === null || typeof record.confidence === 'number')
    )
      return null;
    facts.push({
      page: record.page,
      hocr: record.hocr,
      wordCount: record.wordCount,
      weightedConfidenceSum: record.weightedConfidenceSum,
      weightedLengthSum: record.weightedLengthSum,
      outcome: record.outcome,
      confidence: record.confidence as number | null,
    });
  }
  return facts;
}

export class OcrRunner {
  readonly #options: {
    pythonPath: string;
    driverPath: string;
    workdirRoot: string;
    timeoutMs: number;
    memoryLimitBytes: number | null;
    jobs: number;
    tesseractTimeoutSec: number;
    skipBigMp: number;
    confidenceThreshold: number;
    env: Record<string, string | undefined>;
  };

  constructor(options: OcrRunnerOptions) {
    this.#options = {
      pythonPath: options.pythonPath,
      driverPath: options.driverPath,
      workdirRoot: options.workdirRoot,
      timeoutMs: options.timeoutMs,
      memoryLimitBytes: options.memoryLimitBytes ?? null,
      jobs: options.jobs ?? 1,
      tesseractTimeoutSec: options.tesseractTimeoutSec ?? 180,
      skipBigMp: options.skipBigMp ?? 250,
      confidenceThreshold: options.confidenceThreshold ?? 60,
      env: options.env ?? ({} as Record<string, string | undefined>),
    };
  }

  async run(input: {
    plaintext?: Uint8Array;
    /** Streaming alternative used by production for multi-hundred-megabyte
     * OCR inputs: write the plaintext directly into the bounded tmpfs source
     * file without materializing it in the worker JS heap. Exactly one of
     * plaintext/writeInput is required. */
    writeInput?: (path: string) => Promise<void>;
    pages: number[];
    sink: OcrArtifactSink;
    /** F7.1 task 10: per-page progress observation. The driver emits no
     * incremental output, but the plugin shadows each page's hOCR into
     * `<workdir>/hocr-shadow` as the page completes — counting those files
     * is the real progress signal, polled on this interval. */
    onProgress?: (pagesDone: number) => void;
    progressPollMs?: number;
  }): Promise<OcrRunResult> {
    const options = this.#options;
    if (input.pages.length === 0)
      return failure('environmental', 'invalid_args');
    // realpath matters: a symlinked workdir root (macOS /tmp -> private/tmp)
    // breaks the OCR subprocess's ability to re-open its own rasters, and the
    // failure surfaces only deep inside tesseract.
    const directory = await realpath(
      await mkdtemp(join(options.workdirRoot, 'lexon-ocr-')),
    );
    try {
      const source = join(directory, 'input.pdf');
      const output = join(directory, 'artifact.pdf');
      if (input.writeInput) {
        await input.writeInput(source);
      } else if (input.plaintext !== undefined) {
        await writeFile(source, input.plaintext, { mode: 0o600 });
        // The multi-hundred-megabyte plaintext now lives as a tmpfs file
        // inside the bounded workdir. Drop the runner's JS reference before
        // the long child process starts; the caller releases its own
        // reference after invoking run(). This is load-bearing for the 3 GiB
        // document-worker cgroup — otherwise every batch carries input
        // plaintext, output artifact, ciphertext, and OCR rasters at once.
        input.plaintext = new Uint8Array();
      } else {
        return failure('environmental', 'invalid_args');
      }

      const driverArgs = [
        options.driverPath,
        '--input',
        source,
        '--output',
        output,
        '--pages',
        JSON.stringify(input.pages),
        '--tesseract-timeout',
        String(options.tesseractTimeoutSec),
        '--jobs',
        String(options.jobs),
        '--skip-big',
        String(options.skipBigMp),
        '--confidence-threshold',
        String(options.confidenceThreshold),
      ];
      let command = options.pythonPath;
      let args = driverArgs;
      if (options.memoryLimitBytes !== null) {
        command = 'prlimit';
        args = [
          `--as=${options.memoryLimitBytes}`,
          '--',
          options.pythonPath,
          ...driverArgs,
        ];
      }
      const progressPollMs = input.progressPollMs ?? 1000;
      let progressTimer: ReturnType<typeof setInterval> | undefined;
      if (input.onProgress) {
        const shadowDir = join(directory, 'hocr-shadow');
        const report = input.onProgress;
        let lastCount = 0;
        progressTimer = setInterval(
          () => {
            readdir(shadowDir)
              .then((entries) => {
                const count = entries.filter((entry) =>
                  entry.endsWith('_ocr_hocr.hocr'),
                ).length;
                if (count > lastCount) {
                  lastCount = count;
                  report(count);
                }
              })
              .catch(() => undefined);
          },
          Math.max(250, progressPollMs),
        );
        progressTimer.unref?.();
      }
      let ran: SpawnedResult;
      try {
        ran = await spawnBounded({
          command,
          args,
          timeoutMs: options.timeoutMs,
          cwd: directory,
          // TMPDIR is pinned inside the per-run workdir so every intermediate —
          // rasterized page images included — stays on the tmpfs mount with the
          // plaintext it derives from. This is load-bearing beyond hygiene:
          // without TMPDIR the platform default can break the OCR subprocess
          // (leptonica fails to re-open its own rasters on macOS /tmp).
          env: { ...options.env, TMPDIR: directory },
        });
      } finally {
        if (progressTimer) clearInterval(progressTimer);
      }

      if (ran.timedOut) return failure('environmental', 'timeout');
      if (ran.spawnError) return failure('environmental', 'spawn_failed');

      const envelope = parseEnvelope(ran.stdout);
      if (!envelope) return failure('environmental', 'no_envelope');
      if (envelope.ok !== true) {
        const classification =
          envelope.classification === 'corrupt_input'
            ? 'corrupt_input'
            : 'environmental';
        const detail =
          typeof envelope.detail === 'string'
            ? envelope.detail
            : 'driver_failed';
        return failure(classification, detail);
      }

      let artifact: Uint8Array;
      try {
        // The child has exited: neither its input nor the artifact file is
        // needed again once read. Free those two full-document tmpfs copies
        // before the encrypting sink runs — the checkpoint sink is the memory
        // peak inside the 3 GiB document-worker cgroup, and the recursive
        // workdir cleanup in `finally` would otherwise happen only after it.
        await rm(source, { force: true }).catch(() => undefined);
        const bytes = await readFile(output);
        if (
          bytes.length < 5 ||
          bytes.subarray(0, 5).toString('latin1') !== '%PDF-'
        )
          return failure('environmental', 'artifact_missing');
        artifact = new Uint8Array(bytes);
        await rm(output, { force: true }).catch(() => undefined);
      } catch {
        return failure('environmental', 'artifact_missing');
      }

      const pages = pageFacts(envelope.pages);
      if (!pages) return failure('environmental', 'envelope_malformed');
      const argv = Array.isArray(envelope.argv)
        ? envelope.argv.filter(
            (item): item is string => typeof item === 'string',
          )
        : [];

      try {
        await input.sink.storeArtifact(artifact);
      } catch {
        return failure('environmental', 'artifact_store_failed');
      }
      return { outcome: 'success', argv, pages };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  }
}
