import { expect, test } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import {
  brandFixedTime,
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { gotoWorkspace, prepareIdentity } from './brand-visual-world.js';
import { ayu } from './prototype-fixtures.js';
import {
  chatTree,
  chatId as fixtureChatId,
  installChatFixtures,
} from './chat-state-fixtures.js';

// F4.1 visual set, F10 composer quick-action states: the pill row at rest,
// the manage dialog, the slash menu, the attached chip, the template
// insertion (the state's historical id is chat-starter-pill — r24 renders
// the insertion mechanics, which quick actions still produce), and the
// applied-workflow indicator. Identity and workflow data are real: the
// curated defaults and synthesized built-ins are byte-deterministic.

const qaUser = async (page: Parameters<typeof prepareIdentity>[0]) => {
  const { headers } = await prepareIdentity(
    page,
    { name: ayu.name },
    ayu.jobTitle,
  );
  return headers;
};

// The input's role flips to combobox while the slash menu is open (APG);
// locating it by label survives the toggle where a textbox role would not.
const composerBox = (page: Parameters<typeof prepareIdentity>[0]) =>
  page.getByLabel('Message input');

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('quick-action composer states', async ({ page }) => {
  const headers = await qaUser(page);
  // captureBrandViews applies the theme before the open hook navigates, so
  // the page must already hold an origin: about:blank has no localStorage.
  await page.goto(descriptor().frontendUrl);

  await captureBrandViews(page, 'chat-quick-actions', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      await expect(
        page.getByRole('group', { name: 'Quick actions' }),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'quick-actions-manage', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      await expect(
        page.getByRole('group', { name: 'Quick actions' }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Customize quick actions' })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-composer-workflow-chip', {
    keepFocus: true,
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      const input = composerBox(page);
      await input.click();
      await input.pressSequentially('/');
      await expect(page.getByRole('listbox')).toBeVisible();
      await expect(page.getByRole('option').first()).toBeVisible();
      await input.press('Enter');
      await expect(
        page.getByRole('button', { name: 'Remove workflow' }),
      ).toBeVisible();
    },
  });

  // Seed one template-carrying custom action for the insertion capture.
  const clauseTemplate =
    'Check this clause for risks and missing terms: [paste clause]';
  const seeded = await page.request.post(
    `${descriptor().apiUrl}/api/quick-actions`,
    {
      headers,
      data: {
        workflowId: 'a1b2c3d4-1000-4000-8000-000000000001',
        name: 'Check a clause',
        prompt: clauseTemplate,
        requiresDocument: false,
        enabled: true,
        sortOrder: 10,
      },
    },
  );
  expect(seeded.status()).toBe(201);

  await captureBrandViews(page, 'chat-starter-pill', {
    keepFocus: true,
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      const row = page.getByRole('group', { name: 'Quick actions' });
      await expect(row).toBeVisible();
      await row
        .locator('[data-qa-pill]', { hasText: 'Check a clause' })
        .click();
      // r24's insertion mechanics: the template sits in the composer with
      // the bracketed placeholder selected.
      await expect(composerBox(page)).toHaveValue(clauseTemplate);
    },
  });
});

test('slash-menu open state', async ({ page }) => {
  // Captured inside a populated thread, not the empty workspace: the
  // centered-composer layout compresses the popup to a sliver on mobile
  // and puts axe's occlusion heuristic on the sidebar trigger — both are
  // artifacts of the empty layout, while the bottom-anchored composer is
  // the slash menu's everyday context and renders it at full height.
  await qaUser(page);
  await installChatFixtures(
    page,
    () => 'answer-complete',
    () => undefined,
  );
  // A short answer keeps the last turn's hover action row above the popup's
  // reach: the long fixture answer ends beside the composer, where the
  // composer-anchored menu legitimately overlays the row and axe's occlusion
  // heuristic cannot recognize the transient overlay for what it is.
  await page.route(
    (url) => url.pathname === `/api/chats/${fixtureChatId}`,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const tree = chatTree('answer-complete');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...tree,
          messages: tree.messages.map((message) =>
            message.role === 'assistant'
              ? {
                  ...message,
                  text: 'Yes — four conditions, detailed in the analysis.',
                }
              : message,
          ),
        }),
      });
    },
  );
  await page.goto(descriptor().frontendUrl);

  await captureBrandViews(page, 'chat-slash-menu-open', {
    keepFocus: true,
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(
        `${descriptor().frontendUrl}/chats/${fixtureChatId}`,
      );
      expect(response?.status()).toBe(200);
      await expect(page.getByText(/Pasal 1320/).first()).toBeVisible({
        timeout: 10_000,
      });
      const input = composerBox(page);
      await input.click();
      await input.pressSequentially('/');
      await expect(page.getByRole('listbox')).toBeVisible();
      // Options arrive with the asynchronous catalog fetch; capturing the
      // empty listbox is both unfaithful and an axe violation.
      await expect(page.getByRole('option').first()).toBeVisible();
    },
  });
});

test('applied-workflow indicator state', async ({ page }) => {
  await qaUser(page);
  // The indicator hydrates from the persisted thread tree. Capture it through
  // the answer-complete fixture with the application injected: a live run is
  // streaming-state, and a full-page load of an in-progress thread is outside
  // what this capture needs to prove (T9 covers the real persistence flow).
  const workflowId = 'a1b2c3d4-1000-4000-8000-000000000001';
  await installChatFixtures(
    page,
    () => 'answer-complete',
    () => undefined,
  );
  // The later route wins over the fixture's thread response.
  await page.route(
    (url) => url.pathname === `/api/chats/${fixtureChatId}`,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const tree = chatTree('answer-complete');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...tree,
          messages: tree.messages.map((message) =>
            message.role === 'assistant'
              ? {
                  ...message,
                  workflowApplied: [
                    {
                      workflowId,
                      title: 'Contract Risk Review',
                      scope: 'built_in',
                      source: 'attached',
                      operationId: null,
                    },
                  ],
                }
              : message,
          ),
        }),
      });
    },
  );
  await page.goto(descriptor().frontendUrl);

  await captureBrandViews(page, 'chat-workflow-applied', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(
        `${descriptor().frontendUrl}/chats/${fixtureChatId}`,
      );
      expect(response?.status()).toBe(200);
      await expect(page.getByText(/Workflow applied/)).toBeVisible({
        timeout: 10_000,
      });
    },
  });
});
