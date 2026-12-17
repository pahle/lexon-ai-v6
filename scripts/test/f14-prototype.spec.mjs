import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const sourcePath = 'docs/design/f14-prototype/source/prototype.src.html';
const generatedPath = 'docs/design/f14-prototype/source/prototype.html';

export const F14_PROTOTYPE_STATES = [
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

test('prototype r30 source and generated artifact exist as a pair', () => {
  assert.equal(existsSync(sourcePath), true);
  assert.equal(existsSync(generatedPath), true);
  const source = readFileSync(sourcePath, 'utf8');
  const generated = readFileSync(generatedPath, 'utf8');
  assert.match(source, /revision 30/);
  assert.match(generated, /revision 30/);
});

test('prototype r30 exposes every required F14 state', () => {
  const source = readFileSync(sourcePath, 'utf8');
  for (const state of F14_PROTOTYPE_STATES) {
    assert.match(
      source,
      new RegExp(`['"]${state}['"]`),
      `${state} must be registered`,
    );
  }
});

test('prototype r30 carries explicit accessibility and status semantics', () => {
  const source = readFileSync(sourcePath, 'utf8');
  for (const marker of [
    'aria-label="Document editing mode"',
    'aria-live="polite"',
    'role="status"',
    'prefers-reduced-motion',
    'focus-visible',
    'Locked by Rina Kusuma',
    'Accept edit',
    'Reject edit',
    'Accept all',
    'Reject all',
    'Revision list',
  ])
    assert.ok(source.includes(marker), `missing ${marker}`);
});

test('prototype r30 visual workflow artifacts cover every state and variant', () => {
  assert.equal(
    existsSync('docs/design/f14-prototype/README.md'),
    true,
    'README missing',
  );
  assert.equal(
    existsSync('docs/design/f14-prototype/compare/r30/results.json'),
    true,
    'comparison results missing',
  );
  const results = JSON.parse(
    readFileSync('docs/design/f14-prototype/compare/r30/results.json', 'utf8'),
  );
  assert.equal(results.threshold, 1.5);
  assert.equal(results.over, 0);
  assert.equal(results.results.length, F14_PROTOTYPE_STATES.length * 4);
  assert.match(
    readFileSync('docs/design/f14-prototype/compare/r30/README.md', 'utf8'),
    /prototype revision 30/,
  );
  for (const state of F14_PROTOTYPE_STATES)
    for (const viewport of ['desktop', 'mobile'])
      for (const theme of ['light', 'dark']) {
        assert.equal(
          existsSync(
            `docs/design/f14-prototype/captures/r30/${state}-${viewport}-${theme}.png`,
          ),
          true,
          `${state} ${viewport} ${theme} capture missing`,
        );
      }
});

test('prototype r30 accessibility evidence is measured, not asserted by prose', () => {
  const path = 'docs/design/f14-prototype/accessibility-r30.json';
  assert.equal(existsSync(path), true, 'accessibility evidence missing');
  const evidence = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(evidence.criterion, 'WCAG 2.2 AA');
  assert.equal(evidence.contrast.pass, true);
  assert.equal(evidence.focusOrder.pass, true);
  assert.equal(evidence.targetSize.pass, true);
  assert.equal(evidence.nonColorStatus.pass, true);
  assert.equal(evidence.reducedMotion.pass, true);
});

test('prototype r30 generated artifact roundtrips byte-for-byte to source', () => {
  const source = readFileSync(sourcePath, 'utf8');
  const generated = readFileSync(generatedPath, 'utf8');
  const fontTokens = [
    '__FONT_INTER__',
    '__FONT_GARAMOND__',
    '__FONT_GARAMOND_IT__',
    '__FONT_BONUM__',
    '__FONT_BONUM_B__',
  ];
  const fonts = [
    ...generated.matchAll(/src:url\((data:font\/woff2;base64,[^)]+)\)/g),
  ].map((match) => match[1]);
  assert.equal(fonts.length, fontTokens.length);
  let normalized = generated;
  fonts.forEach((value, index) => {
    normalized = normalized.replace(value, fontTokens[index]);
  });
  const marks =
    /const MONO='([^']+)', WM_INK='([^']+)', WM_WHITE='([^']+)';/.exec(
      generated,
    );
  assert.ok(marks, 'generated artifact carries the three embedded marks');
  normalized = normalized
    .replace(marks[1], '__MONO__')
    .replace(marks[2], '__WM_INK__')
    .replace(marks[3], '__WM_WHITE__');
  assert.equal(normalized, source);
  assert.ok(
    generated.includes('__DOCK__'),
    'runtime token must not be substituted',
  );
});
