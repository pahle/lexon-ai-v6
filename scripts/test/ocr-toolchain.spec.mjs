import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const driverDir = join(root, 'backend', 'ocr-driver');
const installScript = join(driverDir, 'install_tessdata.py');
const pluginPath = join(driverDir, 'ocrmypdf_lexon.py');

function sha256(body) {
  return createHash('sha256').update(body).digest('hex');
}

async function withStaticServer(routes, run) {
  const server = createServer((request, response) => {
    const body = routes[request.url];
    if (body === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, {
      'content-length': Buffer.byteLength(body),
      'content-type': 'application/octet-stream',
    });
    response.end(body);
  });
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  try {
    return await run(server.address().port);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

function runPython(args, options = {}) {
  return spawnSync('python3', args, {
    encoding: 'utf8',
    ...options,
  });
}

function runPythonAsync(args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn('python3', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.once('error', rejectRun);
    child.once('close', (status) => resolveRun({ status, stdout, stderr }));
  });
}

test('verify-ocr-toolchain accepts the committed image toolchain definition', () => {
  const verifier = join(root, 'scripts', 'verify-ocr-toolchain.mjs');
  const result = spawnSync(process.execPath, [verifier], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(
    result.status,
    0,
    `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
});

test('install_tessdata verifies hash-locked downloads before installing them', async () => {
  assert.ok(
    existsSync(installScript),
    'backend/ocr-driver/install_tessdata.py exists',
  );
  const directory = mkdtempSync(join(tmpdir(), 'lexon-tessdata-install-'));
  try {
    const bodies = {
      eng: Buffer.from('fixture english traineddata'),
      ind: Buffer.from('fixture indonesian traineddata'),
      hocr: Buffer.from('tessedit_create_hocr 1\n'),
      txt: Buffer.from('tessedit_create_txt 1\n'),
    };
    const filePin = (body) => ({
      sha256: sha256(body),
      bytes: Buffer.byteLength(body),
    });
    const manifest = {
      defaultTier: 'fast',
      tessconfigs: {
        repository: 'tessconfigs',
        commit: 'test-config-commit',
        files: {
          'configs/hocr': filePin(bodies.hocr),
          'configs/txt': filePin(bodies.txt),
        },
      },
      tiers: {
        fast: {
          repository: 'tessdata_fast',
          commit: 'test-data-commit',
          files: {
            eng: filePin(bodies.eng),
            ind: filePin(bodies.ind),
          },
        },
      },
    };
    const manifestPath = join(directory, 'pins.json');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const routes = {
      '/tessdata_fast/test-data-commit/eng.traineddata': bodies.eng,
      '/tessdata_fast/test-data-commit/ind.traineddata': bodies.ind,
      '/tessconfigs/test-config-commit/configs/hocr': bodies.hocr,
      '/tessconfigs/test-config-commit/configs/txt': bodies.txt,
    };

    await withStaticServer(routes, async (port) => {
      const output = join(directory, 'good');
      const result = await runPythonAsync([
        installScript,
        '--manifest',
        manifestPath,
        '--tier',
        'fast',
        '--output',
        output,
        '--base-url',
        `http://127.0.0.1:${port}`,
      ]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(
        readFileSync(join(output, 'eng.traineddata')),
        bodies.eng,
      );
      assert.deepEqual(
        readFileSync(join(output, 'ind.traineddata')),
        bodies.ind,
      );
      assert.deepEqual(
        readFileSync(join(output, 'configs', 'hocr')),
        bodies.hocr,
      );
      assert.deepEqual(
        readFileSync(join(output, 'configs', 'txt')),
        bodies.txt,
      );

      const corruptOutput = join(directory, 'corrupt');
      routes['/tessdata_fast/test-data-commit/ind.traineddata'] = Buffer.from(
        'x'.repeat(Buffer.byteLength(bodies.ind)),
      );
      const corruptResult = await runPythonAsync([
        installScript,
        '--manifest',
        manifestPath,
        '--tier',
        'fast',
        '--output',
        corruptOutput,
        '--base-url',
        `http://127.0.0.1:${port}`,
      ]);
      assert.notEqual(corruptResult.status, 0);
      assert.match(corruptResult.stderr, /sha256 mismatch/iu);
      assert.equal(
        existsSync(join(corruptOutput, 'ind.traineddata')),
        false,
        'a mismatched download must not be installed',
      );
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('ocrmypdf_lexon shadows hOCR byte-exactly and fails closed', () => {
  assert.ok(
    existsSync(pluginPath),
    'backend/ocr-driver/ocrmypdf_lexon.py exists',
  );
  const directory = mkdtempSync(join(tmpdir(), 'lexon-hocr-shadow-'));
  try {
    mkdirSync(join(directory, 'work'));
    mkdirSync(join(directory, 'shadow'));
    const harness = String.raw`
import hashlib
import importlib.util
import os
import sys
import types
from pathlib import Path

root = Path(sys.argv[1])
plugin_path = Path(sys.argv[2])

ocrmypdf = types.ModuleType('ocrmypdf')
ocrmypdf.hookimpl = lambda function: function
builtin_plugins = types.ModuleType('ocrmypdf.builtin_plugins')
tesseract_module = types.ModuleType('ocrmypdf.builtin_plugins.tesseract_ocr')

class TesseractOcrEngine:
    calls = 0

    @staticmethod
    def generate_hocr(input_file, output_hocr, output_text, options):
        TesseractOcrEngine.calls += 1
        Path(output_hocr).write_bytes(b'<hocr>shadow-fixture</hocr>')
        Path(output_text).write_bytes(b'shadow fixture')

tesseract_module.TesseractOcrEngine = TesseractOcrEngine
ocrmypdf.builtin_plugins = builtin_plugins
builtin_plugins.tesseract_ocr = tesseract_module
sys.modules['ocrmypdf'] = ocrmypdf
sys.modules['ocrmypdf.builtin_plugins'] = builtin_plugins
sys.modules['ocrmypdf.builtin_plugins.tesseract_ocr'] = tesseract_module

spec = importlib.util.spec_from_file_location('ocrmypdf_lexon', plugin_path)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)

work = root / 'work'
shadow = root / 'shadow'
input_file = work / 'input.png'
input_file.write_bytes(b'not a real image; the parent engine is stubbed')

def run_page(name):
    output_hocr = work / f'{name}_ocr_hocr.hocr'
    output_text = work / f'{name}_ocr_hocr.txt'
    module.LexonTesseractOcrEngine.generate_hocr(
        input_file=input_file,
        output_hocr=output_hocr,
        output_text=output_text,
        options=types.SimpleNamespace(),
    )
    return output_hocr

os.environ['LEXON_HOCR_SHADOW_DIR'] = str(shadow)
first = run_page('000001')
copied = shadow / first.name
assert copied.read_bytes() == first.read_bytes()
assert hashlib.sha256(copied.read_bytes()).hexdigest() == hashlib.sha256(first.read_bytes()).hexdigest()
assert TesseractOcrEngine.calls == 1

engine = module.get_ocr_engine(types.SimpleNamespace(ocr_engine='tesseract'))
assert isinstance(engine, module.LexonTesseractOcrEngine)
assert isinstance(module.get_ocr_engine(types.SimpleNamespace(ocr_engine='auto')), module.LexonTesseractOcrEngine)
assert module.get_ocr_engine(types.SimpleNamespace(ocr_engine='rapidocr')) is None

parent_generate_hocr = TesseractOcrEngine.generate_hocr

def missing_output(input_file, output_hocr, output_text, options):
    Path(output_text).write_bytes(b'text without hocr')

module.TesseractOcrEngine.generate_hocr = staticmethod(missing_output)
try:
    run_page('000002')
    raise AssertionError('a missing parent hOCR file was accepted')
except RuntimeError as exc:
    assert 'hOCR shadow' in str(exc), str(exc)
finally:
    module.TesseractOcrEngine.generate_hocr = staticmethod(parent_generate_hocr)

original_copyfile = module.shutil.copyfile

def corrupting_copyfile(source, destination):
    original_copyfile(source, destination)
    Path(destination).write_bytes(b'corrupted copy')

module.shutil.copyfile = corrupting_copyfile
try:
    run_page('000003')
    raise AssertionError('a corrupt hOCR shadow copy was accepted')
except RuntimeError as exc:
    assert 'hOCR shadow' in str(exc), str(exc)
finally:
    module.shutil.copyfile = original_copyfile
assert not (shadow / '000003_ocr_hocr.hocr').exists(), 'corrupt copies are not installed'

del os.environ['LEXON_HOCR_SHADOW_DIR']
try:
    run_page('000004')
    raise AssertionError('a missing shadow directory environment was accepted')
except RuntimeError as exc:
    assert 'LEXON_HOCR_SHADOW_DIR' in str(exc), str(exc)
`;
    const result = runPython(['-c', harness, directory, pluginPath]);
    assert.equal(
      result.status,
      0,
      `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
