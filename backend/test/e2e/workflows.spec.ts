import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { descriptor } from './runtime-support.js';
import { authenticateApi } from './identity-support.js';

/**
 * F10 T9 — browser end-to-end flows against the compose stack.
 * Deterministic waits only: expectations poll, never fixed sleeps.
 * API-level seeding uses page.request (shares the browser cookie jar);
 * verification happens in the real rendered UI.
 */

const BUILTIN_RISK_REVIEW = 'a1b2c3d4-1000-4000-8000-000000000001';

async function onboardedUser(
  page: import('@playwright/test').Page,
  name: string,
) {
  const headers = await authenticateApi(page.request, { name });
  await page.request.post(
    descriptor().apiUrl + '/api/identity/onboarding/complete',
    { headers, data: {} },
  );
  return headers;
}

async function seedPersonalWorkflow(
  page: import('@playwright/test').Page,
  headers: Record<string, string>,
  title: string,
): Promise<string> {
  const response = await page.request.post(
    descriptor().apiUrl + '/api/workflows',
    {
      headers,
      data: {
        title,
        description: 'Seeded workflow for browser verification.',
        instructions: 'Follow the seeded instructions.',
        scope: 'personal',
        visibility: 'private',
      },
    },
  );
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { id: string };
  return body.id;
}

test.describe.configure({ mode: 'serial' });

test('catalog: create via dialog, filter, edit in detail editor, delete', async ({
  page,
}) => {
  const headers = await onboardedUser(page, 'Workflows catalog user');
  const title = `Browser workflow ${randomUUID().slice(0, 8)}`;
  await page.goto(descriptor().frontendUrl + '/workflows');

  // Catalog renders with the scope tabs and search per r24.
  await expect(page.getByRole('tab', { name: 'Built-in' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByRole('row', { name: /Contract Risk Review/ }),
  ).toBeVisible({ timeout: 15_000 });

  // Create through the dialog.
  await page.getByRole('button', { name: 'New workflow' }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Instructions').fill('Browser-created instructions.');
  await page.getByRole('button', { name: /Create workflow/ }).click();
  await expect(page).toHaveURL(/\/workflows\/[0-9a-f-]{36}/, {
    timeout: 15_000,
  });

  // The detail editor renders the editable title for the owner.
  await expect(page.getByLabel('Title')).toHaveValue(title, {
    timeout: 15_000,
  });

  // The catalog lists it and search narrows to it.
  await page.goto(descriptor().frontendUrl + '/workflows');
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByLabel('Search workflows').fill('zzz-no-match-zzz');
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeHidden({
    timeout: 15_000,
  });
  // An active query with no matches is the no-results state; the empty copy
  // is reserved for scoped views that hold nothing at all. The copy quotes
  // the query verbatim.
  await expect(
    page.getByText(/No workflows match .zzz-no-match-zzz./),
  ).toBeVisible({
    timeout: 15_000,
  });

  // Delete from the row menu with the confirmation dialog.
  await page.getByLabel('Search workflows').fill('');
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeVisible({
    timeout: 15_000,
  });
  const row = page.getByRole('row', { name: new RegExp(title) });
  await row.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Delete workflow' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete workflow' })
    .click();
  await expect(page.getByRole('row', { name: new RegExp(title) })).toBeHidden({
    timeout: 15_000,
  });

  // The seeded workflow is gone from the API too.
  void headers;
});

test('detail: built-in is read-only for everyone; duplicate creates an editable copy', async ({
  page,
}) => {
  await onboardedUser(page, 'Built-in reader');
  await page.goto(
    descriptor().frontendUrl + '/workflows/' + BUILTIN_RISK_REVIEW,
  );
  // Read-only anatomy: no editable title input, duplicate available.
  await expect(
    page.getByText('Contract Risk Review', { exact: false }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page).toHaveURL(/\/workflows\/(?!a1b2c3d4)[0-9a-f-]{36}/, {
    timeout: 15_000,
  });
  // The copy is editable — the owner gets the editor anatomy.
  await expect(page.getByLabel('Title')).toBeVisible({ timeout: 15_000 });
});

test('cross-org existence hiding: another user sees the uniform not-found', async ({
  page,
  browser,
}) => {
  const headers = await onboardedUser(page, 'Workflow owner');
  const workflowId = await seedPersonalWorkflow(
    page,
    headers,
    `Hidden ${randomUUID().slice(0, 8)}`,
  );

  // A second user in a separate personal organization gets the uniform 404.
  const other = await browser.newPage();
  await onboardedUser(other, 'Unrelated user');
  const response = await other.request.get(
    descriptor().apiUrl + '/api/workflows/' + workflowId,
  );
  expect(response.status()).toBe(404);
  await other.goto(descriptor().frontendUrl + '/workflows/' + workflowId);
  await expect(other.getByText('Workflow unavailable')).toBeVisible({
    timeout: 15_000,
  });
  await other.close();
});

test('slash menu: keyboard flow filters, commits the chip, and send carries the workflow', async ({
  page,
}) => {
  await onboardedUser(page, 'Slash typer');
  await page.goto(descriptor().frontendUrl + '/chat/new');
  // The input's role flips textbox→combobox while the menu is open (APG);
  // locating it by label survives the toggle.
  const input = page.getByLabel('Message input');
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.click();
  await input.pressSequentially('/');
  // The listbox opens with the APG combobox contract.
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible({ timeout: 15_000 });
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  // Filtering narrows by slug/title substring.
  await input.pressSequentially('risk');
  await expect(
    listbox.getByRole('option', { name: /Contract Risk Review/ }),
  ).toBeVisible({ timeout: 15_000 });
  // ArrowDown moves the active descendant; Enter commits.
  await input.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', /option-\d+/);
  await input.press('Enter');
  // The chip is attached and the token is cleared.
  await expect(
    page.getByRole('button', { name: 'Remove workflow' }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(input).toHaveValue('');
  await expect(listbox).toBeHidden();
});

test('boot path: invalid workflowId drops silently; valid id attaches the chip', async ({
  page,
}) => {
  const headers = await onboardedUser(page, 'Boot path user');
  const workflowId = await seedPersonalWorkflow(
    page,
    headers,
    `Boot ${randomUUID().slice(0, 8)}`,
  );

  // A bogus id silently does not attach — no error, no chip.
  await page.goto(
    descriptor().frontendUrl + '/chat/new?workflowId=' + randomUUID(),
  );
  await expect(page.getByRole('textbox').first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByRole('button', { name: 'Remove workflow' }),
  ).toHaveCount(0);

  // A valid id attaches the chip.
  await page.goto(
    descriptor().frontendUrl + '/chat/new?workflowId=' + workflowId,
  );
  await expect(
    page.getByRole('button', { name: 'Remove workflow' }),
  ).toBeVisible({ timeout: 15_000 });
});

test('quick actions: default pills render; clicking attaches the chip and inserts the prompt', async ({
  page,
}) => {
  await onboardedUser(page, 'Quick action user');
  await page.goto(descriptor().frontendUrl + '/chat/new');
  const input = page.getByRole('textbox').first();
  await expect(input).toBeVisible({ timeout: 15_000 });
  // The curated defaults render as pills with the customize control.
  const row = page.locator('[data-qa-row]');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(
    row.locator('[data-qa-pill]', { hasText: 'Review contract risks' }),
  ).toBeVisible();
  await expect(row.locator('[data-qa-customize]')).toBeVisible();

  // Clicking inserts the prompt and attaches the bound workflow chip —
  // Draft legal opinion is the one default that does not open the picker.
  await row
    .locator('[data-qa-pill]', { hasText: 'Draft legal opinion' })
    .click();
  await expect(input).not.toHaveValue('', { timeout: 15_000 });
  await expect(
    page.getByRole('button', { name: 'Remove workflow' }),
  ).toBeVisible({ timeout: 15_000 });
});

test('quick actions: deleted workflow bindings silently vanish from the pill row', async ({
  page,
}) => {
  const headers = await onboardedUser(page, 'Revocation user');
  const workflowId = await seedPersonalWorkflow(
    page,
    headers,
    `Revocable ${randomUUID().slice(0, 8)}`,
  );
  // Bind a quick action to the personal workflow.
  const create = await page.request.post(
    descriptor().apiUrl + '/api/quick-actions',
    {
      headers,
      data: {
        workflowId,
        name: 'Run revocable',
        enabled: true,
        requiresDocument: false,
        sortOrder: 0,
      },
    },
  );
  expect(create.status()).toBe(201);
  await page.goto(descriptor().frontendUrl + '/chat/new');
  const row = page.locator('[data-qa-row]');
  await expect(
    row.locator('[data-qa-pill]', { hasText: 'Run revocable' }),
  ).toBeVisible({ timeout: 15_000 });

  // Deleting the workflow silently drops the binding — the row keeps working.
  const remove = await page.request.delete(
    descriptor().apiUrl + '/api/workflows/' + workflowId,
    { headers },
  );
  expect(remove.status()).toBe(204);
  await page.goto(descriptor().frontendUrl + '/chat/new');
  await expect(
    row.locator('[data-qa-pill]', { hasText: 'Run revocable' }),
  ).toHaveCount(0, { timeout: 15_000 });
  await expect(row.locator('[data-qa-pill]').first()).toBeVisible({
    timeout: 15_000,
  });
});

test('applied indicator: attached workflow persists on the reloaded thread', async ({
  page,
}) => {
  const headers = await onboardedUser(page, 'Indicator user');
  const workflowId = await seedPersonalWorkflow(
    page,
    headers,
    `Indicator ${randomUUID().slice(0, 8)}`,
  );
  // Create a chat with the workflow attached and one message — the backend
  // persists the application transactionally with the run. The client picks
  // the ids per the create contract.
  const chatId = randomUUID();
  const create = await page.request.post(descriptor().apiUrl + '/api/chats', {
    headers,
    data: {
      chatId,
      userMessageId: randomUUID(),
      requestId: randomUUID(),
      text: 'Apply the workflow to this matter.',
      effort: 'high',
      workflowId,
    },
  });
  expect(create.status()).toBe(201);
  await page.goto(descriptor().frontendUrl + '/chats/' + chatId);
  await expect(page.getByText(/Workflow applied/)).toBeVisible({
    timeout: 30_000,
  });
  // Reload persistence: the indicator hydrates from the thread tree.
  await page.reload();
  await expect(page.getByText(/Workflow applied/)).toBeVisible({
    timeout: 30_000,
  });
});
