#!/usr/bin/env node
// Static build-definition verification for the F7.1 OCR toolchain.
//
// This script intentionally does not run `docker build`: backend/Dockerfile is
// the full multi-stage workspace image, so a vitest/Testcontainers build would
// compile the entire backend before reaching the small toolchain layer and
// would make the tooling gate slow and flaky. The runtime container proof is
// the task-8 OCR driver integration test. What this gate can prove cheaply in
// every CI run is that the committed Dockerfile, lockfile, tessdata manifest,
// and plugin keep the exact supply-chain and fail-closed contracts required by
// the F7.1 plan.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const errors = [];

function check(condition, message) {
  if (!condition) errors.push(message);
}

function read(relativePath) {
  const path = join(root, relativePath);
  if (!existsSync(path)) {
    errors.push(`${relativePath} is missing`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function requirementBlocks(requirements) {
  const lines = requirements.split('\n');
  const starts = [];
  for (const [index, line] of lines.entries())
    if (/^[a-z0-9][a-z0-9._-]*==/iu.test(line)) starts.push(index);
  return starts.map((start, position) => {
    const end =
      position + 1 === starts.length ? lines.length : starts[position + 1];
    return lines.slice(start, end).join('\n');
  });
}

function verifyRequirements() {
  const requirements = read('backend/ocr-driver/requirements.txt');
  if (!requirements) return;
  check(
    requirements.includes(
      'uv pip compile requirements.in --python-version 3.11',
    ),
    'requirements.txt header must document Python 3.11 uv generation',
  );
  check(
    requirements.includes('--generate-hashes'),
    'requirements.txt header must document hash generation',
  );
  const blocks = requirementBlocks(requirements);
  check(
    blocks.length === 30,
    `requirements.txt should contain exactly 30 pinned packages, found ${blocks.length}`,
  );
  for (const block of blocks) {
    const [firstLine] = block.split('\n');
    const name = firstLine.split('==')[0];
    check(
      /^[a-z0-9][a-z0-9._-]*==[^\s\\]+/iu.test(firstLine),
      `${name}: requirement is not exactly pinned`,
    );
    check(
      block.includes('--hash=sha256:'),
      `${name}: requirement has no sha256 hash`,
    );
  }
  for (const [name, version] of [
    ['ocrmypdf', '17.14.2'],
    ['img2pdf', '0.6.3'],
    ['cryptography', '50.0.2'],
    ['lxml', '6.2.0'],
    ['pikepdf', '10.18.3'],
    ['fpdf2', '2.9.0'],
    ['pypdfium2', '5.15.2'],
    ['uharfbuzz', '0.57.0'],
  ]) {
    check(
      blocks.some((block) => block.startsWith(`${name}==${version}`)),
      `requirements.txt must pin ${name}==${version}`,
    );
  }
}

const EXPECTED_TESSDATA = {
  fast: {
    repository: 'tessdata_fast',
    commit: '87416418657359cb625c412a48b6e1d6d41c29bd',
    eng: [
      '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
      4113088,
    ],
    ind: [
      '69786901da87ab8766c1ea7fbb10b28f2110c14da3f6c8f2735df131fba95d88',
      1122661,
    ],
  },
  best: {
    repository: 'tessdata_best',
    commit: 'e12c65a915945e4c28e237a9b52bc4a8f39a0cec',
    eng: [
      '8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba',
      15400601,
    ],
    ind: [
      '1f6596041ffb4cd5094e5f98764db43cfde04edb8f02b988f90ebc1353ac73b8',
      8253606,
    ],
  },
};

function verifyTessdataManifest() {
  const raw = read('backend/ocr-driver/tessdata-pins.json');
  if (!raw) return;
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    errors.push(`tessdata-pins.json is not valid JSON: ${error.message}`);
    return;
  }
  check(manifest.defaultTier === 'fast', 'tessdata defaultTier must be fast');
  check(
    manifest.tessconfigs?.commit === '3decf1c8252ba6dbeef0bf908f4b0aab7f18d113',
    'tessconfigs submodule commit pin changed',
  );
  assertConfigPin(manifest, 'configs/hocr', {
    sha256: 'd6a7ec7c5143317a59fce2393054f6b7a8261824b934e7426fdd24febc929ad6',
    bytes: 40,
  });
  assertConfigPin(manifest, 'configs/txt', {
    sha256: '7489fb4951fd181914271408577809f8747445adb9d498332b96928afd72a650',
    bytes: 166,
  });
  for (const [tier, expected] of Object.entries(EXPECTED_TESSDATA)) {
    const actual = manifest.tiers?.[tier];
    check(actual !== undefined, `tessdata tier ${tier} is missing`);
    if (!actual) continue;
    check(
      actual.repository === expected.repository,
      `${tier}: repository must be ${expected.repository}`,
    );
    check(
      actual.commit === expected.commit,
      `${tier}: commit must remain ${expected.commit}`,
    );
    for (const language of ['eng', 'ind']) {
      const [sha256, bytes] = expected[language];
      check(
        actual.files?.[language]?.sha256 === sha256,
        `${tier}/${language}: sha256 pin mismatch`,
      );
      check(
        actual.files?.[language]?.bytes === bytes,
        `${tier}/${language}: byte-size pin mismatch`,
      );
    }
  }
}

function assertConfigPin(manifest, path, expected) {
  check(
    manifest.tessconfigs?.files?.[path]?.sha256 === expected.sha256,
    `${path}: sha256 pin mismatch`,
  );
  check(
    manifest.tessconfigs?.files?.[path]?.bytes === expected.bytes,
    `${path}: byte-size pin mismatch`,
  );
}

function documentWorkerStage(dockerfile) {
  const match =
    /\nFROM runtime AS document-worker\n(?<stage>[\s\S]*?)(?=\nFROM |\n?$)/u.exec(
      `\n${dockerfile}`,
    );
  return match?.groups?.stage ?? '';
}

function verifyDockerfile() {
  const dockerfile = read('backend/Dockerfile');
  if (!dockerfile) return;
  const stage = documentWorkerStage(dockerfile);
  check(stage !== '', 'backend/Dockerfile has no document-worker stage');
  if (!stage) return;
  for (const pin of [
    "'ca-certificates=20250419~deb12u2'",
    "'python3=3.11.2-1+b1'",
    "'python3-venv=3.11.2-1+b1'",
    "'tesseract-ocr=5.3.0-2'",
  ])
    check(stage.includes(pin), `document-worker apt pin missing: ${pin}`);
  for (const required of [
    '--mount=type=cache,target=/var/cache/apt,sharing=locked',
    '--mount=type=bind,source=backend/ocr-driver/requirements.txt',
    'python3 -m venv /opt/lexon/ocr-venv',
    '/opt/lexon/ocr-venv/bin/pip install --require-hashes --no-deps',
    'ARG TESSDATA_TIER=fast',
    '--mount=type=bind,source=backend/ocr-driver/tessdata-pins.json',
    '--tier "${TESSDATA_TIER}"',
    '--output /opt/lexon/tessdata',
    'COPY backend/ocr-driver/ocrmypdf_lexon.py /opt/lexon/ocr-driver/ocrmypdf_lexon.py',
    'PATH=/opt/lexon/ocr-venv/bin:$PATH',
    'PYTHONPATH=/opt/lexon/ocr-driver',
    'TESSDATA_PREFIX=/opt/lexon/tessdata',
  ])
    check(
      stage.includes(required),
      `document-worker layer missing: ${required}`,
    );
  check(
    !/ghostscript|unpaper|pngquant|jbig2/iu.test(stage),
    'document-worker must not install optional Ghostscript/preprocessing tools',
  );
  check(
    stage.indexOf('USER root') < stage.indexOf('apt-get update'),
    'document-worker must become root before apt installation',
  );
  check(
    stage.lastIndexOf('USER node') >
      stage.indexOf('COPY backend/ocr-driver/ocrmypdf_lexon.py'),
    'document-worker must return to USER node after toolchain installation',
  );
}

function verifyPlugin() {
  const plugin = read('backend/ocr-driver/ocrmypdf_lexon.py');
  if (!plugin) return;
  for (const required of [
    'from ocrmypdf.builtin_plugins.tesseract_ocr import TesseractOcrEngine',
    'class LexonTesseractOcrEngine(TesseractOcrEngine):',
    'TesseractOcrEngine.generate_hocr(',
    'LEXON_HOCR_SHADOW_DIR',
    'hashlib.sha256',
    'raise HocrShadowError',
    '@hookimpl',
    'def get_ocr_engine(options):',
  ])
    check(plugin.includes(required), `ocrmypdf_lexon.py missing: ${required}`);
}

function verifyInstaller() {
  const installer = read('backend/ocr-driver/install_tessdata.py');
  if (!installer) return;
  for (const required of [
    'DEFAULT_BASE_URL =',
    'sha256 mismatch',
    'size mismatch',
    'os.replace',
    "['eng', 'ind']",
    'configs/hocr',
    'configs/txt',
  ])
    check(
      installer.includes(required),
      `install_tessdata.py missing: ${required}`,
    );
}

verifyRequirements();
verifyTessdataManifest();
verifyDockerfile();
verifyPlugin();
verifyInstaller();

if (errors.length > 0) {
  console.error('OCR toolchain verification failed:');
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

assert.equal(errors.length, 0);
console.log(
  'OCR toolchain definition verified: exact Python package hashes, tessdata pins, document-worker Dockerfile layer, and fail-closed plugin contract.',
);
