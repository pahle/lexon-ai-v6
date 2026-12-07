// F7.1 plan task 9 steps 1-2 — outcome classification proofs (must-fix M2).
// Real OCRmyPDF 17.14.2 + real Tesseract on the exact hash-pinned closure;
// fixtures built at execution time. The exact boundary: a blank scan ends
// 'blank' with NO confidence and is never low-confidence; malformed hOCR on
// one page downgrades only that page to 'unavailable' while the job succeeds;
// a missing shadow stays a job failure (M3, proven in ocr-driver.spec.ts);
// a clear scan ends 'text'; a noisy low-quality scan ends 'low_confidence'
// with exactly the length-weighted mean of word confidences.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { OcrRunner } from '../../src/modules/documents/pipeline/ocr-runner.js';

const execFileAsync = promisify(execFile);
const OCR_DIR = new URL('./ocr/', import.meta.url).pathname;
const DRIVER = new URL('../../ocr-driver/ocr_driver.py', import.meta.url)
  .pathname;
const PLUGIN_DIR = new URL('../../ocr-driver/', import.meta.url).pathname;
const SHIM_DIR = new URL('./ocr/corrupt-shim/', import.meta.url).pathname;
const REQUIREMENTS = new URL(
  '../../ocr-driver/requirements.txt',
  import.meta.url,
).pathname;
const INSTALL_TESSDATA = new URL(
  '../../ocr-driver/install_tessdata.py',
  import.meta.url,
).pathname;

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

async function ensureTessdata(python: string): Promise<string> {
  const directory = '/tmp/lexon-tessdata';
  if (existsSync(join(directory, 'eng.traineddata'))) return directory;
  await execFileAsync(python, [
    INSTALL_TESSDATA,
    '--manifest',
    new URL('../../ocr-driver/tessdata-pins.json', import.meta.url).pathname,
    '--tier',
    'fast',
    '--output',
    directory,
  ]);
  return directory;
}

interface FixtureBundle {
  directory: string;
  confidencePdf: string;
  signedRegisteredPdf: string;
  facts: {
    confidencePages: { blank: number; clear: number; noisy: number };
    scanLines: Record<string, string[]>;
  };
}

async function buildFixtures(python: string): Promise<FixtureBundle> {
  const directory = await mkdtemp(join(tmpdir(), 'lexon-ocr-t9-'));
  await execFileAsync(
    python,
    [join(OCR_DIR, 'fixture_factory.py'), directory],
    { timeout: 120000 },
  );
  const facts = JSON.parse(
    await readFile(join(directory, 'fixture-facts.json'), 'utf8'),
  ) as FixtureBundle['facts'];
  return {
    directory,
    confidencePdf: join(directory, 'confidence.pdf'),
    signedRegisteredPdf: join(directory, 'signed-registered.pdf'),
    facts,
  };
}

test.describe('F7.1 task 9 — OCR outcome classification (M2)', () => {
  async function toolchain() {
    const python = await ensureExactOcrPython();
    const tessdata = await ensureTessdata(python);
    return { python, tessdata };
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

  async function runWithArtifact(
    runner: OcrRunner,
    plaintext: Uint8Array,
    pages: number[],
  ) {
    let artifact: Uint8Array | null = null;
    const result = await runner.run({
      plaintext,
      pages,
      sink: {
        storeArtifact: (bytes) => {
          artifact = bytes;
          return Promise.resolve();
        },
      },
    });
    return { result, artifact };
  }

  test(
    'blank/clear/noisy pages classify exactly: blank without confidence, text, low_confidence with the length-weighted value',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const plaintext = new Uint8Array(
          await readFile(fixtures.confidencePdf),
        );
        const selected = [
          fixtures.facts.confidencePages.blank,
          fixtures.facts.confidencePages.clear,
          fixtures.facts.confidencePages.noisy,
        ];
        const { result } = await runWithArtifact(runner, plaintext, selected);
        expect(result.outcome).toBe('success');
        if (result.outcome !== 'success') throw new Error('unreachable');
        expect(result.pages.map((page) => page.page)).toEqual(selected);

        const byPage = new Map(result.pages.map((page) => [page.page, page]));
        const blank = byPage.get(fixtures.facts.confidencePages.blank)!;
        const clear = byPage.get(fixtures.facts.confidencePages.clear)!;
        const noisy = byPage.get(fixtures.facts.confidencePages.noisy)!;

        // M2: blank — OCR ran, zero words recognized — carries NO confidence
        // and is not low confidence.
        expect(blank.outcome).toBe('blank');
        expect(blank.confidence).toBeNull();
        expect(blank.outcome).not.toBe('low_confidence');

        // Clear scan: confidence at or above the default threshold (60).
        expect(clear.outcome).toBe('text');
        expect(typeof clear.confidence).toBe('number');
        expect(clear.confidence!).toBeGreaterThanOrEqual(60);

        // Noisy scan: low confidence carrying exactly the length-weighted
        // mean of the per-word confidences (the envelope raw material).
        expect(noisy.outcome).toBe('low_confidence');
        expect(typeof noisy.confidence).toBe('number');
        expect(noisy.confidence!).toBeLessThan(60);
        const expected = Math.round(
          noisy.weightedConfidenceSum / noisy.weightedLengthSum,
        );
        expect(noisy.confidence).toBe(expected);
        // Every confidence value carries the formula arithmetic exactly.
        for (const page of [clear, noisy]) {
          expect(page.weightedLengthSum).toBeGreaterThan(0);
          expect(page.confidence).toBe(
            Math.round(page.weightedConfidenceSum / page.weightedLengthSum),
          );
        }
        // Zero content in the result material.
        expect(JSON.stringify(result)).not.toContain('REPUBLIK');
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test(
    'the configured threshold classifies — a clear scan below a high configured threshold ends low_confidence',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        // The clear scan measures ~95 weighted: default-60 'text', but a
        // configured threshold of 99 must flip the same arithmetic to
        // 'low_confidence' — the end-to-end proof that the threshold is
        // configuration, not a hardcoded constant.
        const runner = makeRunner(tools, workdirRoot, {
          confidenceThreshold: 99,
        });
        const plaintext = new Uint8Array(
          await readFile(fixtures.confidencePdf),
        );
        const { result } = await runWithArtifact(runner, plaintext, [
          fixtures.facts.confidencePages.clear,
        ]);
        expect(result.outcome).toBe('success');
        if (result.outcome !== 'success') throw new Error('unreachable');
        const clear = result.pages[0]!;
        expect(clear.outcome).toBe('low_confidence');
        expect(clear.confidence!).toBeLessThan(99);
        expect(clear.confidence!).toBeGreaterThanOrEqual(60);
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test(
    'malformed hOCR on one page ends that page unavailable and the job continues — missing shadow stays a job failure',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        // The corrupting shim prepends PYTHONPATH: after the verified shadow
        // copy it rewrites the noisy page's hOCR as truncated garbage — the
        // malformed-content case. The job must SUCCEED with that single page
        // 'unavailable' and the others classified normally (spec §3.2).
        const runner = makeRunner(tools, workdirRoot, {
          env: {
            TESSDATA_PREFIX: tools.tessdata,
            PYTHONPATH: `${SHIM_DIR}:${PLUGIN_DIR}`,
            PATH: process.env.PATH ?? '',
            LEXON_REAL_PLUGIN_PATH: join(PLUGIN_DIR, 'ocrmypdf_lexon.py'),
            LEXON_TEST_CORRUPT_HOCR_PAGE: '3',
          },
        });
        const plaintext = new Uint8Array(
          await readFile(fixtures.confidencePdf),
        );
        const { result } = await runWithArtifact(runner, plaintext, [1, 2, 3]);
        expect(result.outcome).toBe('success');
        if (result.outcome !== 'success') throw new Error('unreachable');
        const byPage = new Map(result.pages.map((page) => [page.page, page]));
        expect(byPage.get(1)!.outcome).toBe('blank');
        expect(byPage.get(2)!.outcome).toBe('text');
        expect(byPage.get(3)!.outcome).toBe('unavailable');
        expect(byPage.get(3)!.confidence).toBeNull();

        // The contrast boundary (M3): when the shim removes the shadow file
        // entirely the job must FAIL — never a silent outcome-less page.
        const missingRunner = makeRunner(tools, workdirRoot, {
          skipBigMp: 1,
        });
        const missing = await runWithArtifact(missingRunner, plaintext, [2]);
        expect(missing.result.outcome).toBe('failed');
        if (missing.result.outcome !== 'failed') throw new Error('unreachable');
        expect(missing.result.classification).toBe('environmental');
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );

  test('crafted hOCR — exact classification arithmetic and boundaries', async () => {
    const tools = await toolchain();
    const word = (text: string, conf: number) =>
      `<span class='ocrx_word' title='bbox 0 0 1 1; x_wconf ${conf}'>${text}</span>`;
    const doc = (body: string) =>
      `<?xml version="1.0" encoding="UTF-8"?>\n<html><body><div class='ocr_page'>${body}</div></body></html>`;
    const cases = [
      {
        name: 'single word exact mean',
        hocr: doc(word('REPUBLIK', 92)),
        threshold: 60,
        expect: { outcome: 'text', confidence: 92 },
      },
      {
        name: 'length weighting — long low word dominates short high word',
        hocr: doc(word('aaaaaaaaaa', 20) + word('be', 100)),
        threshold: 60,
        // (20*10 + 100*2) / 12 = 400/12 = 33.33 -> 33
        expect: { outcome: 'low_confidence', confidence: 33 },
      },
      {
        name: 'threshold boundary — exactly at the threshold is text',
        hocr: doc(word('aaaa', 60)),
        threshold: 60,
        expect: { outcome: 'text', confidence: 60 },
      },
      {
        name: 'threshold boundary — one below the threshold is low_confidence',
        hocr: doc(word('aaaa', 59)),
        threshold: 60,
        expect: { outcome: 'low_confidence', confidence: 59 },
      },
      {
        name: 'zero words is blank without confidence',
        hocr: doc(''),
        threshold: 60,
        expect: { outcome: 'blank', confidence: null },
      },
      {
        name: 'whitespace-only words are blank',
        hocr: doc(
          `<span class='ocrx_word' title='bbox 0 0 1 1; x_wconf 90'>  </span>`,
        ),
        threshold: 60,
        expect: { outcome: 'blank', confidence: null },
      },
      {
        name: 'malformed xml is unavailable without confidence',
        hocr: `<html><body><span class='ocrx_word' title='x_wconf 90'>never closed`,
        threshold: 60,
        expect: { outcome: 'unavailable', confidence: null },
      },
      {
        name: 'binary garbage is unavailable without confidence',
        hocr: ' binary',
        threshold: 60,
        expect: { outcome: 'unavailable', confidence: null },
      },
      {
        name: 'configured threshold 40 reclassifies 50 as text',
        hocr: doc(word('aaaa', 50)),
        threshold: 40,
        expect: { outcome: 'text', confidence: 50 },
      },
      {
        name: 'rounding halves up — the documented arithmetic',
        hocr: doc(word('aaa', 95) + word('b', 96)),
        threshold: 60,
        // (95*3 + 96*1) / 4 = 381/4 = 95.25 -> 95
        expect: { outcome: 'text', confidence: 95 },
      },
    ];
    const input = cases.map((testCase) => ({
      hocrB64: Buffer.from(testCase.hocr, 'utf8').toString('base64'),
      threshold: testCase.threshold,
    }));
    const harnessInput = join(
      await mkdtemp(join(tmpdir(), 'lexon-hocr-cases-')),
      'cases.json',
    );
    await writeFile(harnessInput, JSON.stringify(input), 'utf8');
    const ran = await execFileAsync(tools.python, [
      join(OCR_DIR, 'hocr_classify_harness.py'),
      PLUGIN_DIR,
      harnessInput,
    ]);
    const results = JSON.parse(ran.stdout.trim()) as {
      outcome: string;
      confidence: number | null;
    }[];
    expect(results.length).toBe(cases.length);
    for (const [index, testCase] of cases.entries()) {
      expect(results[index]!.outcome, `${testCase.name} outcome`).toBe(
        testCase.expect.outcome,
      );
      expect(results[index]!.confidence, `${testCase.name} confidence`).toBe(
        testCase.expect.confidence,
      );
    }
  });

  test(
    'AcroForm-registered signed input fails as corrupt_input/fillable_form — never retried as environmental',
    { timeout: 480000 },
    async () => {
      const tools = await toolchain();
      const fixtures = await buildFixtures(tools.python);
      try {
        const workdirRoot = await mkdtemp(join(tmpdir(), 'lexon-ocr-work-'));
        const runner = makeRunner(tools, workdirRoot);
        const plaintext = new Uint8Array(
          await readFile(fixtures.signedRegisteredPdf),
        );
        // Task-9 mapping decision: a PDF whose signature field is registered
        // in /AcroForm /Fields is a fillable form, which redo mode can never
        // process at the pinned OCRmyPDF version — a permanent input property,
        // so the failure is non-retryable corrupt input with the precise
        // detail, never an environmental retry storm.
        const { result, artifact } = await runWithArtifact(
          runner,
          plaintext,
          [1],
        );
        expect(result.outcome).toBe('failed');
        if (result.outcome !== 'failed') throw new Error('unreachable');
        expect(result.classification).toBe('corrupt_input');
        expect(result.detail).toBe('fillable_form');
        expect(artifact).toBeNull();
      } finally {
        await rm(fixtures.directory, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
    },
  );
});
