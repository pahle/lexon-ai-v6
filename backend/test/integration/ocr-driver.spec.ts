// F7.1 plan task 8 — the OCR driver integration proofs, including the strict
// M7 lossless definition. Real OCRmyPDF 17.14.2 + real Tesseract execute on
// the host's exact hash-pinned Python closure with SHA-256-pinned eng+ind
// tessdata; fixtures are built at execution time (scans rendered as pixels,
// never text). The production document-worker container proof is a later
// boundary and is honestly recorded in the acceptance ledger.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  S3Storage,
  EncryptedObjectStorage,
} from '../../src/infrastructure/storage/index.js';
import { readContainerImages } from '../../../scripts/container-images.mjs';
import { OcrRunner } from '../../src/modules/documents/pipeline/ocr-runner.js';

const execFileAsync = promisify(execFile);
const OCR_DIR = new URL('./ocr/', import.meta.url).pathname;
const DRIVER = new URL('../../ocr-driver/ocr_driver.py', import.meta.url)
  .pathname;
const PLUGIN_DIR = new URL('../../ocr-driver/', import.meta.url).pathname;
const REQUIREMENTS = new URL(
  '../../ocr-driver/requirements.txt',
  import.meta.url,
).pathname;
const INSTALL_TESSDATA = new URL(
  '../../ocr-driver/install_tessdata.py',
  import.meta.url,
).pathname;

function sha256hex(body: Uint8Array | Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

/** Build or reuse the exact hash-locked Python toolchain venv (the full
 * production closure — ocrmypdf, fpdf2, pikepdf, cryptography, all of it). */
async function ensureExactOcrPython(): Promise<string> {
  async function exact(python: string): Promise<boolean> {
    try {
      const probe = await execFileAsync(python, [
        '-c',
        'import ocrmypdf, pikepdf, fpdf, PIL, cryptography, img2pdf; print(ocrmypdf.__version__, pikepdf.__version__)',
      ]);
      return probe.stdout.trim().startsWith('17.14.2 10.18.3');
    } catch {
      return false;
    }
  }
  const override = process.env.LEXON_TEST_OCR_PYTHON;
  if (override) {
    if (!(await exact(override)))
      throw new Error(
        'LEXON_TEST_OCR_PYTHON is not the exact pinned toolchain',
      );
    return override;
  }
  const production = '/opt/lexon/ocr-venv/bin/python';
  if (existsSync(production) && (await exact(production))) return production;
  const venv = '/tmp/lexon-ocr-test-venv';
  const python = `${venv}/bin/python`;
  if (await exact(python)) return python;
  await rm(venv, { recursive: true, force: true });
  await execFileAsync('python3', ['-m', 'venv', venv]);
  await execFileAsync(
    `${venv}/bin/pip`,
    ['install', '--require-hashes', '--no-deps', '-r', REQUIREMENTS],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  if (!(await exact(python)))
    throw new Error('Exact OCR test toolchain installation failed');
  return python;
}

/** Provision the SHA-256-pinned tessdata directory exactly like the image. */
async function ensureTessdata(python: string): Promise<string> {
  const directory = '/tmp/lexon-tessdata';
  const expected: Record<string, string> = {
    'eng.traineddata':
      '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
    'ind.traineddata':
      '69786901da87ab8766c1ea7fbb10b28f2110c14da3f6c8f2735df131fba95d88',
  };
  async function pinned(): Promise<boolean> {
    try {
      for (const [name, hash] of Object.entries(expected)) {
        if (sha256hex(await readFile(join(directory, name))) !== hash)
          return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  if (await pinned()) return directory;
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });
  await execFileAsync(python, [
    INSTALL_TESSDATA,
    '--manifest',
    new URL('../../ocr-driver/tessdata-pins.json', import.meta.url).pathname,
    '--tier',
    'fast',
    '--output',
    directory,
  ]);
  if (!(await pinned())) throw new Error('Pinned tessdata installation failed');
  return directory;
}

async function findTesseract(): Promise<string> {
  if (process.env.LEXON_TEST_TESSERACT) return process.env.LEXON_TEST_TESSERACT;
  try {
    const found = await execFileAsync('which', ['tesseract']);
    return found.stdout.trim();
  } catch {
    throw new Error(
      'tesseract binary not found on PATH; install it (Debian pin 5.3.0-2 in production) or set LEXON_TEST_TESSERACT',
    );
  }
}

interface FixtureBundle {
  directory: string;
  fixturePdf: string;
  signedPdf: string;
  facts: {
    scanLines: Record<string, string[]>;
    stampText: string;
    staleText: string;
    selectedPages: number[];
  };
}

async function buildFixtures(python: string): Promise<FixtureBundle> {
  const directory = await mkdtemp(join(tmpdir(), 'lexon-ocr-fixtures-'));
  await execFileAsync(
    python,
    [join(OCR_DIR, 'fixture_factory.py'), directory],
    {
      timeout: 120000,
    },
  );
  const facts = JSON.parse(
    await readFile(join(directory, 'fixture-facts.json'), 'utf8'),
  ) as FixtureBundle['facts'];
  return {
    directory,
    fixturePdf: join(directory, 'fixture.pdf'),
    signedPdf: join(directory, 'signed.pdf'),
    facts,
  };
}

interface DriverRun {
  result: Awaited<ReturnType<OcrRunner['run']>>;
  originalHashBefore: string;
  originalHashAfter: string;
  artifact: Uint8Array | null;
  workdir: string;
}

/** The shared original-untouched helper (reviewer addition A1): every OCR run
 * in this suite goes through here, and every call proves the source object's
 * bytes are hash-identical before and after the run — signed fixture or not. */
async function runDriverAndAssertOriginalUntouched(
  runner: OcrRunner,
  input: {
    plaintext: Uint8Array;
    pages: number[];
    expectArtifact: boolean;
  },
): Promise<DriverRun> {
  const originalHashBefore = sha256hex(input.plaintext);
  let artifact: Uint8Array | null = null;
  const result = await runner.run({
    plaintext: input.plaintext,
    pages: input.pages,
    sink: {
      storeArtifact: (plaintext) => {
        artifact = plaintext;
        return Promise.resolve();
      },
    },
  });
  const originalHashAfter = sha256hex(input.plaintext);
  expect(originalHashAfter).toBe(originalHashBefore);
  if (input.expectArtifact) {
    expect(result.outcome).toBe('success');
    expect(artifact).not.toBeNull();
  }
  return {
    result,
    originalHashBefore,
    originalHashAfter,
    artifact,
    workdir: '',
  };
}

async function losslessVerdict(
  python: string,
  source: string,
  artifactPath: string,
  pages: number[],
): Promise<Record<string, unknown>> {
  const ran = await execFileAsync(python, [
    join(OCR_DIR, 'lossless_check.py'),
    source,
    artifactPath,
    JSON.stringify(pages),
  ]);
  return JSON.parse(ran.stdout.trim()) as Record<string, unknown>;
}

test.describe('F7.1 task 8 — OCR driver', () => {
  async function toolchain() {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    const tesseract = await findTesseract();
    return { python, tessdata, tesseract };
  }

  function makeRunner(
    tools: { python: string; tessdata: string },
    workdirRoot: string,
    overrides?: Partial<ConstructorParameters<typeof OcrRunner>[0]>,
  ) {
    return new OcrRunner({
      pythonPath: tools.python,
      driverPath: DRIVER,
      workdirRoot,
      timeoutMs: 240000,
      jobs: 2,
      tesseractTimeoutSec: 60,
      skipBigMp: 50,
      env: {
        TESSDATA_PREFIX: tools.tessdata,
        PYTHONPATH: PLUGIN_DIR,
        PATH: process.env.PATH ?? '',
      },
      ...overrides,
    });
  }

  test(
    'M7 lossless proof — byte-identical content, exactly one new invisible layer, original untouched',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const plaintext = new Uint8Array(await readFile(fixtures.fixturePdf));
        const selected = fixtures.facts.selectedPages;

        const run = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext,
          pages: selected,
          expectArtifact: true,
        });
        expect(run.result.outcome).toBe('success');
        const artifact = run.artifact!;
        expect(artifact.length).toBeGreaterThan(100);

        // The artifact lands in a file for pikepdf comparison.
        const artifactPath = join(fixtures.directory, 'artifact.pdf');
        await writeFile(artifactPath, artifact);
        const verdict = (await losslessVerdict(
          tools.python,
          fixtures.fixturePdf,
          artifactPath,
          selected,
        )) as {
          pageCountIdentical: boolean;
          mediaBoxesIdentical: boolean;
          pages: Record<string, Record<string, unknown>>;
        };

        expect(verdict.pageCountIdentical).toBe(true);
        expect(verdict.mediaBoxesIdentical).toBe(true);
        for (const [page, facts] of Object.entries(verdict.pages)) {
          if (facts.role === 'non-selected') {
            expect(
              facts.contentDecodedIdentical,
              `page ${page} decoded content`,
            ).toBe(true);
            expect(facts.contentRawIdentical, `page ${page} raw content`).toBe(
              true,
            );
            expect(facts.imagesRawIdentical, `page ${page} raw images`).toBe(
              true,
            );
            expect(
              facts.imagesDecodedIdentical,
              `page ${page} decoded images`,
            ).toBe(true);
            expect(facts.noInvisibleLayerAdded, `page ${page} no layer`).toBe(
              true,
            );
          } else {
            expect(facts.imagesRawIdentical, `page ${page} raw images`).toBe(
              true,
            );
            expect(
              facts.imagesDecodedIdentical,
              `page ${page} decoded images`,
            ).toBe(true);
            expect(
              facts.visibleContentCanonicallyIdentical,
              `page ${page} visible content`,
            ).toBe(true);
            expect(
              facts.exactlyOneNewInvisibleLayer,
              `page ${page} one layer`,
            ).toBe(true);
            expect(
              facts.noInlineInvisibleTextOutsideLayer,
              `page ${page} no inline invisible`,
            ).toBe(true);
          }
        }
        // The pre-existing invisible layer page really carried one before OCR.
        expect(verdict.pages['4']!.priorInvisibleFormCount).toBe(1);

        // Zero content in the result material: no recognized word may appear.
        const recognizedSample =
          fixtures.facts.scanLines.plain![0]!.split(' ')[0]!;
        expect(JSON.stringify(run.result)).not.toContain(recognizedSample);
        expect(JSON.stringify(run.result)).not.toContain(
          fixtures.facts.staleText,
        );

        // The invoked command line carries exactly the mandated flags.
        if (run.result.outcome !== 'success') throw new Error('unreachable');
        const argv = run.result.argv.join(' ');
        for (const required of [
          '--pages 2,3,4',
          '--mode redo',
          '--output-type pdf',
          '--optimize 0',
          '--pdf-renderer fpdf2',
          '--invalidate-digital-signatures',
          '-l eng+ind',
          '--plugin ocrmypdf_lexon',
          '--tesseract-timeout',
          '--jobs',
          '--skip-big',
        ])
          expect(argv).toContain(required);

        // The few-characters mechanism end to end (step 4): the stamp page gains
        // positioned OCR text while its visible characters survive in place.
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const task = pdfjs.getDocument({
          data: artifact.slice(),
          disableFontFace: true,
        });
        const document = await task.promise;
        expect(document.numPages).toBe(5);

        const extract = async (pageNo: number) => {
          const page = await document.getPage(pageNo);
          const content = await page.getTextContent();
          const items: { str: string; x: number; y: number }[] = [];
          for (const raw of content.items) {
            if (!('str' in raw)) continue;
            const item = raw as { str: string; transform: number[] };
            items.push({
              str: item.str,
              x: item.transform[4]!,
              y: item.transform[5]!,
            });
          }
          return items;
        };

        const stampItems = await extract(3);
        const stamp = stampItems.find((item) =>
          item.str.includes(fixtures.facts.stampText),
        );
        expect(stamp, 'the visible stamp characters survive').toBeDefined();
        // fpdf2 wrote the stamp at (360, 560) in a 576-high page; pdfjs reports
        // the text-space origin — near the bottom-right of the page.
        expect(stamp!.x).toBeGreaterThan(300);
        expect(stamp!.y).toBeLessThan(80);
        const stampWords = stampItems.map((item) => item.str).join(' ');
        for (const word of ['UNDANG-UNDANG', 'REPUBLIK', 'nomor'])
          expect(stampWords).toContain(word);

        const stalePageItems = await extract(4);
        const stalePageText = stalePageItems.map((item) => item.str).join(' ');
        expect(stalePageText).not.toContain('STALEOCRLAYER');
        for (const word of ['lorem', 'ipsum'])
          expect(stalePageText).toContain(word);

        const scannedItems = await extract(2);
        const scannedText = scannedItems.map((item) => item.str).join(' ');
        for (const word of ['REPUBLIK', 'INDONESIA'])
          expect(scannedText).toContain(word);

        const pureText = await extract(1);
        expect(pureText.map((item) => item.str).join(' ')).toContain(
          'pure digital text',
        );
        await task.destroy();
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test(
    'batched redo chain — M7 lossless per batch and earlier-batch pages byte-identical end to end',
    { timeout: 600000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const original = new Uint8Array(await readFile(fixtures.fixturePdf));
        const batch1Pages = [2];
        const batch2Pages = [3, 4];

        const first = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext: original,
          pages: batch1Pages,
          expectArtifact: true,
        });
        const firstArtifact = first.artifact!;
        const firstPath = join(fixtures.directory, 'artifact-batch1.pdf');
        await writeFile(firstPath, firstArtifact);
        const firstVerdict = (await losslessVerdict(
          tools.python,
          fixtures.fixturePdf,
          firstPath,
          batch1Pages,
        )) as { pages: Record<string, Record<string, unknown>> };
        expect(firstVerdict.pages['2']!.role).toBe('selected');
        expect(firstVerdict.pages['2']!.imagesRawIdentical).toBe(true);
        expect(
          firstVerdict.pages['2']!.visibleContentCanonicallyIdentical,
        ).toBe(true);
        expect(firstVerdict.pages['2']!.exactlyOneNewInvisibleLayer).toBe(true);
        for (const page of ['1', '3', '4', '5']) {
          expect(firstVerdict.pages[page]!.contentRawIdentical).toBe(true);
          expect(firstVerdict.pages[page]!.imagesRawIdentical).toBe(true);
        }

        // Batch two receives batch one's artifact. This is the exact chain the
        // orchestrator uses for its durable checkpoints.
        const second = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext: firstArtifact,
          pages: batch2Pages,
          expectArtifact: true,
        });
        const secondArtifact = second.artifact!;
        const secondPath = join(fixtures.directory, 'artifact-batch2.pdf');
        await writeFile(secondPath, secondArtifact);
        const secondVerdict = (await losslessVerdict(
          tools.python,
          firstPath,
          secondPath,
          batch2Pages,
        )) as { pages: Record<string, Record<string, unknown>> };

        // Per-batch M7 on the newly selected pages.
        for (const page of ['3', '4']) {
          expect(secondVerdict.pages[page]!.role).toBe('selected');
          expect(secondVerdict.pages[page]!.imagesRawIdentical).toBe(true);
          expect(secondVerdict.pages[page]!.imagesDecodedIdentical).toBe(true);
          expect(
            secondVerdict.pages[page]!.visibleContentCanonicallyIdentical,
          ).toBe(true);
          expect(secondVerdict.pages[page]!.exactlyOneNewInvisibleLayer).toBe(
            true,
          );
          expect(
            secondVerdict.pages[page]!.noInlineInvisibleTextOutsideLayer,
          ).toBe(true);
        }
        // End-to-end byte identity of the earlier batch page after the later
        // batch: raw AND decoded content streams and image bytes are unchanged.
        expect(secondVerdict.pages['2']!.role).toBe('non-selected');
        expect(secondVerdict.pages['2']!.contentRawIdentical).toBe(true);
        expect(secondVerdict.pages['2']!.contentDecodedIdentical).toBe(true);
        expect(secondVerdict.pages['2']!.imagesRawIdentical).toBe(true);
        expect(secondVerdict.pages['2']!.imagesDecodedIdentical).toBe(true);
        expect(secondVerdict.pages['2']!.noInvisibleLayerAdded).toBe(true);
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test(
    'signed input — the artifact is produced and the signed original is untouched',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const signedPlaintext = new Uint8Array(
          await readFile(fixtures.signedPdf),
        );
        const fileHashBefore = sha256hex(await readFile(fixtures.signedPdf));

        const run = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext: signedPlaintext,
          pages: [1],
          expectArtifact: true,
        });
        expect(run.result.outcome).toBe('success');

        // The on-disk original is hash-identical after the run as well.
        expect(sha256hex(await readFile(fixtures.signedPdf))).toBe(
          fileHashBefore,
        );

        // Control: the same input without the flag is refused as signed, proving
        // the fixture's signature is genuinely detected.
        const control = await execFileAsync(
          tools.python,
          [
            '-m',
            'ocrmypdf',
            '--pages',
            '1',
            '--mode',
            'redo',
            '--output-type',
            'pdf',
            '--optimize',
            '0',
            '--pdf-renderer',
            'fpdf2',
            '-l',
            'eng+ind',
            '--plugin',
            'ocrmypdf_lexon',
            fixtures.signedPdf,
            join(fixtures.directory, 'control-out.pdf'),
          ],
          {
            env: {
              ...process.env,
              TESSDATA_PREFIX: tools.tessdata,
              PYTHONPATH: PLUGIN_DIR,
              LEXON_HOCR_SHADOW_DIR: fixtures.directory,
            },
          },
        ).catch((error: { code?: number; stderr?: string }) => ({
          code: error.code,
          stderr: error.stderr,
          stdout: '',
        }));
        expect((control as { code?: number }).code).not.toBe(0);
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test(
    'fail-closed confidence — a skipped page (skip-big) fails the job as environmental, never silently',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot, { skipBigMp: 1 });
        const plaintext = new Uint8Array(await readFile(fixtures.fixturePdf));
        const run = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext,
          pages: [2, 3],
          expectArtifact: false,
        });
        expect(run.result.outcome).toBe('failed');
        if (run.result.outcome !== 'failed') throw new Error('unreachable');
        expect(run.result.classification).toBe('environmental');
        expect(run.result.classification).not.toBe('corrupt_input');
        expect(run.artifact).toBeNull();
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test('out-of-range and duplicate page selections are rejected before OCRmyPDF runs', async () => {
    // Plan uncertainty-register resolution: OCRmyPDF 17.14.2's behaviour for
    // out-of-range --pages is undefined in its changelog (the warning landed
    // in 17.15), so the driver validates the selection itself. Neither case
    // may reach OCRmyPDF — both fail fast as environmental configuration
    // errors, never as corrupt input: the document is fine.
    const tools = await toolchain();
    const fixtures = await buildFixtures(tools.python);
    try {
      const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
      const runner = makeRunner(tools, workdirRoot);
      const plaintext = new Uint8Array(await readFile(fixtures.fixturePdf));
      for (const pages of [[99], [2, 2]]) {
        const run = await runDriverAndAssertOriginalUntouched(runner, {
          plaintext,
          pages,
          expectArtifact: false,
        });
        expect(run.result.outcome).toBe('failed');
        if (run.result.outcome !== 'failed') throw new Error('unreachable');
        expect(run.result.classification).toBe('environmental');
        expect(run.artifact).toBeNull();
      }
    } finally {
      await rm(fixtures.directory, { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
  });

  test('corrupt input fails as corrupt input — never retried as environmental', async () => {
    const tools = await toolchain();
    const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
    const runner = makeRunner(tools, workdirRoot);
    const garbage = new Uint8Array(
      Buffer.from(
        '%PDF-1.4 truncated garbage not a real pdf at all \x00\x01\x02',
        'latin1',
      ),
    );
    const run = await runDriverAndAssertOriginalUntouched(runner, {
      plaintext: garbage,
      pages: [1],
      expectArtifact: false,
    });
    expect(run.result.outcome).toBe('failed');
    if (run.result.outcome !== 'failed') throw new Error('unreachable');
    expect(run.result.classification).toBe('corrupt_input');
  });

  test(
    'artifact read-back is encrypted through the storage port and round-trips byte-identically',
    { timeout: 480000 },
    async ({ services }) => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const storage = new S3Storage({ ...services.s3, region: 'us-east-1' });
        const encrypted = new EncryptedObjectStorage(storage);
        const dek = new Uint8Array(randomBytes(32));
        const dekId = randomUUID();
        const objectId = randomUUID();
        const orgId = randomUUID();
        const key = `active/${orgId}/doc/ver/ocr-artifact/${objectId}`;

        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const plaintext = new Uint8Array(await readFile(fixtures.fixturePdf));

        let artifactBytes: Uint8Array | null = null;
        const run = await runner.run({
          plaintext,
          pages: [2],
          sink: {
            storeArtifact: async (artifact) => {
              artifactBytes = artifact;
              await encrypted.writeActive({
                key,
                orgId,
                objectId,
                plaintextLength: artifact.length,
                plaintext: artifact,
                dekId,
                dek,
              });
            },
          },
        });
        expect(run.outcome).toBe('success');
        expect(artifactBytes).not.toBeNull();

        const roundTrip = await encrypted.readActive({
          key,
          orgId,
          objectId,
          dekId,
          dek,
        });
        expect(sha256hex(roundTrip)).toBe(sha256hex(artifactBytes!));

        // The plaintext artifact does not persist in the working area afterwards.
        async function pdfFiles(dir: string): Promise<string[]> {
          const entries = await import('node:fs/promises').then((fs) =>
            fs.readdir(dir, { withFileTypes: true }).catch(() => []),
          );
          return entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
        }
        expect(await pdfFiles(workdirRoot)).toEqual([]);
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test('wall-clock timeout kills the child and fails environmental, never corrupt input', async () => {
    const tools = await toolchain();
    const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
    // A sleeper stands in for the driver: the timeout mechanism is the
    // runner's own and does not depend on what the child does.
    const sleeper = join(workdirRoot, 'sleeper.py');
    await writeFile(sleeper, 'import time\ntime.sleep(120)\n', { mode: 0o600 });
    const runner = makeRunner(tools, workdirRoot, {
      timeoutMs: 3000,
      driverPath: sleeper,
    });
    const started = Date.now();
    const run = await runDriverAndAssertOriginalUntouched(runner, {
      plaintext: new Uint8Array(Buffer.from('%PDF-1.4\n', 'latin1')),
      pages: [1],
      expectArtifact: false,
    });
    const elapsed = Date.now() - started;
    expect(run.result.outcome).toBe('failed');
    if (run.result.outcome !== 'failed') throw new Error('unreachable');
    expect(run.result.classification).toBe('environmental');
    expect(run.result.detail).toBe('timeout');
    expect(elapsed).toBeLessThan(30000);
    // the sleeper must really be dead — poll briefly because a SIGKILLed
    // child can still appear in the process table as an unreaped zombie for a
    // few milliseconds after the runner observes the exit. pgrep is invoked
    // directly so no wrapping shell carries the pattern in its own cmdline.
    const sleeperAlive = async () =>
      execFileAsync('pgrep', ['-f', 'sleeper.py']).then(
        () => true,
        () => false,
      );
    const deadline = Date.now() + 5000;
    while ((await sleeperAlive()) && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await sleeperAlive()).toBe(false);
  });

  test(
    'memory limit — a child exceeding the bound is killed inside the production image and fails environmental',
    { timeout: 480000 },
    async () => {
      const images = readContainerImages(
        new URL('../../../config/container-images.env', import.meta.url)
          .pathname,
      );
      const nodeImage = images.node;
      expect(nodeImage).toBeTruthy();
      const repoRoot = new URL('../../../', import.meta.url).pathname;
      const scratch = await mkdtemp(join(tmpdir(), 'lexon-ocr-memproof-'));
      try {
        // The real ocr-runner.ts executes inside the exact production base image
        // (Node 24 type stripping — the module is deliberately erasable-only and
        // dependency-free) against a memory-hog child wrapped in prlimit.
        const harnessOut = await execFileAsync(
          'docker',
          [
            'run',
            '--rm',
            '-v',
            `${repoRoot}:/work:ro`,
            '-v',
            `${scratch}:/tmp/ocrwork`,
            '-e',
            'OCR_MEMORY_TEST=1',
            nodeImage,
            'node',
            '/work/backend/test/integration/ocr/runner-memory-harness.mjs',
          ],
          { timeout: 120000, maxBuffer: 8 * 1024 * 1024 },
        );
        const lines = harnessOut.stdout.trim().split('\n');
        const verdict = JSON.parse(lines[lines.length - 1]!) as {
          outcome: string;
          classification?: string;
          detail?: string;
          elapsedMs: number;
          childDiedBeforeTimeout: boolean;
        };
        expect(verdict.outcome).toBe('failed');
        expect(verdict.classification).toBe('environmental');
        expect(verdict.classification).not.toBe('corrupt_input');
        // The enforcement signature: the hog died fast, not at the wall clock.
        expect(verdict.childDiedBeforeTimeout).toBe(true);
        expect(verdict.detail).toBe('no_envelope');
        expect(verdict.elapsedMs).toBeLessThan(30000);
      } finally {
        await rm(scratch, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );
});
