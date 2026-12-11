import { expect, test } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import {
  brandFixedTime,
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { prepareIdentity, teamWorld } from './brand-visual-world.js';
import { ayu } from './prototype-fixtures.js';

// F4.1 visual set, F10 workflows group: the six approved prototype-r24 states
// of the workflows surface (spec §7/§11). Identity is real; workflow data is
// the deterministic curated built-in set plus API-seeded personal rows, so
// every capture is byte-stable across runs.

const BUILTIN_RISK_REVIEW = 'a1b2c3d4-1000-4000-8000-000000000001';

/** Signs up and onboards a fresh user in their personal org; returns the API
 * headers for seeding. */
const workflowUser = async (page: Parameters<typeof prepareIdentity>[0]) => {
  const { headers } = await prepareIdentity(
    page,
    { name: ayu.name },
    ayu.jobTitle,
  );
  return headers;
};

/** Seeds one personal workflow and returns its id. */
const seedPersonal = async (
  page: Parameters<typeof prepareIdentity>[0],
  headers: Record<string, string>,
  title: string,
) => {
  const create = await page.request.post(
    `${descriptor().apiUrl}/api/workflows`,
    {
      headers,
      data: {
        title,
        scope: 'personal',
        visibility: 'private',
        instructions: '# Review checklist\n\n1. Examine each material clause.',
      },
    },
  );
  expect(create.status()).toBe(201);
  return (await create.json()).id as string;
};

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('workflow catalog and detail states', async ({ page }) => {
  const headers = await workflowUser(page);
  const frontend = descriptor().frontendUrl;
  // captureBrandViews applies the theme before the open hook navigates, so
  // the page must already hold an origin: about:blank has no localStorage.
  await page.goto(frontend);

  const openCatalogPopulated = async () => {
    await page.clock.setFixedTime(brandFixedTime);
    const response = await page.goto(`${frontend}/workflows`);
    expect(response?.status()).toBe(200);
    // Desktop renders a table row, mobile a list item: assert the title text.
    await expect(page.getByText('Contract Risk Review').first()).toBeVisible();
  };
  // The empty capture precedes seeding: the Personal scope tab of a fresh
  // account holds no rows yet.
  await captureBrandViews(page, 'workflows-catalog-empty', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(`${frontend}/workflows`);
      expect(response?.status()).toBe(200);
      await page.getByRole('tab', { name: 'Personal' }).click();
      await expect(page.getByText('No workflows here yet')).toBeVisible();
    },
  });

  await captureBrandViews(page, 'workflows-catalog-populated', {
    open: openCatalogPopulated,
  });

  const personalId = await seedPersonal(
    page,
    headers,
    'Lease review checklist',
  );

  await captureBrandViews(page, 'workflow-new', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(`${frontend}/workflows`);
      expect(response?.status()).toBe(200);
      await page.getByRole('button', { name: 'New workflow' }).click();
      await expect(
        page.getByRole('dialog').getByText('New workflow'),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'workflow-detail-readonly', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(
        `${frontend}/workflows/${BUILTIN_RISK_REVIEW}`,
      );
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: 'Contract Risk Review' }),
      ).toBeVisible();
    },
  });

  await captureBrandViews(page, 'workflow-detail-editor', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(`${frontend}/workflows/${personalId}`);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole('heading', { name: 'Lease review checklist' }),
      ).toBeVisible();
    },
  });
});
test('workflow share dialog state', async ({ page, playwright }) => {
  const { teamId } = await teamWorld(page, playwright);
  const frontend = descriptor().frontendUrl;
  // teamWorld signs the owner in and sharedWorld restores those cookies
  // into this context — the session is already authenticated. A second
  // authenticateApi sign-up would duplicate-register the owner address,
  // which better-auth answers silently with no verification mail.
  const headers = { origin: frontend };
  expect(
    (
      await page.request.post(
        `${descriptor().apiUrl}/api/organizations/active`,
        { headers, data: { organizationId: teamId } },
      )
    ).status(),
  ).toBe(200);
  const create = await page.request.post(
    `${descriptor().apiUrl}/api/workflows`,
    {
      headers,
      data: {
        title: 'PKWT Review — firm positions',
        scope: 'organization',
        visibility: 'organization',
        instructions: '# PKWT review\n\n1. Examine each material clause.',
      },
    },
  );
  expect(create.status()).toBe(201);
  const workflowId = (await create.json()).id as string;
  // The share capture needs no personal-empty ordering: the dialog is a
  // detail-page overlay.
  await page.goto(frontend);
  await captureBrandViews(page, 'workflow-share-dialog', {
    open: async () => {
      await page.clock.setFixedTime(brandFixedTime);
      const response = await page.goto(`${frontend}/workflows/${workflowId}`);
      expect(response?.status()).toBe(200);
      await page.getByRole('button', { name: 'Share', exact: true }).click();
      await expect(
        page
          .getByRole('dialog')
          .getByText('Share “PKWT Review — firm positions”'),
      ).toBeVisible();
    },
  });
});
