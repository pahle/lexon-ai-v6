import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { arch, platform } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
);

interface Options {
  fastImage: string;
  bestImage: string;
  envelopeTier: 'fast' | 'best';
  sandboxImage: string;
  output: string;
  repetitions: number;
  jobs: number;
  skipWorst: boolean;
  skipEnvelopes: boolean;
  skipDocx: boolean;
  skipTiers: boolean;
}

interface DockerResult {
  stdout: string;
  stderr: string;
}

function usage(): string {
  return [
    'Usage: node evals/dist/ocr-measure.js [options]',
    '  --fast-image TAG           document-worker image built with TESSDATA_TIER=fast',
    '  --best-image TAG           document-worker image built with TESSDATA_TIER=best',
    '  --envelope-tier fast|best  tier image used for OCR envelope runs (default fast)',
    '  --sandbox-image TAG        LibreOffice sandbox image',
    '  --output PATH              measurement JSON output',
    '  --repetitions N            tesseract repetitions per corpus fixture (default 2)',
    '  --jobs N                   OCRmyPDF --jobs for envelope runs (default 2)',
    '  --skip-worst               skip the generated 500-page worst-case run',
    '  --skip-envelopes           measure only fast/best corpus tiers',
    '  --skip-docx                skip the 30-page LibreOffice rendition envelope',
    '  --skip-tiers               skip fast/best corpus measurements (rerun helper)',
  ].join('\n');
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    fastImage: 'lexon-t15-document-worker-measure:latest',
    bestImage: 'lexon-t15-document-worker-measure-best:latest',
    envelopeTier: 'fast',
    sandboxImage: 'lexon-t15-libreoffice-sandbox-measure:latest',
    output: '/tmp/lexon-f71-ocr-measurements.json',
    repetitions: 2,
    jobs: 2,
    skipWorst: false,
    skipEnvelopes: false,
    skipDocx: false,
    skipTiers: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = (): string => {
      index += 1;
      const item = argv[index];
      if (!item) throw new Error(`missing value for ${flag}\n${usage()}`);
      return item;
    };
    switch (flag) {
      case '--fast-image':
        options.fastImage = value();
        break;
      case '--best-image':
        options.bestImage = value();
        break;
      case '--envelope-tier': {
        const tier = value();
        if (tier !== 'fast' && tier !== 'best')
          throw new Error(`--envelope-tier must be fast or best\n${usage()}`);
        options.envelopeTier = tier;
        break;
      }
      case '--sandbox-image':
        options.sandboxImage = value();
        break;
      case '--output':
        options.output = value();
        break;
      case '--repetitions':
        options.repetitions = Number.parseInt(value(), 10);
        break;
      case '--jobs':
        options.jobs = Number.parseInt(value(), 10);
        break;
      case '--skip-worst':
        options.skipWorst = true;
        break;
      case '--skip-envelopes':
        options.skipEnvelopes = true;
        break;
      case '--skip-docx':
        options.skipDocx = true;
        break;
      case '--skip-tiers':
        options.skipTiers = true;
        break;
      case '--help':
        throw new Error(usage());
      default:
        throw new Error(`unknown option ${flag}\n${usage()}`);
    }
  }
  if (!Number.isInteger(options.repetitions) || options.repetitions < 1)
    throw new Error('--repetitions must be a positive integer');
  if (!Number.isInteger(options.jobs) || options.jobs < 1)
    throw new Error('--jobs must be a positive integer');
  return options;
}

async function docker(
  args: string[],
  timeoutMs = 30_000,
): Promise<DockerResult> {
  const result = await execFileAsync('docker', args, {
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  return { stdout: result.stdout, stderr: result.stderr };
}

function parseJson(stdout: string, label: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(stdout);
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    // handled by the error below
  }
  throw new Error(`${label} did not produce one JSON object on stdout`);
}

function numberAt(value: unknown, path: readonly string[]): number {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return Number.NaN;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'number' ? current : Number.NaN;
}

function booleanAt(value: unknown, path: readonly string[]): boolean {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return false;
    current = (current as Record<string, unknown>)[key];
  }
  return current === true;
}

async function imageFacts(tag: string): Promise<Record<string, unknown>> {
  const inspected = await docker([
    'image',
    'inspect',
    tag,
    '--format',
    '{{.Id}}|{{.Os}}|{{.Architecture}}|{{.Created}}',
  ]);
  const [id = '', os = '', architecture = '', created = ''] = inspected.stdout
    .trim()
    .split('|');
  return { tag, id, os, architecture, created };
}

async function dockerFacts(): Promise<Record<string, unknown>> {
  const server = await docker(['version', '--format', '{{.Server.Version}}']);
  const client = await docker(['version', '--format', '{{.Client.Version}}']);
  return {
    serverVersion: server.stdout.trim(),
    clientVersion: client.stdout.trim(),
    hostPlatform: `${platform()}/${arch()}`,
  };
}

function ocrRunArgs(
  image: string,
  mode: 'tiers' | 'ocr-envelope',
  options: Options,
  pages: number | null,
): string[] {
  const args = [
    'run',
    '--rm',
    '--network',
    'none',
    '--memory',
    '3g',
    '--cpus',
    '2',
    '--tmpfs',
    '/tmp:size=3g,mode=1777',
    '-v',
    `${repositoryRoot}/evals:/measure/evals:ro`,
    '-v',
    `${repositoryRoot}/backend/ocr-driver:/measure/ocr-driver:ro`,
    image,
    '/opt/lexon/ocr-venv/bin/python',
    '/measure/evals/ocr_measure/measure_in_container.py',
    '--mode',
    mode,
    '--corpus',
    '/measure/evals/ocr-fixtures',
    '--driver',
    '/measure/ocr-driver/ocr_driver.py',
  ];
  if (mode === 'tiers') args.push('--repetitions', String(options.repetitions));
  if (pages !== null)
    args.push('--pages', String(pages), '--jobs', String(options.jobs));
  return args;
}

async function runOcrMeasurement(
  image: string,
  mode: 'tiers' | 'ocr-envelope',
  options: Options,
  pages: number | null,
): Promise<Record<string, unknown>> {
  const timeoutMs =
    mode === 'tiers'
      ? 15 * 60_000
      : pages !== null && pages >= 500
        ? 90 * 60_000
        : 20 * 60_000;
  const result = await docker(
    ocrRunArgs(image, mode, options, pages),
    timeoutMs,
  );
  const parsed = parseJson(result.stdout, `${image} ${mode}`);
  parsed.dockerStderrBytes = result.stderr.length;
  return parsed;
}

async function waitForSandbox(container: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      await docker([
        'exec',
        container,
        'python3',
        '-c',
        "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8080/health',timeout=2).read()",
      ]);
      return;
    } catch {
      // The wrapper is still starting.
    }
    if (Date.now() >= deadline)
      throw new Error('LibreOffice sandbox did not become healthy within 20 s');
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
}

async function measureDocxRendition(
  options: Options,
): Promise<Record<string, unknown>> {
  const started = await docker([
    'run',
    '--detach',
    '--rm',
    '--network',
    'none',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--memory',
    '2g',
    '--cpus',
    '1',
    '--tmpfs',
    '/tmp:size=67108864,uid=1001,gid=1001,mode=0700',
    '--tmpfs',
    '/work:size=536870912,uid=1001,gid=1001,mode=0700',
    '-v',
    `${repositoryRoot}/evals:/measure/evals:ro`,
    options.sandboxImage,
  ]);
  const container = started.stdout.trim();
  if (!/^[a-f0-9]{12,64}$/u.test(container))
    throw new Error(`unexpected sandbox container id: ${container}`);
  try {
    await waitForSandbox(container);
    const measured = await docker(
      [
        'exec',
        container,
        'python3',
        '/measure/evals/ocr_measure/measure_docx_in_sandbox.py',
        '--pages',
        '30',
      ],
      180_000,
    );
    const parsed = parseJson(measured.stdout, 'LibreOffice DOCX measurement');
    parsed.dockerStderrBytes = measured.stderr.length;
    parsed.containerShape = {
      network: 'none',
      readOnlyRootfs: true,
      capDrop: 'ALL',
      memory: '2g',
      cpus: 1,
      tmpfs: ['/tmp 67108864 bytes', '/work 536870912 bytes'],
    };
    return parsed;
  } finally {
    await docker(['stop', container], 15_000).catch(() => undefined);
  }
}

function tierComparison(
  fast: Record<string, unknown>,
  best: Record<string, unknown>,
): Record<string, number> {
  return {
    fastCer: numberAt(fast, ['tiers', 'summary', 'cer']),
    bestCer: numberAt(best, ['tiers', 'summary', 'cer']),
    fastWer: numberAt(fast, ['tiers', 'summary', 'wer']),
    bestWer: numberAt(best, ['tiers', 'summary', 'wer']),
    fastSecondsPerPageMean: numberAt(fast, [
      'tiers',
      'summary',
      'durationSecondsPerPageMean',
    ]),
    bestSecondsPerPageMean: numberAt(best, [
      'tiers',
      'summary',
      'durationSecondsPerPageMean',
    ]),
    fastProcessTreePeakBytesMax: numberAt(fast, [
      'tiers',
      'summary',
      'processTreePeakBytesMax',
    ]),
    bestProcessTreePeakBytesMax: numberAt(best, [
      'tiers',
      'summary',
      'processTreePeakBytesMax',
    ]),
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  const [dockerInfo, fastImage, bestImage, sandboxImage] = await Promise.all([
    dockerFacts(),
    imageFacts(options.fastImage),
    imageFacts(options.bestImage),
    imageFacts(options.sandboxImage),
  ]);

  // Accuracy/performance measurements are sequential by design: parallel
  // containers would contend for CPU and invalidate both seconds/page and RSS.
  const fast = options.skipTiers
    ? { skipped: true }
    : await runOcrMeasurement(options.fastImage, 'tiers', options, null);
  const best = options.skipTiers
    ? { skipped: true }
    : await runOcrMeasurement(options.bestImage, 'tiers', options, null);

  const envelopeImage =
    options.envelopeTier === 'best' ? options.bestImage : options.fastImage;
  const envelopes: Record<string, unknown> = {};
  if (!options.skipEnvelopes) {
    envelopes.ocr20Page = await runOcrMeasurement(
      envelopeImage,
      'ocr-envelope',
      options,
      20,
    );
    if (!options.skipWorst)
      envelopes.ocr500PageWorstCase = await runOcrMeasurement(
        envelopeImage,
        'ocr-envelope',
        options,
        500,
      );
    if (!options.skipDocx)
      envelopes.docx30PageRendition = await measureDocxRendition(options);
  }

  const ocr20 = envelopes.ocr20Page as Record<string, unknown> | undefined;
  const worst = envelopes.ocr500PageWorstCase as
    Record<string, unknown> | undefined;
  const docx = envelopes.docx30PageRendition as
    Record<string, unknown> | undefined;
  const result: Record<string, unknown> = {
    schemaVersion: 1,
    startedAt,
    finishedAt: new Date().toISOString(),
    options: {
      fastImage: options.fastImage,
      bestImage: options.bestImage,
      envelopeTier: options.envelopeTier,
      sandboxImage: options.sandboxImage,
      repetitions: options.repetitions,
      jobs: options.jobs,
      skipWorst: options.skipWorst,
      skipEnvelopes: options.skipEnvelopes,
      skipDocx: options.skipDocx,
      skipTiers: options.skipTiers,
    },
    docker: dockerInfo,
    images: {
      fast: fastImage,
      best: bestImage,
      envelope: await imageFacts(envelopeImage),
      sandbox: sandboxImage,
    },
    measurementContainerShape: {
      network: 'none',
      memory: '3g',
      cpus: 2,
      tmpfs: '/tmp size 3g',
      note: 'emulates the OCR job tmpfs inside the LEX-ARC-001 Document Worker budget',
    },
    tierMeasurements: { fast, best },
    tierComparison: tierComparison(fast, best),
    envelopes,
    envelopeEvaluation: {
      ocr20DurationSeconds: numberAt(ocr20, [
        'ocrEnvelope',
        'driver',
        'durationSeconds',
      ]),
      ocr20WithinFiveMinutes:
        numberAt(ocr20, ['ocrEnvelope', 'driver', 'durationSeconds']) < 300,
      ocr20WithinTwoMinuteWarning:
        numberAt(ocr20, ['ocrEnvelope', 'driver', 'durationSeconds']) < 120,
      ocr20ProcessTreePeakBytes: numberAt(ocr20, [
        'ocrEnvelope',
        'driver',
        'resources',
        'processTreePeakBytes',
      ]),
      ocr20TmpfsPeakBytes: numberAt(ocr20, [
        'ocrEnvelope',
        'driver',
        'resources',
        'tmpfsPeakBytes',
      ]),
      worst500Completed: booleanAt(worst, [
        'ocrEnvelope',
        'driver',
        'envelope',
        'ok',
      ]),
      worst500DurationSeconds: numberAt(worst, [
        'ocrEnvelope',
        'driver',
        'durationSeconds',
      ]),
      worst500ProcessTreePeakBytes: numberAt(worst, [
        'ocrEnvelope',
        'driver',
        'resources',
        'processTreePeakBytes',
      ]),
      worst500CgroupCurrentPeakBytes: numberAt(worst, [
        'ocrEnvelope',
        'driver',
        'resources',
        'cgroupCurrentPeakBytes',
      ]),
      worst500TmpfsPeakBytes: numberAt(worst, [
        'ocrEnvelope',
        'driver',
        'resources',
        'tmpfsPeakBytes',
      ]),
      docx30DurationSeconds: numberAt(docx, ['durationSeconds']),
      docx30WithinSixtySeconds: numberAt(docx, ['durationSeconds']) < 60,
      docx30HttpStatus: numberAt(docx, ['httpStatus']),
    },
  };

  const outputPath = resolve(options.output);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  const evaluation = result.envelopeEvaluation as Record<string, unknown>;
  console.log(`measurement JSON written: ${outputPath}`);
  console.log(
    `tier aggregate CER fast/best: ${String(numberAt(result, ['tierComparison', 'fastCer']))}/${String(numberAt(result, ['tierComparison', 'bestCer']))}; WER fast/best: ${String(numberAt(result, ['tierComparison', 'fastWer']))}/${String(numberAt(result, ['tierComparison', 'bestWer']))}`,
  );
  console.log(
    `20-page OCR seconds: ${String(evaluation.ocr20DurationSeconds)}; 30-page DOCX seconds: ${String(evaluation.docx30DurationSeconds)}; 500-page completed: ${String(evaluation.worst500Completed)}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
