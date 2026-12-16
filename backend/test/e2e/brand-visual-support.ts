import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  assertApprovedVisualSet,
  assertIndexedArtifact,
  isPendingView,
  isPlannedView,
  isPixelLocked,
  hasSvgSnapshot,
  resolveVisualMode,
  visualBaselineSnapshotArgs,
  visualSetDirectory,
  DEFAULT_VISUAL_SET,
  type VisualIndex,
} from '../../../scripts/visual-mode.mjs';
import {
  assertStableSvgRead,
  checkSvgSnapshot,
  isSvgSnapshotUpdate,
} from '../../../scripts/svg-snapshot.mjs';
import { applyTheme, type VisualTheme } from './visual-support.js';
import { prototypeNow } from './prototype-fixtures.js';

export type BrandViewport = 'desktop' | 'mobile';
export const brandThemes: readonly VisualTheme[] = ['light', 'dark'];
export const brandViewports: readonly BrandViewport[] = ['desktop', 'mobile'];

/** Every F4.1 capture runs on this instant so dates and greetings are stable. */
export const brandFixedTime = prototypeNow;
export const brandAxeTags = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
];

const defaultSetDirectory = visualSetDirectory(DEFAULT_VISUAL_SET);
// Local capture runs never rewrite the committed Linux review set. The cache
// directory follows the visual-set name (`F4.1-visual` → `.cache/f4.1-visual`,
// `F14-visual` → `.cache/f14-visual`) so dedicated feature lanes never mix
// their pending captures with the central set.
const defaultCaptureDirectory =
  process.env.CI === 'true'
    ? defaultSetDirectory
    : resolve(`.cache/${DEFAULT_VISUAL_SET.toLowerCase()}`);

function captureDirectoryFor(setName: string, setDirectory: string) {
  return process.env.CI === 'true'
    ? setDirectory
    : resolve(`.cache/${setName.toLowerCase()}`);
}

const indexPromises = new Map<string, Promise<VisualIndex>>();
const validatedSets = new Set<string>();

function readIndex(visualSet: string = DEFAULT_VISUAL_SET) {
  let indexPromise = indexPromises.get(visualSet);
  if (!indexPromise) {
    indexPromise = readFile(
      resolve(visualSetDirectory(visualSet), 'index.json'),
      'utf8',
    ).then((contents) => JSON.parse(contents) as VisualIndex);
    indexPromises.set(visualSet, indexPromise);
  }
  return indexPromise;
}

/** False for an index view whose lock is an SVG snapshot, not a pixel golden. */
/** Supplementary evidence captures: written next to the review captures so
 * they land in the same CI artifact, but never registered in the index —
 * they do not gate. Round-2 reviewer ask: mobile matter-documents states
 * with the Documents card scrolled into view, paired against the prototype
 * so the owner can judge the mobile list. */
export async function captureSupplementaryShot(
  page: Page,
  name: string,
): Promise<string> {
  const output = resolve(
    defaultCaptureDirectory,
    'review',
    `supplementary-${name}.png`,
  );
  await mkdir(resolve(output, '..'), { recursive: true });
  await page.screenshot({
    path: output,
    fullPage: false,
    caret: 'hide',
    animations: 'disabled',
    scale: 'css',
  });
  return output;
}

export async function isBrandViewPixelLocked(id: string) {
  const view = (await readIndex()).views[id];
  if (!view) throw new Error(`F4.1 visual index has no entry for "${id}".`);
  return isPixelLocked(view);
}

const svgSnapshotResults: { id: string; error?: string }[] = [];

/**
 * Locks the indicator SVG markup of one frame. The markup is read twice and
 * the reads must be equal; then it is compared byte for byte with the
 * committed snapshot, or written there when LEXON_SVG_SNAPSHOT_UPDATE=1.
 * Nothing is normalized: the indicator markup has no generated ids. A
 * mismatch is recorded, not thrown, so one run reports every frame;
 * assertSvgSnapshotsMatched fails once at the end with the full list.
 */
export async function snapshotIndicatorSvg(
  id: string,
  read: () => Promise<string>,
) {
  try {
    const first = await read();
    assertStableSvgRead(id, first, await read());
    checkSvgSnapshot({
      file: resolve(defaultSetDirectory, 'indicator-svg-snapshots.json'),
      id,
      markup: first,
      update: isSvgSnapshotUpdate(),
    });
    svgSnapshotResults.push({ id });
    console.log(`SVGSNAP ${id} match`);
  } catch (error) {
    svgSnapshotResults.push({ id, error: (error as Error).message });
    console.log(`SVGSNAP ${id} MISMATCH`);
  }
}

/** Fails once, listing every frame whose SVG snapshot check failed. */
export function assertSvgSnapshotsMatched() {
  const failed = svgSnapshotResults.filter((result) => result.error);
  const summary = svgSnapshotResults
    .map((result) => `${result.id}: ${result.error ? 'MISMATCH' : 'match'}`)
    .join('\n');
  svgSnapshotResults.length = 0;
  if (failed.length > 0)
    throw new Error(
      `${failed.length} indicator SVG snapshot mismatches.\n${summary}\n\n` +
        failed.map((result) => `${result.id}\n${result.error}`).join('\n\n'),
    );
}

/** False only for a view locked by the engine tests alone. */
export async function isBrandViewSvgSnapshotted(id: string) {
  const view = (await readIndex()).views[id];
  if (!view) throw new Error(`F4.1 visual index has no entry for "${id}".`);
  return hasSvgSnapshot(view);
}

export function brandViewId(
  state: string,
  viewport: BrandViewport,
  theme: VisualTheme,
) {
  return `${state}-${viewport}-${theme}`;
}

/**
 * Captures or compares one indexed F4.1 view. The caller has already put the
 * page in the state to capture; this applies the viewport and theme, fixes
 * the date, waits for fonts and images, runs axe with the WCAG 2.0, 2.1, and
 * 2.2 A and AA tags, and then writes a review capture (capture mode) or
 * compares against the approved Linux golden (compare and update modes).
 * The installTask9* row normalizations apply to Settings tables and are
 * installed by the specs that open those pages, not by the auth set.
 */
export async function runBrandAxe(
  page: Page,
  id: string,
  options: { legacy?: boolean; exclude?: string } = {},
) {
  let builder = new AxeBuilder({ page }).withTags(brandAxeTags);
  // Legacy mode is for scans that run while a clock stepper is active.
  // Non-legacy axe finishes every scan through axe.finishRun() in a
  // temporary blank page of the same browser context, and in Playwright
  // 1.64 every page.clock.runFor call fans out to every page of the
  // context — it registers an init script that Chromium applies per page
  // and evaluates the clock controller in every frame. When the temporary
  // finishRun page closes while such a runFor is in flight, the runFor
  // rejects with "Target page, context or browser has been closed" (the
  // closed target is axe's temporary page, not the test page) and the
  // stepper would rethrow it as a spurious test failure. Legacy mode runs
  // axe inside the scanned page itself, so no temporary page ever exists
  // and the race has no vector. Its only documented limitation is that
  // cross-origin frames are not tested, which is inert here: the frontend
  // renders no iframes at all.
  if (options.legacy) builder = builder.setLegacyMode(true);
  if (options.exclude) builder = builder.exclude(options.exclude);
  const axe = await builder.analyze();
  expect(
    axe.violations.map((violation) => ({
      id: violation.id,
      targets: violation.nodes.map((node) => node.target),
    })),
    `axe violations in ${id}`,
  ).toEqual([]);
}

/** runBrandAxe with element subtrees excluded. The exclusion is part of the
 * state definition, never an assertion weakening: it exists for transient
 * affordances axe cannot recognize as incidental (WCAG 1.4.3 exempts text
 * that is part of an inactive or purely transient component state) — the
 * caller names exactly the excluded selector and everything else on the page
 * is still fully audited. Its only call site (library-drag) never runs a
 * clock stepper, so it takes no legacy opt-in; a future scan that combines
 * exclusions with a held clock must add one — see runBrandAxe for why. */
export async function runBrandAxeExcept(
  page: Page,
  id: string,
  exclude: string | readonly string[],
) {
  let builder = new AxeBuilder({ page }).withTags(brandAxeTags);
  for (const selector of typeof exclude === 'string' ? [exclude] : exclude)
    builder = builder.exclude(selector);
  const axe = await builder.analyze();
  expect(
    axe.violations.map((violation) => ({
      id: violation.id,
      targets: violation.nodes.map((node) => node.target),
    })),
    `axe violations in ${id}`,
  ).toEqual([]);
}

/**
 * A background 1 ms clock stepper for paused fake clocks. Stepping is
 * auxiliary machinery that only feeds page timers, so a closed or crashed
 * target must never let its runFor failure replace the measurement's own
 * error: the stop is teardown-safe and rethrows the stepper error only when
 * the page is still open (a real clock fault, not teardown).
 */
export function startHeldClockStepper(page: Page) {
  let stepping = true;
  let steps = 0;
  let stepperError: unknown;
  const loop = (async () => {
    while (stepping) {
      try {
        await page.clock.runFor(1);
      } catch (error) {
        stepperError = error;
        return;
      }
      steps++;
      await new Promise((done) => setTimeout(done, 5));
    }
  })();
  return {
    steps: () => steps,
    /** Ends the loop and returns the stored stepper error, if any. */
    async stop(): Promise<unknown> {
      stepping = false;
      await loop;
      return stepperError;
    },
  };
}

/**
 * Teardown-safe held-clock step for measurement loops. Stepping only feeds
 * page timers, so when the target has died — runner-contention teardown or
 * the test-end close racing an in-flight retry — the clock fault must not
 * replace the measurement's own error: the step is skipped and the
 * measurement runs to its own failure. A live target rethrows the fault
 * unchanged, matching rethrowLiveStepperError.
 */
export async function runHeldClockFor(page: Page, ms: number) {
  try {
    await page.clock.runFor(ms);
  } catch (error) {
    if (!page.isClosed()) throw error;
  }
}

/** Rethrows a stepper error unless the target died — teardown is not a clock fault. */
export function rethrowLiveStepperError(page: Page, error: unknown) {
  if (error && !page.isClosed()) throw error;
}

/**
 * Runs axe on a page whose fake clock is paused (the held thinking-indicator
 * frames). Axe waits on page timers, which never fire on a paused clock, so
 * the clock is stepped by 1 ms in the background while axe runs. Stepping
 * moves the frame, so call it after the capture and the byte checks. The
 * scan always runs in legacy mode: it is concurrent with the stepper by
 * construction, and legacy mode is what keeps axe's finishRun temp page from
 * racing the stepper's context-wide runFor calls (see runBrandAxe).
 */
export async function runBrandAxeOnHeldClock(page: Page, id: string) {
  const stepper = startHeldClockStepper(page);
  let stepperError: unknown;
  try {
    await runBrandAxe(page, id, { legacy: true });
  } finally {
    stepperError = await stepper.stop();
  }
  rethrowLiveStepperError(page, stepperError);
}

/**
 * Describes the focused element when it is interactive and shows a
 * focus-visible ring; null when focus is parked on the body or on a
 * non-interactive element.
 */
export async function focusRingLeak(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active === document.documentElement
    )
      return null;
    if (!active.matches(':focus-visible')) return null;
    const interactive = active.matches(
      'a[href], button, input, textarea, select, summary, [tabindex], [contenteditable], [role="button"], [role="menuitem"], [role="tab"], [role="link"]',
    );
    if (!interactive) return null;
    const label =
      active.getAttribute('aria-label') ?? active.textContent?.trim() ?? '';
    return `${active.tagName.toLowerCase()} "${label.slice(0, 40)}"`;
  });
}

/**
 * The Next dev server (the visual dev loop) mounts a dev-tools badge in a
 * shadow host that covers the sidebar footer; a production build has none.
 * Every group spec calls this in beforeEach so the badge is hidden on every
 * page load, before any click, and stays out of axe and the capture.
 */
export async function hideDevOverlayOnLoad(page: Page) {
  // An adopted style sheet survives React reconciling <html> and <head>.
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('nextjs-portal { display: none !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** Animated parts of the app; the comparison script masks their boxes. */
const animatedSelector = [
  '[data-slot="spinner"]',
  '.animate-spin',
  'span.size-5.shrink-0 > svg[aria-hidden="true"][width="20"]',
].join(', ');

/**
 * Writes `<image>.masks.json`: the page-pixel rectangles of the thinking
 * indicator, every spinner, and the focused text field (its caret blinks).
 * scripts/visual-compare-prototype.mjs masks them in both images.
 */
async function writeMaskSidecar(page: Page, image: string) {
  const rects = await page.evaluate((selector) => {
    const found: Element[] = [...document.querySelectorAll(selector)];
    const active = document.activeElement;
    if (
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLInputElement &&
        !['checkbox', 'radio', 'button', 'submit'].includes(active.type))
    )
      found.push(active);
    return found.flatMap((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0
        ? [{ x: box.x, y: box.y, width: box.width, height: box.height }]
        : [];
    });
  }, animatedSelector);
  await writeFile(`${image}.masks.json`, `${JSON.stringify(rects)}\n`);
}

export async function captureBrandView(
  page: Page,
  state: string,
  { theme, viewport }: { theme: VisualTheme; viewport: BrandViewport },
  // A held fake clock cannot run axe (its timers never fire), so the
  // indicator frames run axe separately and pass `axe: false`. `axeLegacy`
  // is for the opposite shape — a capture whose scan runs while a clock
  // stepper it does not own is active (the scan inside this function is
  // concurrent with it); see runBrandAxe for the race it avoids.
  options: {
    axe?: boolean;
    keepFocus?: boolean;
    axeLegacy?: boolean;
    axeExclude?: string;
    /** Dedicated visual set (`F14-visual`); defaults to the central F4.1 set. */
    visualSet?: string;
  } = {},
) {
  const visualSet = options.visualSet ?? DEFAULT_VISUAL_SET;
  const setDirectory = visualSetDirectory(visualSet);
  const captureDirectory = captureDirectoryFor(visualSet, setDirectory);
  const id = brandViewId(state, viewport, theme);
  const index = await readIndex(visualSet);
  const view = index.views[id];
  if (!view) throw new Error(`F4.1 visual index has no entry for "${id}".`);
  const size = index.viewports[viewport];
  if (!size || view.viewport !== viewport || view.theme !== theme)
    throw new Error(`F4.1 visual index entry "${id}" does not match its id.`);

  await page.clock.setFixedTime(brandFixedTime);
  await page.setViewportSize(size);
  await applyTheme(page, theme);
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page
        .locator('img:visible')
        .evaluateAll((images) =>
          images.every(
            (image) =>
              (image as HTMLImageElement).complete &&
              (image as HTMLImageElement).naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
  await page.mouse.move(0, 0);

  if (!options.keepFocus) {
    // Park focus so no ring is captured. Only states about focus opt out
    // with keepFocus (an open menu or dialog, an edited or searched field).
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    const leak = await focusRingLeak(page);
    expect(
      leak,
      `${id} captures a focus ring on ${leak}; the state is not about focus`,
    ).toBeNull();
  }

  if (options.axe !== false)
    await runBrandAxe(page, id, {
      legacy: options.axeLegacy ?? false,
      ...(options.axeExclude ? { exclude: options.axeExclude } : {}),
    });

  // Workers do not see the CLI flag in process.argv; the config does.
  const mode = resolveVisualMode({
    approvalPath: resolve(setDirectory, 'approval.json'),
    // 'missing' is Playwright's default when the flag is absent.
    updateSnapshots: ['all', 'changed'].includes(
      test.info().config.updateSnapshots,
    ),
  });
  // A planned view (index.json `planned`) is not built yet and is never
  // captured; the slice that builds it moves it to `pending` first.
  if (isPlannedView(index, id))
    throw new Error(
      `Visual view "${id}" is planned: move it from planned to pending before capturing it.`,
    );
  // A pending view (index.json `pending`) awaits owner approval: it is
  // captured for review and listed, never compared with a golden.
  const pending = isPendingView(index, id);
  if (mode === 'capture' || pending) {
    if (pending) {
      // Listed in every mode, capture included: the merge-e2e pending gate
      // runs for dispatch runs too, and the owner's post-adjudication
      // promotion selects the real capture across shards by exactly these
      // pending.txt claims. A capture-mode run that left pending views
      // unlisted would fail the gate and could never feed a promotion.
      console.log(`visual pending owner approval: ${id}`);
      await mkdir(captureDirectory, { recursive: true });
      await appendFile(resolve(captureDirectory, 'pending.txt'), `${id}\n`);
    }
    const output = resolve(captureDirectory, view.path);
    await mkdir(resolve(output, '..'), { recursive: true });
    await page.screenshot({
      path: output,
      fullPage: false,
      caret: 'hide',
      animations: 'disabled',
      scale: 'css',
    });
    await writeMaskSidecar(page, output);
    return output;
  }

  const approval = JSON.parse(
    await readFile(resolve(setDirectory, 'approval.json'), 'utf8'),
  );
  const validationKey = `${visualSet}:${mode}:${JSON.stringify(approval)}`;
  if (!validatedSets.has(validationKey)) {
    assertApprovedVisualSet(index, approval, setDirectory, {
      requireBaselines: mode === 'compare',
      expectedViewCount: Object.entries(index.views).filter(
        ([indexedId, indexed]) =>
          indexed.path?.startsWith('review/') &&
          isPixelLocked(indexed) &&
          !isPendingView(index, indexedId) &&
          !isPlannedView(index, indexedId),
      ).length,
    });
    validatedSets.add(validationKey);
  }
  // An svg-snapshot view has no pixel golden; its caller locks the markup.
  if (!isPixelLocked(view)) return resolve(captureDirectory, view.path);
  if (mode === 'compare') {
    const retirementsPath = resolve(setDirectory, 'retirements.json');
    const retirements = existsSync(retirementsPath)
      ? JSON.parse(await readFile(retirementsPath, 'utf8'))
      : undefined;
    const artifact = assertIndexedArtifact(index, id, setDirectory, {
      mode,
      ...(retirements ? { retirements } : {}),
    });
    if (artifact === null) return resolve(captureDirectory, view.path);
  }
  await (
    page as unknown as { ensureTooltip?: () => Promise<void> }
  ).ensureTooltip?.();
  await expect(page).toHaveScreenshot(
    visualBaselineSnapshotArgs(visualSet, id),
    {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      maxDiffPixelRatio: 0.001,
    },
  );
  return resolve(setDirectory, `baseline/${id}.png`);
}

/**
 * Captures one state in light and dark at both viewports. Without hooks the
 * caller has already put the page in the state. With hooks, the theme and
 * viewport are applied first, `open` puts the page in the state with
 * user-like actions for that viewport, and `close` restores the resting page.
 */
export async function captureBrandViews(
  page: Page,
  state: string,
  hooks: {
    open?: (viewport: BrandViewport) => Promise<void>;
    /** `captured` is the path captureBrandView wrote (or compared). */
    close?: (viewport: BrandViewport, captured: string) => Promise<void>;
    /** Passed to captureBrandView; see its `axe` option. */
    axe?: boolean;
    /**
     * Passed to captureBrandView; see its `axeLegacy` option. Required when
     * the capture-time scan runs while a clock stepper is active — a stepper
     * the open hook started, or one wrapped around this whole call.
     */
    axeLegacy?: boolean;
    /** Keep focus as the state left it, for a state that is about focus. */
    keepFocus?: boolean;
    /** Exclude one named transient library subtree from this state's axe scan. */
    axeExclude?: string;
    /** Dedicated visual set (`F14-visual`); defaults to the central F4.1 set. */
    visualSet?: string;
  } = {},
) {
  for (const viewport of brandViewports)
    for (const theme of brandThemes) {
      if (hooks.open) {
        const size = (await readIndex(hooks.visualSet)).viewports[viewport];
        if (!size) throw new Error(`F4.1 visual index has no ${viewport}.`);
        await page.setViewportSize(size);
        await applyTheme(page, theme);
        await hooks.open(viewport);
      }
      const captured = await captureBrandView(
        page,
        state,
        { theme, viewport },
        {
          ...(hooks.axe === undefined ? {} : { axe: hooks.axe }),
          ...(hooks.axeLegacy ? { axeLegacy: true } : {}),
          ...(hooks.keepFocus ? { keepFocus: true } : {}),
          ...(hooks.axeExclude ? { axeExclude: hooks.axeExclude } : {}),
          ...(hooks.visualSet ? { visualSet: hooks.visualSet } : {}),
        },
      );
      await hooks.close?.(viewport, captured);
    }
}
