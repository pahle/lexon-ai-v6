import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import {
  brandFixedTime,
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { gotoWorkspace, prepareIdentity } from './brand-visual-world.js';
import { ayu } from './prototype-fixtures.js';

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

const composerBox = (page: Parameters<typeof prepareIdentity>[0]) =>
  page.getByRole('textbox', { name: 'Message input' });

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

  await captureBrandViews(page, 'chat-slash-menu-open', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      const input = composerBox(page);
      await input.click();
      await input.pressSequentially('/');
      await expect(page.getByRole('listbox')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'chat-composer-workflow-chip', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      await gotoWorkspace(page, ayu.firstName);
      const input = composerBox(page);
      await input.click();
      await input.pressSequentially('/');
      await expect(page.getByRole('listbox')).toBeVisible();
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

test('applied-workflow indicator state', async ({ page }) => {
  const headers = await qaUser(page);
  const frontend = descriptor().frontendUrl;
  // Same origin requirement as the composer-states test above.
  await page.goto(frontend);

  const createWorkflow = await page.request.post(
    `${descriptor().apiUrl}/api/workflows`,
    {
      headers,
      data: {
        title: 'Visual indicator workflow',
        scope: 'personal',
        visibility: 'private',
        instructions: '# Checklist\n\n1. Examine each material clause.',
      },
    },
  );
  expect(createWorkflow.status()).toBe(201);
  const workflowId = (await createWorkflow.json()).id as string;

  await captureBrandViews(page, 'chat-workflow-applied', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      // One chat per variant: the backend persists the application
      // transactionally with the run when the workflow id is attached.
      const chatId = randomUUID();
      const create = await page.request.post(
        `${descriptor().apiUrl}/api/chats`,
        {
          headers,
          data: {
            chatId,
            userMessageId: randomUUID(),
            requestId: randomUUID(),
            text: 'Apply the workflow to this matter.',
            effort: 'high',
            workflowId,
          },
        },
      );
      expect(create.status()).toBe(201);
      const response = await page.goto(`${frontend}/chats/${chatId}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByText(/Workflow applied/)).toBeVisible({
        timeout: 30_000,
      });
    },
  });
});
