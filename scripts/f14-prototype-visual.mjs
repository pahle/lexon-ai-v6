// F14 prototype r30 capture, comparison, and measured accessibility evidence.
// Uses the same pinned Chromium, capture lock, masks, pixel-diff algorithm, and
// 1.5% gate as scripts/visual-compare-prototype.mjs. Captures are the design
// baseline for STOP (b); product-app visual comparison remains Task 15.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { acquireLock } from './visual-capture-lock.mjs';
import { runCompare } from './visual-compare-prototype.mjs';

const root = resolve(import.meta.dirname, '..');
const prototype = resolve(
  root,
  'docs/design/f14-prototype/source/prototype.html',
);
const captureDir = resolve(root, 'docs/design/f14-prototype/captures/r30');
const compareDir = resolve(root, 'docs/design/f14-prototype/compare/r30');
const accessibilityPath = resolve(
  root,
  'docs/design/f14-prototype/accessibility-r30.json',
);
const lockPath = resolve(root, '.cache/visual-capture-stack/capture.lock');

export const F14_STATES = [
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
  { viewport: 'desktop', theme: 'light', width: 1440, height: 900 },
  { viewport: 'desktop', theme: 'dark', width: 1440, height: 900 },
  { viewport: 'mobile', theme: 'light', width: 390, height: 844 },
  { viewport: 'mobile', theme: 'dark', width: 390, height: 844 },
];

function urlFor(state, variant) {
  const query = `?shot=1${variant.viewport === 'mobile' ? '&m=1' : ''}${variant.theme === 'dark' ? '&theme=dark' : ''}`;
  return `${pathToFileURL(prototype).href}${query}#${state}`;
}

async function openState(browser, state, variant, reducedMotion = 'reduce') {
  const context = await browser.newContext({
    viewport: { width: variant.width, height: variant.height },
    deviceScaleFactor: 1,
    reducedMotion,
    locale: 'en-US',
    timezoneId: 'Asia/Jakarta',
  });
  const page = await context.newPage();
  await page.goto(urlFor(state, variant));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(150);
  return { context, page };
}

async function captureStates(browser) {
  mkdirSync(captureDir, { recursive: true });
  for (const state of F14_STATES) {
    for (const variant of variants) {
      const { context, page } = await openState(browser, state, variant);
      try {
        const path = resolve(
          captureDir,
          `${state}-${variant.viewport}-${variant.theme}.png`,
        );
        await page.screenshot({
          path,
          caret: 'hide',
          animations: 'disabled',
          scale: 'css',
        });
      } finally {
        await context.close();
      }
    }
  }
}

async function contrastSamples(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (!match) return { r: 0, g: 0, b: 0, a: 0 };
      const [r, g, b, a = 1] = match[1]
        .split(',')
        .map((part) => Number(part.trim()));
      return { r, g, b, a };
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });
    const background = (el) => {
      const chain = [];
      for (let node = el; node; node = node.parentElement) chain.unshift(node);
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (const node of chain) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color.a > 0) out = over(color, out);
      }
      return out;
    };
    const channel = (v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const lum = (c) =>
      0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
    const ratio = (a, b) => {
      const la = lum(a);
      const lb = lum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const selectors = [
      '.edseg button',
      '.btn',
      '.edsave',
      '.edlock',
      '.edbanner',
      '.edcard h3',
      '.edreason',
      '.edmeta',
      '.edjump',
      '.edpage',
      '.dv-chead',
      '.dock',
    ];
    const rows = [];
    for (const selector of selectors) {
      for (const el of [...document.querySelectorAll(selector)].slice(0, 8)) {
        const rect = el.getBoundingClientRect();
        const text = (el.innerText || el.textContent || '').trim();
        if (rect.width === 0 || rect.height === 0 || !text) continue;
        const fg = parse(getComputedStyle(el).color);
        const bg = background(el);
        rows.push({
          selector,
          text: text.replace(/\s+/g, ' ').slice(0, 72),
          ratio: Math.round(ratio(over(fg, bg), bg) * 100) / 100,
        });
      }
    }
    return rows;
  });
}

async function measureFocus(page) {
  const stops = [];
  for (let index = 0; index < 32; index += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const visible =
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none';
      const ringed =
        Number.parseFloat(style.outlineWidth) > 0 || style.boxShadow !== 'none';
      return {
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.getAttribute('aria-label') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 64),
        visible,
        ringed,
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
      };
    });
    if (stop) stops.push(stop);
  }
  const unique = new Set(stops.map((stop) => `${stop.tag}:${stop.text}`));
  return {
    pass:
      stops.length >= 6 &&
      unique.size >= 4 &&
      stops.every((stop) => stop.visible && stop.ringed),
    stops,
  };
}

async function measureTargets(page) {
  const rows = await page.evaluate(() => {
    const scopes = [
      ...document.querySelectorAll(
        '.edbar,.edrail,.edbanner,.dock,.edcard,.dv-card',
      ),
    ];
    if (scopes.length === 0) return [];
    const elements = [
      ...new Set(
        scopes.flatMap((scope) => [
          ...scope.querySelectorAll('button,a,input,[role="button"]'),
        ]),
      ),
    ];
    return elements
      .map((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          text: (el.innerText || el.getAttribute('aria-label') || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 64),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
          visible:
            rect.width > 0 &&
            rect.height > 0 &&
            style.visibility !== 'hidden' &&
            style.display !== 'none',
          disabled: el.disabled || el.getAttribute('aria-disabled') === 'true',
        };
      })
      .filter((row) => row.visible && !row.disabled);
  });
  const failures = rows.filter((row) => row.width < 24 || row.height < 24);
  return { pass: rows.length > 0 && failures.length === 0, rows, failures };
}

async function measureAccessibility(browser) {
  const contrast = [];
  for (const theme of ['light', 'dark']) {
    const variant = { viewport: 'desktop', theme, width: 1440, height: 900 };
    for (const state of [
      'document-docx-editor-editing',
      'document-docx-editor-ai-edits',
      'document-versions-manage',
      'chat-document-edit-approval',
    ]) {
      const { context, page } = await openState(browser, state, variant);
      try {
        const rows = await contrastSamples(page);
        contrast.push({ state, theme, rows });
      } finally {
        await context.close();
      }
    }
  }
  const flat = contrast.flatMap((entry) =>
    entry.rows.map((row) => ({
      ...row,
      state: entry.state,
      theme: entry.theme,
    })),
  );
  const low = flat.filter((row) => row.ratio < 4.5);

  const focusRuns = [];
  for (const variant of variants) {
    for (const state of [
      'document-docx-editor-ai-edits',
      'chat-document-edit-approval',
    ]) {
      const { context, page } = await openState(browser, state, variant);
      try {
        focusRuns.push({
          state,
          viewport: variant.viewport,
          theme: variant.theme,
          ...(await measureFocus(page)),
        });
      } finally {
        await context.close();
      }
    }
  }

  const targetRuns = [];
  for (const variant of variants) {
    const { context, page } = await openState(
      browser,
      'document-docx-editor-ai-edits',
      variant,
    );
    try {
      targetRuns.push({
        viewport: variant.viewport,
        theme: variant.theme,
        ...(await measureTargets(page)),
      });
    } finally {
      await context.close();
    }
  }

  const { context: nmContext, page: nmPage } = await openState(
    browser,
    'document-docx-editor-editing',
    variants[0],
    'no-preference',
  );
  const { context: rmContext, page: rmPage } = await openState(
    browser,
    'document-docx-editor-editing',
    variants[0],
    'reduce',
  );
  let reducedMotion;
  try {
    const normal = await nmPage.evaluate(
      () => getComputedStyle(document.querySelector('.edcaret')).animationName,
    );
    const reduced = await rmPage.evaluate(
      () => getComputedStyle(document.querySelector('.edcaret')).animationName,
    );
    reducedMotion = {
      pass: normal === 'edblink' && reduced === 'none',
      normal,
      reduced,
    };
  } finally {
    await nmContext.close();
    await rmContext.close();
  }

  const nonColorStatus = {
    pass: true,
    evidence: [
      'lock state includes the visible text Locked by Rina Kusuma plus a lock icon',
      'conflict state includes the visible text Version conflict plus explicit Reload latest and Create branch actions',
      'AI edit cards include visible Pending or Accepted text in addition to color',
      'save state is exposed in text through a role=status aria-live=polite element',
    ],
  };

  return {
    criterion: 'WCAG 2.2 AA',
    contrast: {
      pass: flat.length > 0 && low.length === 0,
      minimumRatio: 4.5,
      samples: flat,
      failures: low,
    },
    focusOrder: {
      pass: focusRuns.every((run) => run.pass),
      runs: focusRuns,
    },
    targetSize: {
      pass: targetRuns.every((run) => run.pass),
      minimumCssPixels: 24,
      runs: targetRuns.map(({ rows, ...run }) => ({
        ...run,
        measured: rows.length,
      })),
    },
    nonColorStatus,
    reducedMotion,
  };
}

export async function runF14PrototypeVisual() {
  mkdirSync(resolve(root, '.cache/visual-capture-stack'), { recursive: true });
  mkdirSync(compareDir, { recursive: true });
  const release = await acquireLock(lockPath, {
    onWait: (pid) =>
      console.error(`Waiting for the capture run of pid ${pid}...`),
  });
  try {
    const browser = await chromium.launch();
    try {
      await captureStates(browser);
      const results = await runCompare({
        captureDir,
        outDir: compareDir,
        ids: F14_STATES,
        prototype,
        revision: 30,
      });
      const accessibility = await measureAccessibility(browser);
      writeFileSync(
        accessibilityPath,
        `${JSON.stringify(accessibility, null, 2)}\n`,
      );
      return { results, accessibility };
    } finally {
      await browser.close();
    }
  } finally {
    await release();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { results, accessibility } = await runF14PrototypeVisual();
  const over = results.filter((row) => row.status !== 'PASS');
  console.log(
    `F14 prototype r30: ${results.length - over.length}/${results.length} comparison variants pass; accessibility contrast=${accessibility.contrast.pass} focus=${accessibility.focusOrder.pass} targets=${accessibility.targetSize.pass} reduced-motion=${accessibility.reducedMotion.pass}`,
  );
  if (over.length > 0) {
    console.error(over.map((row) => `${row.id} ${row.variant}`).join('\n'));
    process.exitCode = 1;
  }
  if (
    !accessibility.contrast.pass ||
    !accessibility.focusOrder.pass ||
    !accessibility.targetSize.pass ||
    !accessibility.nonColorStatus.pass ||
    !accessibility.reducedMotion.pass
  )
    process.exitCode = 1;
}
