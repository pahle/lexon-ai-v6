#!/usr/bin/env node
// Product-capture comparison for the standalone approved F14 prototype.
// This intentionally does not use the central F4.1 prototype: the owner-approved
// F14 visual target is docs/design/f14-prototype revision 30.
import { resolve } from 'node:path';
import { runCompare } from './visual-compare-prototype.mjs';

const root = resolve(import.meta.dirname, '..');
const ids = [
  'document-docx-editor-readonly',
  'document-docx-editor-editing',
  'document-docx-editor-suggesting',
  'document-docx-editor-locked-by-other',
  'document-docx-editor-conflict',
  'document-docx-editor-comments',
  'document-docx-editor-ai-edits',
  'document-versions-manage',
  'chat-document-edit-approval',
  'chat-document-edit-card',
];

function option(name) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

const captureDir = resolve(
  option('--capture-dir') ?? resolve(root, '.cache/f14-visual/review'),
);
const outDir = resolve(
  option('--out-dir') ?? resolve(root, '.cache/f14-visual/compare/r30'),
);
const prototype = resolve(
  option('--prototype') ??
    resolve(root, 'docs/design/f14-prototype/source/prototype.html'),
);

const results = await runCompare({
  captureDir,
  outDir,
  ids: option('--ids')?.split(',').filter(Boolean) ?? ids,
  prototype,
  revision: 30,
});
const over = results.filter((result) => result.status === 'FAIL').length;
const missing = results.filter((result) => result.status === 'MISSING').length;
console.log(
  `${over} of ${results.length} F14 variants over 1.5% (${missing} missing). Sheets in ${outDir}`,
);
