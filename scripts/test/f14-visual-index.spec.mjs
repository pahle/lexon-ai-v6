import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { isPendingView, visualSetDirectory } from '../visual-mode.mjs';

const root = resolve(import.meta.dirname, '../..');
const states = [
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
const variants = [
  ['desktop', 'light'],
  ['desktop', 'dark'],
  ['mobile', 'light'],
  ['mobile', 'dark'],
];
const ids = states.flatMap((state) =>
  variants.map(([viewport, theme]) => `${state}-${viewport}-${theme}`),
);

test('F14 product captures use a dedicated pending visual set, not the central F4.1 index', () => {
  const central = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/index.json'),
      'utf8',
    ),
  );
  assert.deepEqual(
    ids.filter((id) => central.views[id] || central.pending?.includes(id)),
    [],
    'F14 ids must not be registered in the central F4.1 set because the central prototype does not draw them',
  );

  const directory = visualSetDirectory('F14-visual', root);
  assert.equal(directory, resolve(root, 'docs/references/F14-visual'));
  const indexPath = resolve(directory, 'index.json');
  const approvalPath = resolve(directory, 'approval.json');
  assert.ok(existsSync(indexPath), 'dedicated F14 visual index exists');
  assert.ok(existsSync(approvalPath), 'dedicated F14 approval record exists');

  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  assert.equal(index.version, 1);
  assert.deepEqual(index.viewports, {
    desktop: { width: 1440, height: 900 },
    mobile: { width: 390, height: 844 },
  });
  assert.equal(index.deviceScaleFactor, 1);
  assert.equal(index.format, 'png');
  assert.deepEqual(Object.keys(index.views).toSorted(), ids.toSorted());
  assert.equal(index.pending, undefined);
  assert.deepEqual(index.planned ?? [], []);
  for (const id of ids) {
    const view = index.views[id];
    const state = id.slice(0, id.lastIndexOf('-', id.lastIndexOf('-') - 1));
    const [viewport, theme] = id.split('-').slice(-2);
    assert.equal(view.path, `review/${id}.png`);
    assert.equal(view.viewport, viewport);
    assert.equal(view.theme, theme);
    assert.equal(view.prototypeReference, `r30/${id}.png`);
    assert.deepEqual(view.replaces, []);
    assert.equal(typeof view.state, 'string');
    assert.ok(view.state.length > 0);
    assert.equal(isPendingView(index, id), false);
  }

  const approval = JSON.parse(readFileSync(approvalPath, 'utf8'));
  assert.equal(approval.status, 'approved');
  assert.equal(approval.sourceSha, '388ab87df268fa6371d24a439aa89ef970abe96b');
  assert.equal(Object.keys(approval.images ?? {}).length, 40);
});

test('the product comparison adapter targets the standalone approved r30 pair', () => {
  const scriptPath = resolve(root, 'scripts/f14-visual-compare.mjs');
  assert.ok(existsSync(scriptPath), 'dedicated F14 comparison adapter exists');
  const source = readFileSync(scriptPath, 'utf8');
  assert.ok(
    source.includes('docs/design/f14-prototype/source/prototype.html'),
    'adapter uses the standalone F14 prototype',
  );
  assert.ok(source.includes('revision: 30'), 'adapter uses revision 30');
  assert.ok(
    source.includes('.cache/f14-visual/review'),
    'adapter reads the dedicated Linux capture cache',
  );
  assert.equal(
    source.includes('docs/design/f4.1-prototype/source/prototype.html'),
    false,
    'adapter must not use the central F4.1 prototype',
  );
});
