import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const root = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const skipDirectories = new Set([
  '.git',
  'node_modules',
  'dist',
  '.next',
  '.turbo',
  '.superpowers',
  'coverage',
]);
const allowed = [
  /^backend\/src\/modules\/editor\//u,
  /^frontend\/src\/modules\/docx-editor\//u,
  /^backend\/test\/spikes\/f14-s1\//u,
  /^frontend\/test\/spikes\/f14-s1-browser\//u,
  /^frontend\/test\/docx-editor-[^/]+\.spec\.tsx$/u,
  /^scripts\/f14-s1-spike\//u,
  /^scripts\/test\/f14-s1-spike\.spec\.mjs$/u,
  /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/u,
];

function* walk(directory) {
  for (const entry of readdirSync(directory)) {
    if (skipDirectories.has(entry)) continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

test('EigenPal package imports are confined to approved adapters and spike evidence', () => {
  const offenders = [];
  for (const path of walk(root)) {
    const rel = relative(root, path).replaceAll('\\', '/');
    const isManifest =
      /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/u.test(
        rel,
      );
    if (!/\.(?:ts|tsx|js|mjs|cjs)$/u.test(rel) && !isManifest) continue;
    const vendorNeedle = '@docx-editor' + '.dev';
    if (!readFileSync(path, 'utf8').includes(vendorNeedle)) continue;
    if (!allowed.some((pattern) => pattern.test(rel))) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('the browser adapter owns the EigenPal editor stylesheet', () => {
  const shell = readFileSync(
    join(root, 'frontend/src/modules/docx-editor/editor-shell.tsx'),
    'utf8',
  );
  assert.ok(
    shell.includes("import '@docx-editor" + ".dev/react/styles.css';"),
    'editor-shell.tsx must import the React adapter stylesheet; without it EigenPal renders unstyled chrome and native file inputs',
  );
});
