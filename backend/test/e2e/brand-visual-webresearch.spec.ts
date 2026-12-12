// F11 T10 visual captures for the STOP(d) review packet: the eight approved
// r25 states driven through the real application — pill surfaces hydrate from
// the canonical tree's webActivity rows (the same path a reload takes), the
// settings section renders against the real feature-settings API. Capture ids
// match the visual-index registrations exactly.
import { expect, test, type Page } from '@playwright/test';
import {
  captureBrandViews,
  type BrandViewport,
} from './brand-visual-support.js';
import { expectResting, openUserMenu } from './brand-visual-world.js';
import { answerStart, calm, openThread } from './brand-visual-chat-support.js';
import { startTeamChatStates } from './brand-visual-chats-settings-support.js';
test('web research pill states and settings features captures', async ({
  page,
  playwright,
}) => {
  test.setTimeout(420_000);
  const env = await startTeamChatStates(page, playwright);
  const queryShown = page.getByText(/PP 71\/2019 personal data protection/);
  const answerShown = page.getByText(
    /I checked the public regulation databases first/,
  );
  // The search captures open the fixture thread in each state. The expanded
  // variant clicks the pill open after the done state settles — the detail
  // region carries the sources as outbound links.
  // In-flight states drive the real live-run render path: capture_state
  // selects the scripted snapshot stream (started/done data frames — the
  // same frames production publishes), so the pill shimmer is production
  // truth. Settled states hydrate webActivity from the canonical tree.
  const openWebState =
    (state: string, ready: ReturnType<Page['getByText']>) => async () => {
      const streaming =
        state === 'web-search-running' || state === 'web-page-reading';
      await openThread(
        page,
        env,
        state,
        ready,
        streaming ? `?capture_state=${state}` : '',
      );
      await calm(page);
    };
  await captureBrandViews(page, 'chat-web-search-running', {
    open: openWebState('web-search-running', queryShown),
  });
  await captureBrandViews(page, 'chat-web-search-activity', {
    open: openWebState('web-search-activity', answerShown),
  });
  await captureBrandViews(page, 'chat-web-search-expanded', {
    open: async () => {
      await openWebState('web-search-expanded', answerShown)();
      // The pill row IS the disclosure button — click it directly; the
      // done pill rests collapsed.
      const pill = page.locator('[data-web-search-activity]');
      await expect(pill).toBeVisible();
      if ((await pill.getAttribute('aria-expanded')) !== 'true')
        await pill.click();
      await expect(page.locator('[data-web-search-detail]')).toBeVisible();
      await calm(page);
    },
  });
  await captureBrandViews(page, 'chat-web-search-error', {
    open: openWebState(
      'web-search-error',
      page.getByText(/Web research is unavailable right now/),
    ),
  });
  await captureBrandViews(page, 'chat-web-page-reading', {
    open: openWebState(
      'web-page-reading',
      page.getByText(/Reading peraturan\.bpk\.go\.id/),
    ),
  });
  await captureBrandViews(page, 'chat-web-page-read', {
    open: openWebState(
      'web-page-read',
      page.getByText(
        /The search points at the official text on the BPK database/,
      ),
    ),
  });
  // Settings → Features captures: the section renders against the real
  // feature-settings API. Off is the natural default; the on capture clicks
  // the toggle (a real write), so it runs after the off capture.
  const openFeatures = async (viewport: BrandViewport) => {
    await openThread(page, env, 'answer-complete', page.getByText(answerStart));
    await openUserMenu(page, viewport);
    await page.getByRole('menuitem', { name: /^Settings/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    if (viewport === 'mobile')
      await dialog.getByRole('button', { name: 'Back to sections' }).click();
    await dialog
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('link', { name: 'Features', exact: true })
      .click();
    await expect(page).toHaveURL(/settings=features$/);
    await expect(dialog.locator('[data-feature-settings]')).toBeVisible();
    await calm(page);
  };
  const closeSettings = async (viewport: BrandViewport) => {
    await page
      .getByRole('dialog', { name: 'Settings' })
      .getByRole('button', { name: 'Close settings' })
      .click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
    await expectResting(page, viewport);
  };
  await captureBrandViews(page, 'settings-features-off', {
    open: openFeatures,
    close: closeSettings,
  });
  await captureBrandViews(page, 'settings-features', {
    open: async (viewport) => {
      await openFeatures(viewport);
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      const toggle = dialog
        .locator('[data-feature-settings]')
        .getByRole('switch');
      // Idempotent across viewports and themes: only click when off.
      if ((await toggle.getAttribute('aria-checked')) !== 'true') {
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'true', {
          timeout: 10000,
        });
      }
      await calm(page);
    },
    close: async (viewport) => {
      // Restore the off state so later runs and the world stay clean.
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      const toggle = dialog
        .locator('[data-feature-settings]')
        .getByRole('switch');
      if ((await toggle.getAttribute('aria-checked')) === 'true') {
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-checked', 'false', {
          timeout: 10000,
        });
      }
      await closeSettings(viewport);
    },
  });
});
