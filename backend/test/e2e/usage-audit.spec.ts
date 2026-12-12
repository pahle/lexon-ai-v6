// F17 — browser E2E over the real compose stack: organization usage settings,
// quota admission UX, personal activity export, and owner/admin organization
// audit. Only deterministic usage rows are seeded directly in PostgreSQL;
// every read, write, export, authorization, and rendered surface is production
// code. Waits are terminal-state expectations only.
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { authenticateApi } from './identity-support.js';
import { containerId, descriptor, docker } from './runtime-support.js';

const stack = () => descriptor();
const password = 'F17-usage-audit-42!';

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
  expect(response.status()).toBe(options.expected ?? 200);
  return response;
}

async function onboard(page: Page, name: string) {
  const email = `${randomUUID()}@example.test`;
  await authenticateApi(page.request, { name, email, password });
  expect(
    (
      await page.request.post(
        `${stack().apiUrl}/api/identity/onboarding/complete`,
        { headers: { origin: stack().frontendUrl }, data: {} },
      )
    ).status(),
  ).toBe(204);
  return email;
}

async function createAndActivateOrg(page: Page, name: string) {
  const response = await api(page, '/api/organizations', {
    data: {
      name,
      slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 8)}`,
    },
    expected: 201,
  });
  const { id } = (await response.json()) as { id: string };
  await api(page, '/api/organizations/active', {
    data: { organizationId: id },
  });
  return id;
}

async function identityIds(page: Page) {
  const response = await api(page, '/api/identity');
  const identity = (await response.json()) as {
    user: { id: string };
    organization: { id: string };
  };
  return { userId: identity.user.id, orgId: identity.organization.id };
}

async function psqlInTenant(orgId: string, userId: string, sql: string) {
  const postgresId = await containerId('postgres');
  return docker([
    'exec',
    postgresId,
    'sh',
    '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql "$@"',
    'psql',
    '-U',
    'postgres',
    '-d',
    'lexon',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    `BEGIN; SET LOCAL ROLE lexon_migrator; SELECT set_config('app.org_id','${orgId}',true),set_config('app.user_id','${userId}',true); ${sql} COMMIT;`,
  ]);
}

async function seedUsageCost(orgId: string, userId: string, cost: string) {
  await psqlInTenant(
    orgId,
    userId,
    `INSERT INTO app.usage_events(
      attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
      profile_id,estimated_input_tokens,reserved_input_tokens,reserved_output_tokens,
      estimator_version,cost_usd,outcome,settled_at)
     VALUES('${randomUUID()}','${orgId}','${userId}','${randomUUID()}','${randomUUID()}',
      'openai/test','openai','chat',1,1,1,'browser-e2e-v1',${cost}::numeric,'succeeded',now());`,
  );
}

function settings(page: Page) {
  return page.getByRole('dialog', { name: 'Settings' });
}

test('F17 browser quota budget blocks new-run admission and clearing the block re-enables the composer', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await onboard(page, 'F17 Quota Owner');
  await createAndActivateOrg(page, 'F17 quota org');
  const { orgId, userId } = await identityIds(page);

  await page.goto(`${stack().frontendUrl}/workspace?settings=usage`);
  const dialog = settings(page);
  await expect(dialog).toBeVisible();
  const limit = dialog.getByLabel('Monthly credit limit');
  await expect(limit).toBeVisible();
  await limit.fill('1');
  const firstSave = page.waitForResponse(
    (response) =>
      response.url().includes('/api/organizations/active/usage/limit') &&
      response.request().method() === 'PATCH',
  );
  await dialog.getByRole('button', { name: 'Save budget' }).click();
  expect((await firstSave).status()).toBe(200);

  await seedUsageCost(orgId, userId, '1.01');
  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByLabel('Message input');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Monthly credit limit reached' }),
  ).toBeVisible();
  await expect(composer).toBeDisabled();
  await expect(composer).toHaveAttribute(
    'placeholder',
    'New AI runs are blocked by the organization budget',
  );

  await page.getByRole('link', { name: 'Open Usage settings' }).first().click();
  await expect(page).toHaveURL(/settings=usage/);
  await expect(dialog).toBeVisible();
  await expect(limit).toBeVisible();
  await limit.fill('2');
  const secondSave = page.waitForResponse(
    (response) =>
      response.url().includes('/api/organizations/active/usage/limit') &&
      response.request().method() === 'PATCH',
  );
  await dialog.getByRole('button', { name: 'Save budget' }).click();
  expect((await secondSave).status()).toBe(200);
  await expect
    .poll(async () => composer.isEnabled(), { timeout: 10_000 })
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Monthly credit limit reached' }),
  ).toHaveCount(0);
});

test('F17 browser personal activity filters exact events and completes the asynchronous CSV export', async ({
  page,
}) => {
  test.setTimeout(110_000);
  await onboard(page, 'F17 Activity Owner');
  await createAndActivateOrg(page, 'F17 activity org');
  await api(page, '/api/organizations/active/usage/limit', {
    method: 'PATCH',
    data: { monthlyCreditLimit: '1.00' },
  });

  await page.goto(`${stack().frontendUrl}/workspace?settings=activity`);
  const dialog = settings(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Quota budget changed').first()).toBeVisible();
  await dialog
    .getByLabel('Exact event type')
    .fill('organization.quota_changed.v1');
  await expect(
    dialog.getByText('Quota budget changed', { exact: true }),
  ).toBeVisible();

  await dialog.getByRole('button', { name: 'Request CSV export' }).click();
  await expect(
    dialog.getByRole('heading', { name: /export (queued|running)/ }),
  ).toBeVisible();
  const download = dialog.getByRole('link', { name: 'Download CSV' });
  await expect(download).toBeVisible({ timeout: 75_000 });
  const href = await download.getAttribute('href');
  expect(href).toMatch(/^\/api\/audit\/exports\/[0-9a-f-]+\/download$/);
  const csv = await page.request.get(`${stack().frontendUrl}${href}`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()['content-type']).toContain('text/csv');
  const body = await csv.text();
  expect(body).toContain(
    'event_id,version,type,occurred_at,outcome,actor_user_id',
  );
  expect(body).toContain('organization.quota_changed.v1');
  expect(body).not.toContain('audit.export_requested.v1');
  expect(body).not.toContain('document text');
});

test('F17 browser organization audit resolves actors and applies the actor filter', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await onboard(page, 'F17 Audit Owner');
  await createAndActivateOrg(page, 'F17 audit org');
  await api(page, '/api/organizations/active/usage/limit', {
    method: 'PATCH',
    data: { monthlyCreditLimit: '3.25' },
  });

  await page.goto(`${stack().frontendUrl}/workspace?settings=audit`);
  const dialog = settings(page);
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText('Organization audit', { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText('Quota budget changed').first()).toBeVisible();
  await expect(dialog.getByText('F17 Audit Owner').first()).toBeVisible();

  await dialog
    .getByRole('button', { name: 'Actor filter: All actors' })
    .click();
  await dialog.getByLabel('Search actors').fill('F17 Audit');
  const option = dialog.getByRole('option', { name: /F17 Audit Owner/ });
  await expect(option).toBeVisible();
  await option.click();
  await dialog
    .getByLabel('Exact event type')
    .fill('organization.quota_changed.v1');
  await expect(
    dialog.getByText('Quota budget changed', { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText('No organization audit events match these filters.'),
  ).toHaveCount(0);
});
