import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../..');
const prototypeDirectory = resolve(root, 'docs/design/f4.1-prototype');
// The prototype shows the whole thinking indicator in one state; the capture
// index keeps its three timed frames as separate views.
const indicatorFrames = [
  'indicator-wander',
  'indicator-mark',
  'indicator-finished',
];

function indexStateIds() {
  const index = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/index.json'),
      'utf8',
    ),
  );
  return new Set(
    Object.entries(index.views).map(([id, view]) =>
      id.slice(0, -`-${view.viewport}-${view.theme}`.length),
    ),
  );
}

function prototypeSourceIds() {
  const html = readFileSync(
    resolve(prototypeDirectory, 'source/prototype.html'),
    'utf8',
  );
  const block = /const GROUPS=\[([\s\S]*?)\n\];/.exec(html);
  assert.ok(block, 'prototype.html defines the GROUPS state list');
  const groups = new Function(`return [${block[1]}];`)();
  return groups.flatMap(([, ids]) => ids);
}

function prototypeReadmeIds() {
  const readme = readFileSync(resolve(prototypeDirectory, 'README.md'), 'utf8');
  const section = /^## States\n([\s\S]*?)^## /m.exec(readme);
  assert.ok(section, 'the prototype README has a States section');
  return section[1]
    .split('\n')
    .filter((line) =>
      /^\| (Auth|Status|Shell|Chat|Chats|Matters|Settings|Platform|Indicator|Skills|Reviews) /.test(
        line,
      ),
    )
    .flatMap((line) => [...line.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]));
}

function toCaptureIds(ids) {
  return ids.flatMap((id) => (id === 'indicator' ? indicatorFrames : [id]));
}

test('the prototype README and prototype.html list the same state ids', () => {
  const source = prototypeSourceIds();
  const readme = prototypeReadmeIds();
  assert.equal(new Set(source).size, source.length, 'source ids are unique');
  assert.equal(new Set(readme).size, readme.length, 'README ids are unique');
  assert.deepEqual(readme.toSorted(), source.toSorted());
});

test('the capture index state ids are exactly the prototype state ids', () => {
  const prototype = new Set(toCaptureIds(prototypeSourceIds()));
  const index = indexStateIds();
  assert.deepEqual(
    [...index].filter((id) => !prototype.has(id)).toSorted(),
    [],
    'index states the prototype does not have',
  );
  assert.deepEqual(
    [...prototype].filter((id) => !index.has(id)).toSorted(),
    [],
    'prototype states the index does not have',
  );
});

test('planned index views count as indexed and name prototype states', () => {
  const index = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/index.json'),
      'utf8',
    ),
  );
  const prototype = new Set(toCaptureIds(prototypeSourceIds()));
  const notInPrototype = (index.planned ?? []).filter((id) => {
    const view = index.views[id];
    return (
      !view ||
      !prototype.has(id.slice(0, -`-${view.viewport}-${view.theme}`.length))
    );
  });
  assert.deepEqual(
    notInPrototype,
    [],
    'planned views must be prototype states',
  );
});

test('revision 28 draws the F21 skills states, all pending capture adjudication', () => {
  const ids = [
    'skills-catalog-populated',
    'skills-catalog-empty',
    'skill-detail-readonly',
    'skill-detail-editor',
    'skill-new',
    'skill-share-dialog',
    'matter-pinned-skills',
    'chat-skill-picker',
    'chat-composer-skill-chips',
    'chat-skill-activity',
    'chat-skill-reference-expanded',
  ];
  const source = new Set(prototypeSourceIds());
  assert.deepEqual(
    ids.filter((id) => !source.has(id)),
    [],
    'prototype revision 28 must draw every F21 skills state',
  );
  const index = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/index.json'),
      'utf8',
    ),
  );
  const expectedPending = ids.flatMap((id) =>
    ['desktop-light', 'desktop-dark', 'mobile-light', 'mobile-dark'].map(
      (variant) => `${id}-${variant}`,
    ),
  );
  assert.deepEqual(
    expectedPending.filter((id) => (index.pending ?? []).includes(id)),
    [],
    'no r28 state remains pending after the STOP(d) adjudication promotion',
  );
  const approval = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/approval.json'),
      'utf8',
    ),
  );
  assert.deepEqual(
    expectedPending.filter((id) => !(approval.images ?? {})[id]),
    [],
    'every r28 state completes the lifecycle as a governed approved baseline',
  );
});

test('revision 31 draws the F13 tabular review states as planned captures', () => {
  const ids = [
    'tabular-reviews-list',
    'tabular-review-cost-estimate',
    'tabular-review-grid-running',
    'tabular-review-cell-drawer',
    'tabular-review-manual-edit-confirm',
    'tabular-review-chat-panel',
    'tabular-review-share-dialog',
    'tabular-review-export-ready',
  ];
  const source = new Set(prototypeSourceIds());
  assert.deepEqual(
    ids.filter((id) => !source.has(id)),
    [],
    'prototype revision 31 must draw every F13 tabular review state',
  );
  const index = JSON.parse(
    readFileSync(
      resolve(root, 'docs/references/F4.1-visual/index.json'),
      'utf8',
    ),
  );
  const expectedPlanned = ids.flatMap((id) =>
    ['desktop-light', 'desktop-dark', 'mobile-light', 'mobile-dark'].map(
      (variant) => `${id}-${variant}`,
    ),
  );
  assert.deepEqual(
    expectedPlanned.filter((id) => !(index.planned ?? []).includes(id)),
    [],
    'every r31 state enters the visual index as planned before implementation',
  );
  const prototypeHtml = readFileSync(
    resolve(prototypeDirectory, 'source/prototype.html'),
    'utf8',
  );
  const scrollRegion = /<div class="tr-gridscroll"([^>]*)>/.exec(prototypeHtml);
  assert.ok(scrollRegion, 'the two-axis tabular grid scroll region exists');
  assert.match(
    scrollRegion[1],
    /tabindex="0"/,
    'the two-axis tabular grid scroll region is keyboard reachable',
  );
  assert.match(
    scrollRegion[1],
    /role="region"/,
    'the scroll region exposes a landmark role',
  );
  assert.match(
    scrollRegion[1],
    /aria-label="Scrollable extraction grid"/,
    'the scroll region has an accessible name',
  );
  assert.doesNotMatch(
    prototypeHtml,
    /role="gridcell" aria-label=/,
    'grid cells do not override their visible value with a mismatched accessible name',
  );
  assert.match(
    prototypeHtml,
    /<span class="sr-only">Status: /,
    'grid cells expose their status as screen-reader text',
  );
  assert.match(
    prototypeHtml,
    /<span class="sr-only">Row actions<\/span>/,
    'unlabeled row-action table headers are named non-visually',
  );
  assert.match(
    prototypeHtml,
    /role="gridcell"\$\{selected\?' aria-selected="true"':''\}/,
    'the selected grid cell state is exposed programmatically',
  );
  assert.match(
    prototypeHtml,
    /\$\{head\}\$\{rows\}<\/div><div class="tr-gridfoot"/,
    'the grid footer is a sibling rather than a non-row child of the ARIA grid',
  );
  assert.match(
    prototypeHtml,
    /\.tr-gridscroll:focus-visible\{/,
    'the keyboard-reachable grid scroll region has a visible focus indicator',
  );
  assert.match(
    prototypeHtml,
    /addEventListener\('keydown'/,
    'the prototype wires a keyboard handler',
  );
  assert.match(
    prototypeHtml,
    /closest\('\.tr-gridscroll'\)/,
    'the keyboard handler targets the two-axis grid scroll region',
  );
  assert.match(
    prototypeHtml,
    /<input class="tr-cb" type="checkbox" id="trkeep"/,
    'the manual-edit protection choice uses the design-system checkbox treatment',
  );
  assert.doesNotMatch(
    prototypeHtml,
    /id="trkeep"[^>]*aria-label="Keep manual edits"/,
    'the manual-edit checkbox accessible name includes its visible label',
  );
  assert.match(
    prototypeHtml,
    /id="trkeep"[^>]*aria-labelledby="trkeep-title"[^>]*aria-describedby="trkeep-desc"/,
    'the manual-edit checkbox uses its visible label and description programmatically',
  );
  assert.match(
    prototypeHtml,
    /\.tr-cb\{/,
    'the manual-edit protection checkbox has an explicit branded style',
  );
  assert.match(
    prototypeHtml,
    /c===\(MOB\?0:1\)/,
    'the drawn selected cell stays visible in the first mobile extraction column',
  );
  assert.match(
    prototypeHtml,
    /document column pinned/,
    'the grid footer uses concise mobile-compatible copy',
  );
});

test('revision 31 keeps the tabular grid footer pinned to the scroll viewport', async () => {
  const prototype = resolve(prototypeDirectory, 'source/prototype.html');
  const base = pathToFileURL(prototype).href;
  const browser = await chromium.launch();
  try {
    for (const mobile of [false, true]) {
      const context = await browser.newContext({
        viewport: { width: mobile ? 390 : 1440, height: mobile ? 844 : 900 },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        await page.goto(
          `${base}?shot=1${mobile ? '&m=1' : ''}#tabular-review-grid-running`,
        );
        const metrics = await page.evaluate(() => {
          const scroll = document.querySelector('.tr-gridscroll');
          const footer = document.querySelector('.tr-gridfoot');
          scroll.scrollLeft = Math.min(
            500,
            scroll.scrollWidth - scroll.clientWidth,
          );
          scroll.scrollTop = 300;
          const scrollBox = scroll.getBoundingClientRect();
          const footerBox = footer.getBoundingClientRect();
          return {
            scrollLeft: scroll.scrollLeft,
            scrollWidth: scroll.scrollWidth,
            clientWidth: scroll.clientWidth,
            scrollBox: {
              left: scrollBox.left,
              right: scrollBox.right,
              bottom: scrollBox.bottom,
            },
            footerBox: {
              left: footerBox.left,
              right: footerBox.right,
              bottom: footerBox.bottom,
            },
          };
        });
        const label = mobile ? 'mobile' : 'desktop';
        assert.ok(metrics.scrollLeft > 100, `${label} grid scrolls sideways`);
        assert.ok(
          Math.abs(metrics.footerBox.left - metrics.scrollBox.left) < 1.5,
          `${label} footer stays pinned to the left edge while scrolled: ${JSON.stringify(metrics)}`,
        );
        assert.ok(
          Math.abs(metrics.footerBox.right - metrics.scrollBox.right) < 1.5,
          `${label} footer spans the scroll viewport rather than the matrix width: ${JSON.stringify(metrics)}`,
        );
        assert.ok(
          Math.abs(metrics.footerBox.bottom - metrics.scrollBox.bottom) < 1.5,
          `${label} footer stays pinned to the bottom edge: ${JSON.stringify(metrics)}`,
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
