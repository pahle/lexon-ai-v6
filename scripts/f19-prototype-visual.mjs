// F19 Word add-in prototype r32 capture + measured accessibility evidence.
// Follows the f14-prototype-visual.mjs pattern: pinned Chromium, capture lock,
// measured contrast/focus/target evidence rather than self-assertion.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { acquireLock } from './visual-capture-lock.mjs';

const root = resolve(import.meta.dirname, '..');
const prototype = resolve(
  root,
  'docs/design/f19-word-addin-prototype/source/prototype.html',
);
const captureDir = resolve(
  root,
  'docs/design/f19-word-addin-prototype/captures/r32',
);
const accessibilityPath = resolve(
  root,
  'docs/design/f19-word-addin-prototype/accessibility-r32.json',
);
const lockPath = resolve(root, '.cache/visual-capture-stack/capture.lock');

export const F19_STATES = [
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

// Word task-pane widths: narrow default, common wider, approximate maximum.
const variants = [
  { width: 320, height: 700, theme: 'light' },
  { width: 320, height: 700, theme: 'dark' },
  { width: 360, height: 700, theme: 'light' },
  { width: 360, height: 700, theme: 'dark' },
  { width: 480, height: 700, theme: 'light' },
  { width: 480, height: 700, theme: 'dark' },
];

function urlFor(state, variant) {
  const query = `?shot=1${variant.theme === 'dark' ? '&theme=dark' : ''}`;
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
  const written = [];
  for (const state of F19_STATES) {
    for (const variant of variants) {
      const { context, page } = await openState(browser, state, variant);
      try {
        const path = resolve(
          captureDir,
          `${state}-${variant.width}-${variant.theme}.png`,
        );
        await page.screenshot({
          path,
          caret: 'hide',
          animations: 'disabled',
          scale: 'css',
        });
        written.push(path);
      } finally {
        await context.close();
      }
    }
  }
  return written;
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
      '.pane.on h1',
      '.pane.on .sub',
      '.pane.on .btn',
      '.pane.on .msg',
      '.pane.on .who',
      '.pane.on .selchip .txt',
      '.pane.on .selchip .meta',
      '.pane.on .acard .k',
      '.pane.on .acard .v',
      '.pane.on .diff',
      '.pane.on .expiry',
      '.pane.on .banner',
      '.pane.on .ha',
      '.pane.on .hm',
      '.pane.on .mi .a',
      '.pane.on .mi .b',
      '.pane.on .dark-note',
      '.pane.on .orgchip',
      '.pane.on .cmeta',
      '.pane.on .err',
    ];
    const rows = [];
    for (const selector of selectors) {
      for (const el of [...document.querySelectorAll(selector)].slice(0, 4)) {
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
  return { pass: stops.length > 0 && stops.every((s) => s.visible), stops };
}

async function measureTargets(page) {
  const rows = await page.evaluate(() => {
    const scope = document.querySelector('.pane.on');
    if (!scope) return [];
    const elements = [
      ...new Set([
        ...scope.querySelectorAll('button,a,input,textarea,[role="button"]'),
      ]),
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

async function ariaNaming(page) {
  return page.evaluate(() => {
    const scope = document.querySelector('.pane.on');
    if (!scope) return { unnamed: [], total: 0 };
    const interactive = [
      ...scope.querySelectorAll(
        'button,a,input,textarea,select,[role="button"],[role="menuitem"],[role="menuitemradio"]',
      ),
    ];
    const visible = interactive.filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const unnamed = visible
      .filter((el) => {
        const name =
          el.getAttribute('aria-label') ||
          el.getAttribute('aria-labelledby') ||
          (el.innerText || '').trim() ||
          el.getAttribute('placeholder') ||
          el.getAttribute('title');
        return !name;
      })
      .map((el) => el.outerHTML.slice(0, 80));
    return { total: visible.length, unnamed };
  });
}

async function measureAccessibility(browser) {
  const contrast = [];
  const focus = [];
  const targets = [];
  const naming = [];
  for (const theme of ['light', 'dark']) {
    const variant = { width: 360, height: 700, theme };
    for (const state of F19_STATES) {
      const { context, page } = await openState(browser, state, variant);
      try {
        contrast.push({ state, theme, rows: await contrastSamples(page) });
        targets.push({ state, theme, ...(await measureTargets(page)) });
        naming.push({ state, theme, ...(await ariaNaming(page)) });
      } finally {
        await context.close();
      }
    }
  }
  // Keyboard traversal on interactive states in both themes.
  for (const theme of ['light', 'dark']) {
    const variant = { width: 360, height: 700, theme };
    for (const state of [
      'signed-out',
      'chat-selection',
      'approval-card',
      'org-switcher',
    ]) {
      const { context, page } = await openState(browser, state, variant);
      try {
        focus.push({ state, theme, ...(await measureFocus(page)) });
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
  const lowContrast = flat.filter((row) => row.ratio < 4.5);
  const targetFailures = targets
    .filter((entry) => !entry.pass)
    .map((entry) => ({
      state: entry.state,
      theme: entry.theme,
      failures: entry.failures,
    }));
  const focusFailures = focus
    .filter((entry) => !entry.pass)
    .map((entry) => ({ state: entry.state, theme: entry.theme }));
  const namingFailures = naming
    .filter((entry) => entry.unnamed.length > 0)
    .map((entry) => ({
      state: entry.state,
      theme: entry.theme,
      unnamed: entry.unnamed,
    }));
  return {
    revision: 'r32',
    states: F19_STATES,
    widths: [320, 360, 480],
    reducedMotionCaptured: true,
    wcag: '2.2 AA',
    contrast: {
      sampled: flat.length,
      minimumRatio: flat.length
        ? Math.min(...flat.map((row) => row.ratio))
        : null,
      belowAA: lowContrast,
      pass: lowContrast.length === 0,
    },
    keyboardFocus: {
      entries: focus.length,
      failures: focusFailures,
      pass: focusFailures.length === 0,
    },
    targetSize: {
      entries: targets.length,
      failures: targetFailures,
      pass: targetFailures.length === 0,
    },
    ariaNaming: {
      entries: naming.length,
      failures: namingFailures,
      pass: namingFailures.length === 0,
    },
    details: { contrast, focus, targets, naming },
  };
}

const release = await acquireLock(lockPath);
try {
  const browser = await chromium.launch({ headless: true });
  try {
    const written = await captureStates(browser);
    const accessibility = await measureAccessibility(browser);
    writeFileSync(accessibilityPath, JSON.stringify(accessibility, null, 2));
    console.log(`captured ${written.length} images`);
    console.log(
      `accessibility: contrast=${accessibility.contrast.pass} focus=${accessibility.keyboardFocus.pass} targets=${accessibility.targetSize.pass} naming=${accessibility.ariaNaming.pass} min-ratio=${accessibility.contrast.minimumRatio}`,
    );
  } finally {
    await browser.close();
  }
} finally {
  release();
}
