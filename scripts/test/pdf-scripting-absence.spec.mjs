// F7 task 12 — security invariant: pdf.js executes PDF JavaScript only
// when a PDFScriptingManager is explicitly constructed. The document
// viewer renders canvas-only, so the symbol must never appear in shipped
// frontend product code. This lint-grade grep runs in CI via
// `node --test scripts/test/*.spec.mjs`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = new URL('../..', import.meta.url).pathname;

test('PDFScriptingManager never appears in product code', () => {
  const roots = [
    join(root, 'frontend', 'src', 'components'),
    join(root, 'frontend', 'src', 'app'),
    join(root, 'frontend', 'src', 'lib'),
  ];
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs)$/.test(entry)) {
        if (readFileSync(path, 'utf8').includes('PDFScriptingManager'))
          offenders.push(path);
      }
    }
  };
  for (const dir of roots) walk(dir);
  assert.deepEqual(offenders, []);
});
