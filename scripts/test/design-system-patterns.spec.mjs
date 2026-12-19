import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const designSystem = readFileSync(
  resolve(root, 'docs/specs/LEXON-03-DESIGN-SYSTEM.md'),
  'utf8',
);

test('LEX-DS-001 documents the F13 tabular review matrix pattern', () => {
  const frontmatterVersion = /^version: "([^"]+)"/m.exec(designSystem)?.[1];
  const tableVersion = /\| \*\*Version\*\* \| ([^|]+) \|/.exec(
    designSystem,
  )?.[1];
  assert.equal(frontmatterVersion, tableVersion);
  assert.equal(tableVersion, '3.8');

  const section =
    /^### 5\.9 Tabular review matrix \(F13\)\n([\s\S]*?)^## 6\./m.exec(
      designSystem,
    );
  assert.ok(section, 'missing §5.9 Tabular review matrix (F13)');
  const body = section[1];
  const normalizedBody = body.replace(/\s+/g, ' ').toLowerCase();
  for (const required of [
    'prototype revision 31',
    'approved by the product owner',
    'sticky document column',
    'Re-run needed',
    'keyboard',
    'not by color alone',
    'pending',
    'running',
    'done',
    'error',
    'stale',
    'manually edited',
    'fills the matrix viewport',
    'within-organization sharing',
    'XLSX export',
  ])
    assert.ok(
      normalizedBody.includes(required.toLowerCase()),
      `missing ${required}`,
    );

  for (const state of [
    'tabular-reviews-list',
    'tabular-review-cost-estimate',
    'tabular-review-grid-running',
    'tabular-review-cell-drawer',
    'tabular-review-manual-edit-confirm',
    'tabular-review-chat-panel',
    'tabular-review-share-dialog',
    'tabular-review-export-ready',
  ])
    assert.ok(body.includes(`\`${state}\``), `missing visual state ${state}`);

  assert.match(
    designSystem,
    /\| 3\.7 \|[^\n]*F13[^\n]*tabular review matrix/i,
    'change history records the F13 matrix pattern proposal',
  );
});

test('LEX-DS-001 3.8 documents the F foundation primitives', () => {
  const text = designSystem.replace(/\s+/g, ' ');
  for (const required of [
    'Canonical share dialog (shared primitive, every shareable resource)',
    'Scope badge (shared primitive)',
    'States kit (one implementation, `@/components/states`)',
    'Status presentation map',
    'strictly below 768px',
    'Record title',
  ])
    assert.ok(text.includes(required), `missing: ${required}`);
  assert.match(designSystem, /^\| 3\.8 \| /m);
});
