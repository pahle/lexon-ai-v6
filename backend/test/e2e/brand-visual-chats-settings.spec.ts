import { expect, test, type Locator, type Page } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import {
  installChatFixtures,
  installRunStreamFixture,
  fileNames,
  chatId,
  f5Chat,
} from './chat-state-fixtures.js';
import {
  runHeldClockFor,
  brandFixedTime,
  captureBrandViews,
  rethrowLiveStepperError,
  startHeldClockStepper,
  type BrandViewport,
} from './brand-visual-support.js';
import {
  chatListRequest,
  expectResting,
  gateRequests,
  installPrototypeInvitationExpiry,
  openUserMenu,
  teamWorld,
} from './brand-visual-world.js';
import { calm, openThread } from './brand-visual-chat-support.js';
import { installPrototypeSecurity } from './brand-visual-chats-settings-security.js';
import { startTeamChatStates } from './brand-visual-chats-settings-support.js';
import { answerStart } from './brand-visual-chat-support.js';
import { team, teamInvitations } from './prototype-fixtures.js';
import { installTask9MemberOrderNormalization } from './visual-support.js';
import { hideDevOverlayOnLoad } from './brand-visual-support.js';

// F4.1 visual set, chats and settings group: the Chats list, search, the
// Settings dialog sections, and the saved-profile toast.

/** The toast capture opens the Pasal 1320 thread; the chat API is mocked. */
const recentChats = async (page: Page) => {
  await installChatFixtures(
    page,
    () => 'answer-complete',
    () => undefined,
  );
  await installRunStreamFixture(page);
};

const prototypeMemoryItems = [
  {
    id: '00000000-0000-4000-8000-000000000201',
    scope: 'user' as const,
    projectId: null,
    content: 'Prefer concise answers with Indonesian legal terms in italics.',
    source: 'manual' as const,
    sourceChatId: null,
    createdAt: '2026-11-12T04:00:00.000Z',
    updatedAt: '2026-11-12T04:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000202',
    scope: 'user' as const,
    projectId: null,
    content: 'For litigation matters, always check the filing deadline first.',
    source: 'ai_proposed' as const,
    sourceChatId: chatId,
    createdAt: '2026-11-13T04:00:00.000Z',
    updatedAt: '2026-11-13T04:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000203',
    scope: 'user' as const,
    projectId: null,
    content:
      'Do not treat templates as binding precedent without checking the issuer and date.',
    source: 'manual' as const,
    sourceChatId: null,
    createdAt: '2026-11-04T04:00:00.000Z',
    updatedAt: '2026-11-04T04:00:00.000Z',
  },
];

/** Serves the r23 personal-memory fixture at the prototype clock. */
async function installPrototypeMemory(page: Page) {
  let enabled = true;
  let items = prototypeMemoryItems;
  const matcher = (url: URL) => url.pathname === '/api/memory/personal';
  const handler = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        enabled,
        items,
        count: items.length,
        limit: 100,
      }),
    });
  };
  await page.route(matcher, handler);
  return {
    setEnabled(next: boolean) {
      enabled = next;
    },
    setItems(next: typeof prototypeMemoryItems) {
      items = next;
    },
    async remove() {
      await page.unroute(matcher, handler);
    },
  };
}

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('chats empty and loading lists', async ({ page, playwright }) => {
  const stack = descriptor();
  await teamWorld(page, playwright);
  await page.clock.setFixedTime(brandFixedTime);

  await page.goto(stack.frontendUrl + '/chats');
  await expect(page.getByText('No chats yet', { exact: true })).toBeVisible();
  await expect(page.locator('main')).toHaveCount(1);
  await captureBrandViews(page, 'chats-empty');

  // The list request is held by a gated route, so the loading state stays
  // open for as long as the captures need and never depends on a timer.
  const list = await gateRequests(page, chatListRequest);
  try {
    await page.goto(stack.frontendUrl + '/chats');
    await list.started;
    await expect(
      page.getByRole('status', { name: 'Loading chats' }),
    ).toBeVisible();
    await captureBrandViews(page, 'chats-loading');
  } finally {
    await list.finish();
  }
});

test('Settings sections for the team owner', async ({ page, playwright }) => {
  test.setTimeout(430_000);
  const env = await startTeamChatStates(page, playwright);
  const { teamId } = env;
  const thread = `${env.stack.frontendUrl}/chats/${chatId}`;

  const settingsHooks = (link: string, ready: (page: Page) => Locator) => ({
    open: async (viewport: BrandViewport) => {
      // The prototype shows Settings over the Pasal 1320 thread.
      await openThread(
        page,
        env,
        'answer-complete',
        page.getByText(answerStart),
      );
      await openUserMenu(page, viewport);
      await page.getByRole('menuitem', { name: /^Settings/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      await expect(dialog).toBeVisible();
      // On mobile the sheet opens on Profile; Back shows the sections.
      if (viewport !== 'mobile' || link !== 'Profile') {
        if (viewport === 'mobile')
          await dialog
            .getByRole('button', { name: 'Back to sections' })
            .click();
        await dialog
          .getByRole('navigation', { name: 'Settings sections' })
          .getByRole('link', { name: link, exact: true })
          .click();
      }
      await expect(page).toHaveURL(
        new RegExp(`settings=${link.toLowerCase()}$`),
      );
      await expect(ready(page)).toBeVisible();
      await expect(
        page.getByRole('status', { name: 'Loading sessions' }),
      ).toHaveCount(0);
      // Settle the dialog's animations and control transitions, then wait
      // until the layout of every control has been still for 12 frames.
      await dialog.evaluate(async (element) => {
        await Promise.all(
          element
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => undefined)),
        );
        const frame = () =>
          new Promise<void>((done) => requestAnimationFrame(() => done()));
        const layout = () =>
          [element, ...element.querySelectorAll('button, [role="radio"]')]
            .map((node) => {
              const r = node.getBoundingClientRect();
              return `${r.x},${r.y},${r.width},${r.height}`;
            })
            .join('|');
        let still = 0;
        let last = layout();
        for (let tries = 0; still < 12 && tries < 300; tries++) {
          await frame();
          const next = layout();
          still = next === last ? still + 1 : 0;
          last = next;
        }
      });
    },
    close: async (viewport: BrandViewport) => {
      await page
        .getByRole('dialog', { name: 'Settings' })
        .getByRole('button', { name: 'Close settings' })
        .click();
      await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
      await expect(page).toHaveURL(thread);
      await expectResting(page, viewport);
    },
  });

  await captureBrandViews(
    page,
    'settings-profile',
    settingsHooks('Profile', (p) => p.getByLabel('Job title')),
  );
  // F4.2 revision 15: the save is rejected; the form alert sits above the
  // fields, the typed value stays, and Save stays enabled.
  let failProfileSave = false;
  await page.route(
    (url) => url.pathname === '/api/identity/profile',
    (route) =>
      failProfileSave && route.request().method() === 'PATCH'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'unavailable' }),
          })
        : route.fallback(),
  );
  const profileHooks = settingsHooks('Profile', (p) =>
    p.getByLabel('Job title'),
  );
  await captureBrandViews(page, 'settings-profile-save-failed', {
    open: async (viewport) => {
      await profileHooks.open(viewport);
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      const job = dialog.getByLabel('Job title');
      await job.fill('Partner');
      failProfileSave = true;
      const save = dialog.getByRole('button', { name: 'Save', exact: true });
      await save.click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(job).toHaveValue('Partner');
      await expect(save).toBeEnabled();
    },
    close: async (viewport) => {
      failProfileSave = false;
      await profileHooks.close(viewport);
    },
  });
  // The prototype shows System selected; the dark variant follows the
  // emulated color scheme instead of a forced Dark choice.
  const appearance = settingsHooks('Appearance', (p) =>
    p.getByRole('radio', { name: 'Dark' }),
  );
  await captureBrandViews(page, 'settings-appearance', {
    ...appearance,
    // A fresh page drops the storage guard installed by open.
    close: async (viewport: BrandViewport) => {
      await appearance.close(viewport);
      await page.reload();
      await expectResting(page, viewport);
    },
    open: async (viewport: BrandViewport) => {
      const dark = await page.evaluate(() =>
        document.documentElement.classList.contains('dark'),
      );
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await appearance.open(viewport);
      await page
        .getByRole('dialog', { name: 'Settings' })
        .getByRole('radio', { name: 'System' })
        .click({ force: true });
      await expect(page.getByRole('radio', { name: 'System' })).toBeChecked();
      // The capture helper re-applies the stored theme; keep System selected
      // by ignoring those writes, the color scheme is emulated instead.
      await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key: string, value: string) {
          if (key === 'theme') return;
          set.call(this, key, value);
        };
        const dispatch = window.dispatchEvent.bind(window);
        window.dispatchEvent = (event: Event) =>
          event instanceof StorageEvent && event.key === 'theme'
            ? true
            : dispatch(event);
      });
    },
  });
  const sessions = await installPrototypeSecurity(page);
  try {
    await captureBrandViews(
      page,
      'settings-security',
      settingsHooks('Security', (p) =>
        p.getByRole('list', { name: 'Signed-in sessions' }),
      ),
    );
  } finally {
    await sessions.remove();
  }
  const memory = await installPrototypeMemory(page);
  try {
    const populatedMemory = settingsHooks('Memory', (p) =>
      p
        .getByRole('dialog', { name: 'Settings' })
        .getByText('Syarat sah perjanjian (Pasal 1320)', { exact: true }),
    );
    await captureBrandViews(page, 'settings-memory-populated', populatedMemory);

    memory.setItems([]);
    try {
      await captureBrandViews(
        page,
        'settings-memory-empty',
        settingsHooks('Memory', (p) =>
          p.getByText('No personal memories yet', { exact: true }),
        ),
      );
    } finally {
      memory.setItems(prototypeMemoryItems);
    }

    memory.setEnabled(false);
    try {
      await captureBrandViews(
        page,
        'settings-memory-disabled',
        settingsHooks('Memory', (p) =>
          p.getByText('Personal memory is off.', { exact: false }),
        ),
      );
    } finally {
      memory.setEnabled(true);
    }

    const editMemory = settingsHooks('Memory', (p) =>
      p
        .getByRole('dialog', { name: 'Settings' })
        .getByText('Syarat sah perjanjian (Pasal 1320)', { exact: true }),
    );
    await captureBrandViews(page, 'settings-memory-edit', {
      open: async (viewport) => {
        await editMemory.open(viewport);
        const dialog = page.getByRole('dialog', { name: 'Settings' });
        await dialog
          .getByRole('button', { name: 'Edit memory' })
          .first()
          .click();
        const editor = dialog.getByRole('textbox', { name: 'Edit memory' });
        await expect(editor).toHaveValue(prototypeMemoryItems[0]!.content);
        await expect(
          dialog.getByText('62 / 500', { exact: true }),
        ).toBeVisible();
      },
      close: editMemory.close,
      keepFocus: true,
    });

    const addMemory = settingsHooks('Memory', (p) =>
      p
        .getByRole('dialog', { name: 'Settings' })
        .getByText('Syarat sah perjanjian (Pasal 1320)', { exact: true }),
    );
    const addText =
      'Prefer Indonesian for client-facing summaries unless I ask otherwise.';
    await captureBrandViews(page, 'settings-memory-add', {
      open: async (viewport) => {
        await addMemory.open(viewport);
        const dialog = page.getByRole('dialog', { name: 'Settings' });
        await dialog
          .getByRole('button', { name: 'Add memory', exact: true })
          .first()
          .click();
        const editor = dialog.getByLabel('Add a memory');
        await editor.fill(addText);
        await expect(editor).toHaveValue(addText);
        await expect(
          dialog.getByText('69 / 500', { exact: true }),
        ).toBeVisible();
      },
      close: addMemory.close,
      keepFocus: true,
    });

    const clearMemory = settingsHooks('Memory', (p) =>
      p
        .getByRole('dialog', { name: 'Settings' })
        .getByText('Syarat sah perjanjian (Pasal 1320)', { exact: true }),
    );
    await captureBrandViews(page, 'settings-memory-clear-confirm', {
      open: async (viewport) => {
        await clearMemory.open(viewport);
        const dialog = page.getByRole('dialog', { name: 'Settings' });
        await dialog.getByRole('button', { name: 'Clear all' }).click();
        const confirm = page.getByRole('alertdialog', {
          name: 'Clear all personal memories?',
        });
        await expect(confirm).toBeVisible();
        await expect(confirm).toContainText(
          'This permanently deletes all 3 personal memories.',
        );
      },
      close: async (viewport) => {
        await page
          .getByRole('alertdialog', { name: 'Clear all personal memories?' })
          .getByRole('button', { name: 'Cancel' })
          .click();
        await expect(
          page.getByRole('alertdialog', {
            name: 'Clear all personal memories?',
          }),
        ).toBeHidden();
        await clearMemory.close(viewport);
      },
    });
  } finally {
    await memory.remove();
  }
  const members = await installTask9MemberOrderNormalization(page, teamId, [
    team.members[0].email,
    team.members[1].email,
    team.members[2].email,
  ]);
  try {
    await captureBrandViews(
      page,
      'settings-members',
      settingsHooks('Members', (p) =>
        p.getByText(team.members[2].email, { exact: true }),
      ),
    );
  } finally {
    await members.remove();
  }
  // F4.2 revision 15: the members request fails; the error row replaces the
  // member rows.
  let failMembers = true;
  await page.route(
    (url) => url.pathname === `/api/organizations/${teamId}/members`,
    (route) =>
      failMembers && route.request().method() === 'GET'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'unavailable' }),
          })
        : route.fallback(),
  );
  await captureBrandViews(
    page,
    'settings-members-load-failed',
    settingsHooks('Members', (p) =>
      p.getByText('We could not load members.', { exact: true }),
    ),
  );
  failMembers = false;
  const invitations = await installPrototypeInvitationExpiry(page, teamId);
  try {
    await captureBrandViews(
      page,
      'settings-invitations',
      settingsHooks('Invitations', (p) =>
        p.getByText(teamInvitations[0].email, { exact: true }),
      ),
    );
  } finally {
    await invitations.remove();
  }
  await captureBrandViews(
    page,
    'settings-general',
    settingsHooks('General', (p) =>
      p.getByRole('heading', { name: 'General', exact: true }),
    ),
  );
});

test('toast after a saved profile', async ({ page, playwright }) => {
  const stack = descriptor();
  await teamWorld(page, playwright);
  await recentChats(page);
  // The clock is paused (not raced) so the toast cannot time out: nothing
  // advances it except the small runFor steps below.
  await page.clock.install({ time: new Date(brandFixedTime) });
  await page.goto(`${stack.frontendUrl}/chats/${chatId}?settings=profile`);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('Job title')).toHaveValue('Senior Associate');
  await dialog.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
  const save = await gateRequests(
    page,
    (url, method) =>
      url.pathname === '/api/identity/profile' &&
      (method === 'PATCH' || method === ''),
  );
  try {
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await save.started;
    // Pause 100 ms ahead of the page's own clock: the held save request is
    // in flight, and a larger jump would fire the client's request timeout.
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(new Date(now + 100));
    save.release();
    const toast = page.locator('[data-sonner-toast]');
    await expect
      .poll(async () => {
        // Teardown-safe stepping: a target dying mid-poll must surface the
        // measurement's own failure, never the clock fault (task 0c).
        await runHeldClockFor(page, 50);
        return toast.count();
      })
      .toBe(1);
    await expect(toast).toContainText('Changes saved.');
    // axe finishes its rules through zero-delay timers, so the paused clock
    // is stepped one millisecond at a time while the captures run. The fake
    // time that passes is the step count, bounded far below the 4 s toast
    // lifetime, so no real-time race is involved.
    const stepper = startHeldClockStepper(page);
    let stepperError: unknown;
    try {
      // The stepper steps throughout the captures, so every capture-time
      // axe scan is concurrent with it and runs in legacy mode (see
      // runBrandAxe in brand-visual-support.ts for the race that avoids).
      await captureBrandViews(page, 'toast-success', { axeLegacy: true });
    } finally {
      stepperError = await stepper.stop();
    }
    rethrowLiveStepperError(page, stepperError);
    expect(
      stepper.steps(),
      'fake milliseconds advanced during the captures',
    ).toBeLessThan(3000);
    await expect(toast).toContainText('Changes saved.');
  } finally {
    await save.finish();
  }
});

test('Chats history, search with highlights, and no results', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const env = await startTeamChatStates(page, playwright);
  const openChats = async (state: string) => {
    env.state = state;
    await page.clock.setFixedTime(brandFixedTime);
    await page.goto(`${env.stack.frontendUrl}/chats`);
    await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
    await expect(page.locator('main')).toHaveCount(1);
  };
  const search = async (query: string) => {
    const box = page.getByRole('textbox', { name: 'Search chats' });
    await box.fill(query);
    await box.press('Enter');
  };

  await captureBrandViews(page, 'chats-history', {
    open: async () => {
      await openChats('chats-history');
      for (const title of [fileNames.newChat, fileNames.data])
        await expect(
          page.locator('#main').getByText(title, { exact: true }).first(),
        ).toBeVisible();
    },
  });

  // F5 revision 17: the first chat's run waits on the user, so the row
  // carries the "Waiting for you" pill next to its time and the Recent row
  // the primary dot.
  await captureBrandViews(page, 'chats-waiting', {
    open: async () => {
      await openChats('chats-waiting');
      const main = page.locator('#main');
      await expect(
        main.getByText('Waiting for you', { exact: true }),
      ).toBeVisible();
      await expect(
        main.getByText(f5Chat.ask.title, { exact: true }).first(),
      ).toBeVisible();
    },
  });

  // F4.2 revision 15: the chat list request fails, so the error row replaces
  // the list (and Recent in the sidebar shows its own failure line).
  await page.route(
    (url) => chatListRequest(url, 'GET'),
    (route) =>
      env.state === 'chats-load-failed' && route.request().method() === 'GET'
        ? route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'unavailable' }),
          })
        : route.fallback(),
  );
  await captureBrandViews(page, 'chats-load-failed', {
    open: async () => {
      env.state = 'chats-load-failed';
      await page.clock.setFixedTime(brandFixedTime);
      await page.goto(`${env.stack.frontendUrl}/chats`);
      await expect(page.getByRole('heading', { name: 'Chats' })).toBeVisible();
      await expect(
        page.locator('#main').getByText('We could not load your chats.'),
      ).toBeVisible();
      await expect(page.locator('main')).toHaveCount(1);
    },
  });

  await captureBrandViews(page, 'chats-search', {
    keepFocus: true,
    open: async () => {
      await openChats('chats-search');
      await search('wanprestasi');
      await expect(page.getByText('3 chats', { exact: true })).toBeVisible();
      await expect(page.locator('#main mark').first()).toBeVisible();
      await calm(page);
    },
  });

  await captureBrandViews(page, 'chats-no-results', {
    keepFocus: true,
    open: async () => {
      await openChats('chats-no-results');
      await search('hak tanggungan');
      await expect(
        page.getByText('No chats match “hak tanggungan”', { exact: true }),
      ).toBeVisible();
      await calm(page);
    },
  });
});

// Indicator frames. The thinking indicator is driven by the page clock, so
// these captures alone run with motion allowed. The seed is made deterministic
// without a product hook: an init script makes the one-word request the
// indicator uses for its default seed return a fixed value, and the clock is
// installed, paused before the run starts, and advanced with runFor().

// The capture times and the seed live in one fixture (read by path from the
// frontend test fixtures; the boundary lint forbids a frontend test from
// importing docs/) that a frontend unit
// test (frontend/test/indicator-capture-times.spec.tsx) checks against the
// real createTimeline(createSeededRandom(seed)), because the backend does not
// import the frontend (LEXON-02 section 3.4). indicator-mark is the start of
