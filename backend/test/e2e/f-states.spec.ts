// Track C flow-4 browser proof over the real compose stack. Network failure
// is induced only by aborting the documents request; identity, matter,
// search, recovery, and rendering are all real.
import { expect, test, type Page } from '@playwright/test';
import { gotoWorkspace } from './brand-visual-world.js';
import { adilWorld, dewi, signInAs } from './matter-state-fixtures.js';
import { descriptor } from './runtime-support.js';

async function activateOrg(page: Page, orgId: string) {
  const response = await page.request.post(
    `${descriptor().apiUrl}/api/organizations/active`,
    {
      headers: { origin: descriptor().frontendUrl },
      data: { organizationId: orgId },
    },
  );
  expect(response.status()).toBe(200);
}

async function createMatter(page: Page, name: string): Promise<string> {
  const response = await page.request.post(
    `${descriptor().apiUrl}/api/projects`,
    {
      headers: { origin: descriptor().frontendUrl },
      data: { name },
    },
  );
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

test('flow 4: empty, filtered, failed, and recovered documents list', async ({
  page,
  playwright,
}) => {
  const { orgId } = await adilWorld(page, playwright);
  await signInAs(page, dewi);
  await activateOrg(page, orgId);
  await gotoWorkspace(page, 'Dewi');
  const matterId = await createMatter(page, 'Sengketa Sewa Ruko');
  const queryText = 'akta pendirian yang tidak ada';

  await page.goto(`${descriptor().frontendUrl}/matters/${matterId}`);
  await expect(
    page.getByRole('heading', { name: /^Documents(\s+\d+)?$/ }),
  ).toBeVisible();
  await expect(
    page.getByText('No documents yet', { exact: true }),
  ).toBeVisible();
  const search = page.getByLabel('Search documents');

  await search.fill(queryText);
  await expect(
    page.getByText(`No documents match “${queryText}”`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('No documents yet', { exact: true }),
  ).toBeHidden();
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(
    page.getByText('No documents yet', { exact: true }),
  ).toBeVisible();
  await expect(search).toHaveValue('');

  const documentsPattern = '**/api/projects/*/documents**';
  await page.route(documentsPattern, (route) => void route.abort());
  await search.fill(queryText);
  await expect(page.locator('[data-slot="error-state"]')).toBeVisible();
  await expect(page.getByText('We could not load documents.')).toBeVisible();
  await expect(search).toHaveValue(queryText);
  await expect(
    page.getByText('No documents yet', { exact: true }),
  ).toBeHidden();

  // A repeated offline retry returns to the same error without passing
  // through empty.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-slot="error-state"]')).toBeVisible();
  await expect(page.locator('[data-slot="empty-state"]')).toHaveCount(0);

  // Hold the recovered response long enough to prove manual retry enters the
  // canonical skeleton state rather than flashing empty or stale content.
  await page.unroute(documentsPattern);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(documentsPattern, async (route) => {
    await gate;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-slot="loading-state"]')).toBeVisible();
  expect(
    await page.locator('[data-slot="loading-state-row"]').count(),
  ).toBeGreaterThan(0);
  await expect(page.locator('[data-slot="empty-state"]')).toHaveCount(0);
  release();
  await expect(
    page.getByText(`No documents match “${queryText}”`, { exact: true }),
  ).toBeVisible();
  await expect(search).toHaveValue(queryText);
  await expect(page.locator('[data-slot="error-state"]')).toHaveCount(0);
  await page.unroute(documentsPattern);
});
