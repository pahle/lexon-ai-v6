import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { descriptor } from './runtime-support.js';
import { authenticateApi } from './identity-support.js';
import { applyTheme } from './visual-support.js';

/**
 * F foundation golden sharing flows. Identity, organizations, resources and
 * grants are real; the only scripted provider work is the one chat creation
 * needed to open the standalone-chat surface.
 */

const PASSWORD = 'F-sharing-golden-42!';
const OWNER = { name: 'Sari Wijaya', email: `${randomUUID()}@example.test` };
const DEWI = { name: 'Dewi Lestari', email: `${randomUUID()}@example.test` };
const ANDI = { name: 'Andi Pratama', email: `${randomUUID()}@example.test` };
const WORKFLOW_TITLE = 'Pemeriksaan Perjanjian Sewa';
const SKILL_NAME = 'ringkas-akta';
const SKILL_DISPLAY_NAME = 'Ringkas akta';
const REVIEW_NAME = 'Klausul Pembayaran Sewa Kantor';
const CHAT_TITLE = 'Analisis Surat Kuasa';
const CHAT_PROMPT = `Analisis Surat Kuasa ${randomUUID()}`;

type User = typeof OWNER;
type World = {
  orgA: string;
  orgB: string;
  workflowA: string;
  workflowB: string;
  skillKey: string;
  reviewId: string;
  chatId: string;
};

const stack = () => descriptor();

async function api(
  page: Page,
  path: string,
  options: { method?: string; data?: unknown; expected?: number } = {},
) {
  const response = await page.request.fetch(`${stack().apiUrl}${path}`, {
    method: options.method ?? (options.data === undefined ? 'GET' : 'POST'),
    headers: { origin: stack().frontendUrl },
    ...(options.data === undefined ? {} : { data: options.data }),
  });
  expect(response.status(), `${options.method ?? 'GET'} ${path}`).toBe(
    options.expected ?? 200,
  );
  return response;
}

async function signIn(page: Page, user: User, organizationId: string) {
  const headers = { origin: stack().frontendUrl };
  const signIn = await page.request.post(
    `${stack().apiUrl}/api/auth/sign-in/email`,
    { headers, data: { email: user.email, password: PASSWORD } },
  );
  expect(signIn.status()).toBe(200);
  const active = await page.request.post(
    `${stack().apiUrl}/api/organizations/active`,
    { headers, data: { organizationId } },
  );
  expect(active.status()).toBe(200);
}

async function activate(page: Page, organizationId: string) {
  await api(page, '/api/organizations/active', {
    data: { organizationId },
  });
}

async function createOrganization(page: Page, name: string, slug: string) {
  const created = await api(page, '/api/organizations', {
    data: { name, slug },
    expected: 201,
  });
  return ((await created.json()) as { id: string }).id;
}

async function inviteMember(
  ownerPage: Page,
  browser: Browser,
  organizationId: string,
  user: User,
) {
  const invitation = await api(
    ownerPage,
    `/api/organizations/${organizationId}/invitations`,
    { data: { email: user.email, role: 'member' }, expected: 201 },
  );
  const { id } = (await invitation.json()) as { id: string };
  const recipient = await browser.newPage();
  try {
    const headers = await authenticateApi(recipient.request, {
      name: user.name,
      email: user.email,
      password: PASSWORD,
    });
    await recipient.request.post(
      `${stack().apiUrl}/api/identity/onboarding/complete`,
      { headers, data: {} },
    );
    const accepted = await recipient.request.post(
      `${stack().apiUrl}/api/invitations/${id}/accept`,
      { headers, data: {} },
    );
    expect(accepted.status()).toBe(200);
    const active = await recipient.request.post(
      `${stack().apiUrl}/api/organizations/active`,
      { headers, data: { organizationId } },
    );
    expect(active.status()).toBe(200);
  } finally {
    await recipient.close();
  }
}

async function seedWorkflow(page: Page, title: string) {
  const created = await api(page, '/api/workflows', {
    data: {
      title,
      description: 'Golden sharing workflow.',
      instructions: 'Review the lease clauses carefully.',
      scope: 'personal',
      visibility: 'private',
    },
    expected: 201,
  });
  return ((await created.json()) as { id: string }).id;
}

async function buildWorld(page: Page, browser: Browser): Promise<World> {
  const headers = await authenticateApi(page.request, {
    name: OWNER.name,
    email: OWNER.email,
    password: PASSWORD,
  });
  await page.request.post(
    `${stack().apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  const orgA = await createOrganization(
    page,
    'Hukum Nusantara',
    `hukum-nusantara-${randomUUID().slice(0, 8)}`,
  );
  await activate(page, orgA);
  await inviteMember(page, browser, orgA, DEWI);
  await inviteMember(page, browser, orgA, ANDI);

  const workflowA = await seedWorkflow(page, WORKFLOW_TITLE);
  const skillCreated = await api(page, '/api/skills', {
    data: {
      scope: 'personal',
      visibility: 'private',
      name: SKILL_NAME,
      description: 'Summarize deeds for the golden sharing flow.',
      body: '## Instructions\n\nSummarize the deed accurately and briefly.',
    },
    expected: 201,
  });
  const skillKey = ((await skillCreated.json()) as { key: string }).key;
  const matterCreated = await api(page, '/api/projects', {
    data: { name: 'Sengketa Sewa Ruko' },
    expected: 201,
  });
  const matterId = ((await matterCreated.json()) as { id: string }).id;
  const reviewCreated = await api(page, '/api/tabular-reviews', {
    data: { name: REVIEW_NAME, matterId },
    expected: 201,
  });
  const reviewId = ((await reviewCreated.json()) as { id: string }).id;
  const chatId = randomUUID();
  await api(page, '/api/chats', {
    data: {
      chatId,
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: CHAT_PROMPT,
      effort: 'high',
    },
    expected: 201,
  });
  await api(page, `/api/chats/${chatId}`, {
    method: 'PATCH',
    data: { title: CHAT_TITLE },
    expected: 204,
  });

  const orgB = await createOrganization(
    page,
    'Pro Bono Clinic',
    `pro-bono-${randomUUID().slice(0, 8)}`,
  );
  await activate(page, orgB);
  const workflowB = await seedWorkflow(page, WORKFLOW_TITLE);
  await activate(page, orgA);
  return { orgA, orgB, workflowA, workflowB, skillKey, reviewId, chatId };
}

let worldPromise: Promise<World> | undefined;
function world(page: Page, browser: Browser) {
  worldPromise ??= buildWorld(page, browser);
  return worldPromise;
}

const skillPath = (key: string) => `/skills/${encodeURIComponent(key)}`;

async function openWorkflowDialog(page: Page, id: string) {
  await page.goto(`${stack().frontendUrl}/workflows/${id}`);
  await expect(page.getByRole('heading', { name: WORKFLOW_TITLE })).toBeVisible(
    { timeout: 15_000 },
  );
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Add people by name or email')).toBeVisible();
  return dialog;
}

async function openSkillDialog(page: Page, key: string) {
  await page.goto(`${stack().frontendUrl}${skillPath(key)}`);
  await expect(
    page.getByRole('heading', { name: SKILL_DISPLAY_NAME }),
  ).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openReviewDialog(page: Page, id: string) {
  await page.goto(`${stack().frontendUrl}/reviews/${id}`);
  await expect(page.getByRole('heading', { name: REVIEW_NAME })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openChatDialog(page: Page, id: string) {
  await page.goto(`${stack().frontendUrl}/chats/${id}`);
  await expect(
    page.getByRole('button', { name: 'Chat actions', exact: true }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole('button', { name: 'Chat actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function pickDewi(dialog: ReturnType<Page['getByRole']>) {
  await dialog.getByLabel('Add people by name or email').fill('Dewi');
  const candidate = dialog.getByRole('button', { name: /Dewi Lestari/ });
  await expect(candidate).toBeVisible({ timeout: 15_000 });
  await candidate.click();
}

async function expectSharedDewiOnce(dialog: ReturnType<Page['getByRole']>) {
  const rows = dialog
    .locator('[data-share-row]')
    .filter({ hasText: 'Dewi Lestari' });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(DEWI.email);
  await expect(
    rows.first().getByRole('button', { name: 'Remove Dewi Lestari' }),
  ).toBeVisible();
}

async function expectDialogGrammar(
  dialog: ReturnType<Page['getByRole']>,
  expected: { title: string; visibility: boolean; editorRoles: boolean },
) {
  await expect(dialog).toContainText(`Share “${expected.title}”`);
  await expect(dialog.getByLabel('Add people by name or email')).toBeVisible();
  await expect(dialog.getByText('Owner', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog).toContainText('Sharing stays inside this organization.');
  await expect(dialog.getByRole('radio', { name: 'Private' })).toHaveCount(
    expected.visibility ? 1 : 0,
  );
  if (expected.editorRoles)
    await expect(dialog).toContainText(/Editors|Viewers/);
  await expect(dialog.locator('[data-share-rows]')).toHaveCount(1);
}

async function closeDialog(page: Page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function switchOrganization(page: Page, from: string, to: string) {
  await page
    .getByRole('button', { name: new RegExp(`^Organization: ${from}`) })
    .click();
  const item = page.getByRole('menuitem', { name: to, exact: true });
  await expect(item).toBeVisible();
  const loaded = page.waitForEvent('domcontentloaded');
  await item.click();
  await loaded;
  await expect(
    page.getByRole('button', { name: new RegExp(`^Organization: ${to}`) }),
  ).toBeVisible({ timeout: 15_000 });
}

async function tabTo(
  page: Page,
  locator: ReturnType<Page['getByRole']> | import('@playwright/test').Locator,
) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (await locator.evaluate((element) => element === document.activeElement))
      return;
    await page.keyboard.press('Tab');
  }
  throw new Error('Keyboard tab order did not reach the requested control');
}

test.describe.configure({ mode: 'serial' });

test('flow 2: the four resources share one dialog grammar; narrow dark dialog passes axe', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fixture = await world(page, browser);
  await signIn(page, OWNER, fixture.orgA);
  await page.setViewportSize({ width: 390, height: 844 });

  const workflow = await openWorkflowDialog(page, fixture.workflowA);
  await expectDialogGrammar(workflow, {
    title: WORKFLOW_TITLE,
    visibility: true,
    editorRoles: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    ),
  ).toBe(true);
  await applyTheme(page, 'dark');
  const axe = await new AxeBuilder({ page })
    .include('[data-slot="dialog-content"]')
    .exclude('[data-base-ui-focus-guard]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axe.violations.filter((violation) =>
      ['serious', 'critical'].includes(violation.impact ?? ''),
    ),
  ).toEqual([]);
  await applyTheme(page, 'light');
  await closeDialog(page);
  await page.setViewportSize({ width: 1440, height: 960 });

  const skill = await openSkillDialog(page, fixture.skillKey);
  await expectDialogGrammar(skill, {
    title: SKILL_DISPLAY_NAME,
    visibility: true,
    editorRoles: true,
  });
  await expect(skill).toContainText('Editors can update this skill.');
  await closeDialog(page);

  const review = await openReviewDialog(page, fixture.reviewId);
  await expectDialogGrammar(review, {
    title: REVIEW_NAME,
    visibility: false,
    editorRoles: true,
  });
  await expect(review).toContainText('Viewers can inspect cells and citations');
  await closeDialog(page);

  const chat = await openChatDialog(page, fixture.chatId);
  await expectDialogGrammar(chat, {
    title: CHAT_TITLE,
    visibility: false,
    editorRoles: false,
  });
  await expect(chat).toContainText('read this chat');
  await closeDialog(page);
});

test('flow 1: workflow share, reopen truth, recipient access, revoke, canonical no-access', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fixture = await world(page, browser);
  await signIn(page, OWNER, fixture.orgA);
  const dialog = await openWorkflowDialog(page, fixture.workflowA);
  await pickDewi(dialog);
  const pickedRole = dialog.locator('[aria-label="Role for Dewi Lestari"]');
  await pickedRole.click();
  await page.getByRole('option', { name: 'Viewer', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expectSharedDewiOnce(dialog);
  await closeDialog(page);

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const reopened = page.getByRole('dialog');
  await expectSharedDewiOnce(reopened);
  await closeDialog(page);

  const recipient = await browser.newPage();
  try {
    await signIn(recipient, DEWI, fixture.orgA);
    await recipient.goto(
      `${stack().frontendUrl}/workflows/${fixture.workflowA}`,
    );
    await expect(
      recipient.getByRole('heading', { name: WORKFLOW_TITLE }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      recipient.locator('[data-wf-scope="personal"]').first(),
    ).toBeVisible();
    await expect(
      recipient.getByRole('button', { name: 'Share', exact: true }),
    ).toHaveCount(0);
    await expect(
      recipient.getByRole('button', { name: 'Delete', exact: true }),
    ).toHaveCount(0);
    await expect(
      recipient.getByRole('button', { name: 'Save', exact: true }),
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Share', exact: true }).click();
    const ownerDialog = page.getByRole('dialog');
    await ownerDialog
      .getByRole('button', { name: 'Remove Dewi Lestari' })
      .click();
    await expect(
      ownerDialog
        .locator('[data-share-row]')
        .filter({ hasText: 'Dewi Lestari' }),
    ).toHaveCount(0);
    await closeDialog(page);

    await recipient.reload();
    await expect(
      recipient.getByRole('heading', { name: 'Workflow unavailable' }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      recipient.getByText('You do not have access to this workflow'),
    ).toBeVisible();
    await expect(
      recipient.getByRole('link', { name: 'Back to workflows' }),
    ).toBeVisible();
  } finally {
    await recipient.close();
  }
});

test('flow 5: chat access removed while the recipient is working becomes a focused safe route', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fixture = await world(page, browser);
  await signIn(page, OWNER, fixture.orgA);
  const dialog = await openChatDialog(page, fixture.chatId);
  await pickDewi(dialog);
  await expect(
    dialog.locator('[aria-label="Role for Dewi Lestari"]'),
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expectSharedDewiOnce(dialog);
  await expect(dialog.getByText('Can view', { exact: true })).toBeVisible();
  await closeDialog(page);

  const recipient = await browser.newPage();
  try {
    await signIn(recipient, DEWI, fixture.orgA);
    await recipient.goto(`${stack().frontendUrl}/chats/${fixture.chatId}`);
    await expect(
      recipient.getByText(/Shared by Sari Wijaya · read-only/),
    ).toBeVisible({ timeout: 30_000 });

    await page
      .getByRole('button', { name: 'Chat actions', exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Share' }).click();
    const ownerDialog = page.getByRole('dialog');
    await ownerDialog
      .getByRole('button', { name: 'Remove Dewi Lestari' })
      .click();
    await expect(
      ownerDialog
        .locator('[data-share-row]')
        .filter({ hasText: 'Dewi Lestari' }),
    ).toHaveCount(0);
    await closeDialog(page);

    await recipient.reload();
    const status = recipient.locator('[data-slot="status-page"]');
    await expect(status).toBeVisible({ timeout: 15_000 });
    await expect(status.locator('h1')).toHaveCount(1);
    await expect(status.getByRole('link')).toHaveCount(1);
    await expect(recipient.getByText(CHAT_PROMPT)).toHaveCount(0);
    await expect(recipient.getByText(/Shared by Sari Wijaya/)).toHaveCount(0);
  } finally {
    await recipient.close();
  }
});

test('flow 3: tenant switching never leaks people or cached sharing rows', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fixture = await world(page, browser);
  await signIn(page, OWNER, fixture.orgA);
  let dialog = await openWorkflowDialog(page, fixture.workflowA);
  await dialog.getByLabel('Add people by name or email').fill('Dewi');
  await expect(
    dialog.getByRole('button', { name: /Dewi Lestari/ }),
  ).toBeVisible({ timeout: 15_000 });
  await closeDialog(page);

  await switchOrganization(page, 'Hukum Nusantara', 'Pro Bono Clinic');
  dialog = await openWorkflowDialog(page, fixture.workflowB);
  await dialog.getByLabel('Add people by name or email').fill('Dewi');
  await expect(dialog.getByText(/No members found for “Dewi”/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(dialog.getByText(DEWI.email)).toHaveCount(0);
  await expect(
    dialog.locator('[data-share-row]').filter({ hasText: 'Dewi Lestari' }),
  ).toHaveCount(0);
  await closeDialog(page);

  await switchOrganization(page, 'Pro Bono Clinic', 'Hukum Nusantara');
  dialog = await openWorkflowDialog(page, fixture.workflowA);
  await dialog.getByLabel('Add people by name or email').fill('Dewi');
  const candidates = dialog
    .locator('[data-member-candidate]')
    .filter({ hasText: 'Dewi Lestari' });
  await expect(candidates).toHaveCount(1, { timeout: 15_000 });
  await closeDialog(page);
});

test('flow 7: keyboard-only add, role, remove, close, and focus return', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const fixture = await world(page, browser);
  await signIn(page, OWNER, fixture.orgA);
  await page.goto(`${stack().frontendUrl}/workflows/${fixture.workflowA}`);
  const share = page.getByRole('button', { name: 'Share', exact: true });
  await expect(share).toBeVisible({ timeout: 15_000 });
  await tabTo(page, share);
  await expect(share).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('Add people by name or email');
  await expect(input).toBeFocused();
  await page.keyboard.type('Dewi');
  await expect(
    dialog
      .locator('[data-member-candidate]')
      .filter({ hasText: 'Dewi Lestari' }),
  ).toHaveCount(1, { timeout: 15_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');

  const pickedRole = dialog.locator('[aria-label="Role for Dewi Lestari"]');
  await tabTo(page, pickedRole);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'Editor' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const add = dialog.getByRole('button', { name: 'Add', exact: true });
  await tabTo(page, add);
  await page.keyboard.press('Enter');
  await expectSharedDewiOnce(dialog);

  const remove = dialog.getByRole('button', { name: 'Remove Dewi Lestari' });
  await tabTo(page, remove);
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    dialog.locator('[data-share-row]').filter({ hasText: 'Dewi Lestari' }),
  ).toHaveCount(0);
  const done = dialog.getByRole('button', { name: 'Done' });
  await tabTo(page, done);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(share).toBeFocused();
});
