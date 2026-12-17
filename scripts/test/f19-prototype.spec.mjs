// F19 r32 prototype evidence integrity: every declared state has captures at
// all three task-pane widths in both themes, and the measured accessibility
// evidence passes WCAG 2.2 AA checks (contrast, keyboard focus visibility,
// target size, ARIA naming) rather than asserting them by convention.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const dir = 'docs/design/f19-word-addin-prototype';
const source = readFileSync(`${dir}/source/prototype.html`, 'utf8');
const statesMatch = /const STATES=\[([^\]]+)\]/.exec(source);
const states = statesMatch[1]
  .split(',')
  .map((entry) => entry.trim().replaceAll("'", ''));

const REQUIRED_STATES = [
  'signed-out',
  'signing-in',
  'sign-in-error',
  'chat-selection',
  'approval-card',
  'applied-confirmation',
  'applied-fallback',
  'history',
  'org-switcher',
  'version-upgrade',
];

test('r32 prototype declares every adjudicated state', () => {
  for (const state of REQUIRED_STATES) assert.ok(states.includes(state), state);
});

test('r32 captures cover all states x 320/360/480 px x light/dark', () => {
  const captures = readdirSync(`${dir}/captures/r32`);
  for (const state of REQUIRED_STATES) {
    for (const width of [320, 360, 480]) {
      for (const theme of ['light', 'dark']) {
        const file = `${state}-${width}-${theme}.png`;
        assert.ok(captures.includes(file), `missing capture ${file}`);
      }
    }
  }
});

test('r32 uses only Lexon design tokens, never ad hoc colors', () => {
  const style = source.slice(
    source.indexOf('<style>'),
    source.indexOf('</style>'),
  );
  const hexColors = [...style.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(
    (m) => m[0],
  );
  // Token definitions live in the :root blocks; everything else must be var().
  const tokenBlocksEnd = style.lastIndexOf('color-scheme:dark}');
  const componentCss = style.slice(tokenBlocksEnd);
  const adHoc = [...componentCss.matchAll(/#[0-9a-fA-F]{3,8}\b/g)];
  assert.deepEqual(
    adHoc,
    [],
    `ad hoc hex colors in component CSS: ${adHoc.map((m) => m[0]).join(',')}`,
  );
  assert.ok(hexColors.length > 0, 'expected token hex definitions');
});

test('r32 measured accessibility evidence passes WCAG 2.2 AA', () => {
  const evidence = JSON.parse(
    readFileSync(`${dir}/accessibility-r32.json`, 'utf8'),
  );
  assert.equal(evidence.revision, 'r32');
  assert.equal(evidence.contrast.pass, true, 'contrast failures present');
  assert.ok(
    evidence.contrast.minimumRatio >= 4.5,
    `minimum ratio ${evidence.contrast.minimumRatio}`,
  );
  assert.equal(evidence.keyboardFocus.pass, true, 'focus failures present');
  assert.equal(evidence.targetSize.pass, true, 'target size failures present');
  assert.equal(
    evidence.ariaNaming.pass,
    true,
    'unnamed interactive elements present',
  );
  assert.equal(evidence.reducedMotionCaptured, true);
});

test('r32 approval card carries the adjudicated approval UX elements', () => {
  assert.match(source, /One tracked paragraph/);
  assert.match(source, /Expires in/);
  assert.match(source, /Approve &amp; insert/);
  assert.match(source, /Reject/);
  assert.match(source, /PROPOSED EDIT|Proposed edit/);
  assert.match(source, />Why</);
});

test('r32 fallback state carries the exact adjudicated provenance copy', () => {
  assert.match(source, /Suggested by Lexon AI/);
  assert.match(source, /Degraded mode/);
});

test('r32 selection context discloses the 32,000 character cap', () => {
  assert.match(source, /32,000 characters/);
});
