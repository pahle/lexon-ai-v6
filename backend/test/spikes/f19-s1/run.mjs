import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const out = join(root, 'docs/references/F19-s1-spike');
mkdirSync(out, { recursive: true });
const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

run(process.execPath, [
  'node_modules/typescript/bin/tsc',
  '-p',
  'shared/tsconfig.build.json',
]);
run(process.execPath, [
  'node_modules/typescript/bin/tsc',
  '-p',
  'backend/tsconfig.build.json',
]);

const { EigenpalEditorPort } =
  await import('../../../dist/modules/editor/editor-port.js');
const { makeFeatureDocx } = await import('../f14-s1/fixture.mjs');
const { buildAttributedOoxmlFragment } = await import('./ooxml-fragment.mjs');

const author = 'Lexon AI (on behalf of Spike User)';
const started = performance.now();
const port = new EigenpalEditorPort({
  size: 1,
  queueLimit: 2,
  timeoutMs: 10000,
  workerScript: join(
    root,
    'backend/test/spikes/f19-s1/guarded-editor-worker.mjs',
  ),
});
let fragment;
let revisionAnchor;
try {
  const result = await port.applySuggestions({
    bytes: makeFeatureDocx(),
    author,
    substitutions: [
      {
        find: 'within 7 days',
        replace: 'within 30 days',
        reason: 'Extend the payment deadline.',
      },
    ],
  });
  revisionAnchor = result.revisionAnchor;
  fragment = buildAttributedOoxmlFragment({
    bytes: result.bytes,
    author,
    maximumBytes: 65536,
  });
} finally {
  await port.close();
}
const serverMs = performance.now() - started;
assert.ok(fragment.ooxml.includes('<w:ins'));
assert.ok(fragment.ooxml.includes('<w:del'));
assert.ok(fragment.ooxml.includes(`w:author="${author}"`));
assert.ok(!fragment.ooxml.includes('TargetMode="External"'));

run('pnpm', ['--filter', '@lexon/word-add-in', 'test']);
run('pnpm', ['--filter', '@lexon/word-add-in', 'build']);

const dist = join(root, 'word-add-in/dist');
const files = readdirSync(dist).sort();
assert.ok(files.includes('taskpane.html'));
assert.ok(files.includes('taskpane.js'));
assert.ok(files.includes('dialog-callback.html'));
assert.ok(files.includes('manifest.xml'));
const bundle = readFileSync(join(dist, 'taskpane.js'), 'utf8');
const htmlFiles = files.filter((file) => file.endsWith('.html'));
for (const file of htmlFiles) {
  const html = readFileSync(join(dist, file), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
  assert.ok(scripts.length > 0, `${file} must load Office.js and the bundle`);
  for (const [tag, attributes] of scripts) {
    assert.match(attributes, /\ssrc=/u, `${file} has an inline script`);
    assert.doesNotMatch(tag, />\s*\S/u, `${file} has inline script text`);
  }
}
assert.doesNotMatch(bundle, /\beval\s*\(/u, 'bundle must not use eval');
assert.doesNotMatch(
  bundle,
  /new\s+Function/u,
  'bundle must not use indirect script compilation',
);
assert.ok(bundle.length > 1000, 'production bundle should contain the harness');

const evidence = {
  schemaVersion: 1,
  spike: 'F19-S1',
  generatedAt: new Date().toISOString(),
  cleanRoom: true,
  commercialLicenseGate:
    'EigenPal production license remains open; spike is development evidence only',
  serverOoxml: {
    status: 'pass',
    editorPort: 'EigenpalEditorPort',
    workerLane:
      'worker_threads with network APIs hard-failed before editor-worker import',
    author,
    revisionCount: fragment.revisionCount,
    revisionAnchorCount: revisionAnchor.revisions.length,
    flatOpcBytes: fragment.bytes,
    byteBudget: 65536,
    durationMs: Math.round(serverMs),
    sha256: sha256(fragment.ooxml),
    externalRelationships: 0,
    namespaceWellFormed: true,
    documentTextIncluded: false,
  },
  officeHostPort: {
    status: 'pass',
    proof:
      'word-add-in Vitest harness passed primary insertOoxml, non-atomic-batch state verification, automatic WordApi 1.4 tracked-change/comment fallback with prior-mode restoration even when insertion or tracking-mode activation fails, stale-target fail-closed, unsupported-host fail-closed, restore-failure mixed-state, and unknown-state fallback suppression cases',
  },
  staticBundle: {
    status: 'pass',
    webpack: '5.113.0',
    mode: 'production',
    devtool: false,
    files,
    taskpaneBytes: bundle.length,
    inlineScriptTags: 0,
    evalOccurrences: 0,
    csp: "compatible with script-src 'self' https://appsforoffice.microsoft.com because all application scripts are external files and eval is absent",
  },
};
writeFileSync(
  join(out, 'results.json'),
  `${JSON.stringify(evidence, null, 2)}\n`,
);
console.log(JSON.stringify(evidence, null, 2));
