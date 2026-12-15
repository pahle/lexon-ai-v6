import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const e2eDirectory = resolve(root, 'backend/test/e2e');
const support = readFileSync(
  resolve(e2eDirectory, 'brand-visual-support.ts'),
  'utf8',
);
const specs = readdirSync(e2eDirectory)
  .filter((name) => /^brand-visual-.+\.spec\.ts$/.test(name))
  .toSorted()
  .map((name) => ({
    name,
    source: readFileSync(resolve(e2eDirectory, name), 'utf8'),
  }));

test('the capture helper runs axe in both themes and fails on any violation', () => {
  assert.match(support, /brandThemes[^=]*=\s*\['light', 'dark'\]/);
  assert.match(support, /for \(const theme of brandThemes\)/);
  assert.match(support, /for \(const viewport of brandViewports\)/);
  for (const tag of ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    assert.ok(support.includes(`'${tag}'`), `axe uses the ${tag} tag`);
  // captureBrandView runs axe unless a caller opts out with axe: false, and
  // threads the caller's legacy opt-in (see the legacy-mode test below).
  assert.match(
    support,
    /if \(options\.axe !== false\)\s+await runBrandAxe\(page, id, \{\s+legacy: options\.axeLegacy \?\? false,\s+\.\.\.\(options\.axeExclude \? \{ exclude: options\.axeExclude \} : \{\}\),\s+\}\);/,
  );
  // A violation fails the test: the list must equal [] under expect().
  const run = /export async function runBrandAxe[\s\S]*?\n\}\n/.exec(support);
  assert.ok(run, 'runBrandAxe exists');
  assert.match(run[0], /\.withTags\(brandAxeTags\)/);
  assert.match(run[0], /\.analyze\(\)/);
  assert.match(run[0], /\.toEqual\(\[\]\)/);
});

// axeExclude is deliberately narrow infrastructure adjudication, not a
// product-scan waiver: the only sanctioned use is Base UI's internal focus
// guard sentinels (axe-core #4832 false-positive class), never product
// elements. Any new use must be justified here before it can land.
test('axe exclusions are limited to the Base UI focus-guard sentinel', () => {
  for (const { name, source } of specs)
    for (const match of source.matchAll(/axeExclude:\s*'([^']+)'/g))
      assert.equal(
        match[1],
        '[data-base-ui-focus-guard]',
        `${name} excludes ${match[1]} from axe; only the Base UI focus-guard sentinel exclusion is sanctioned`,
      );
});

// Non-legacy axe finishes every scan through axe.finishRun() in a temporary
// blank page of the same browser context. A held-clock stepper's runFor
// calls fan out to every page of the context — the temporary page included —
// and when the temporary page closes while a runFor is in flight, the runFor
// rejects with "Target page, context or browser has been closed" and the
// stepper fails the test spuriously. Legacy mode runs axe inside the scanned
// page itself, so no temporary page ever exists; every scan that runs while
// a stepper (or a paused clock it feeds) is active must use it.
test('the held-clock scan and every stepper-active capture use legacy axe', () => {
  // runBrandAxe takes the opt-in and applies it to the builder.
  const run = /export async function runBrandAxe[\s\S]*?\n\}\n/.exec(support);
  assert.ok(run, 'runBrandAxe exists');
  assert.match(
    run[0],
    /options: \{ legacy\?: boolean; exclude\?: string \} = \{\}/,
  );
  assert.match(
    run[0],
    /if \(options\.legacy\) builder = builder\.setLegacyMode\(true\)/,
  );
  // runBrandAxeOnHeldClock always scans while its own stepper steps.
  const held =
    /export async function runBrandAxeOnHeldClock[\s\S]*?\n\}\n/.exec(support);
  assert.ok(held, 'runBrandAxeOnHeldClock exists');
  assert.match(held[0], /runBrandAxe\(page, id, \{ legacy: true \}\)/);
  // captureBrandView and captureBrandViews accept and thread the opt-in.
  assert.match(support, /axeLegacy\?: boolean/);

  // The captures whose axe scan runs while a stepper is active:
  // - chat-copied and chat-feedback hold the fake clock with a running
  //   stepper from clock.hold() in the open hook to clock.release() in the
  //   close hook, so the capture-time scan inside captureBrandView is
  //   concurrent with it;
  // - toast-success wraps the whole captureBrandViews call in a stepper.
  for (const [file, states] of [
    ['brand-visual-chat.spec.ts', ['chat-copied', 'chat-feedback']],
    ['brand-visual-chats-settings.spec.ts', ['toast-success']],
  ]) {
    const source = specs.find((spec) => spec.name === file)?.source;
    assert.ok(source, `${file} exists`);
    for (const state of states) {
      const call = source.split(
        new RegExp(`(?=captureBrandViews\\(\\s*page,\\s*'${state}')`),
      )[1];
      assert.ok(call, `${file} captures ${state}`);
      const options = call.split(/\bopen:|\bclose:/)[0];
      assert.match(
        options,
        /\baxeLegacy:\s*true/,
        `${file}: ${state} scans while a clock stepper is active — pass axeLegacy: true so the scan runs in legacy mode and no finishRun temp page can race the stepper`,
      );
    }
  }
});

test('no brand-visual spec captures a view without the shared helper', () => {
  for (const { name, source } of specs)
    assert.doesNotMatch(
      source,
      /\bcaptureBrandView\(/,
      `${name} calls captureBrandView directly`,
    );
});

test('every capture that skips axe runs axe itself on the same ids', () => {
  const skipped = [];
  for (const { name, source } of specs) {
    const calls = source.split(/(?=captureBrandViews\()/).slice(1);
    for (const call of calls) {
      const state = /^captureBrandViews\(\s*page,\s*'([a-z0-9-]+)'/.exec(
        call,
      )?.[1];
      assert.ok(state, `${name} names the state of every capture`);
      // Only the options object of this call, up to its first hook.
      const options = call.split(/\bopen:|\bclose:/)[0];
      if (/\baxe:\s*false/.test(options)) skipped.push({ name, state, source });
    }
  }
  assert.ok(skipped.length > 0, 'the held indicator frames opt out of axe');
  for (const { name, state, source } of skipped) {
    const own = new RegExp(
      `(runBrandAxe|runBrandAxeOnHeldClock)\\(\\s*page,\\s*brandViewId\\(\\s*'${state}'`,
    );
    assert.match(
      source,
      own,
      `${name}: ${state} opts out of axe (axe: false) but never runs it itself; use runBrandAxeOnHeldClock in its close hook`,
    );
  }
});
