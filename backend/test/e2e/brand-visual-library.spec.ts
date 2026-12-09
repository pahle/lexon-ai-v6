// F7.2 task 13 — the r21 library browse capture states. Real auth/org/shell;
// deterministic library payloads by route interception (the library stores
// real documents whose processing is transient, so captures must drive the
// tree by fixture exactly like the documents set). Content mirrors the r21
// prototype fixtures.
import { expect, test } from '@playwright/test';
import { captureBrandViews } from './brand-visual-support.js';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import {
  adilWorld,
  dewi,
  installAdilMemberCount,
  installMatterFixtures,
  matterList,
  signInAs,
} from './matter-state-fixtures.js';
import { F, installLibraryFixtures } from './brand-visual-library-support.js';

const stack = () => descriptor();
const libraryUrl = (path: string) => `${stack().frontendUrl}${path}`;

/** Bounded per-viewport row locator: `tr` on desktop, list items on mobile. */
function rowWithText(
  page: import('@playwright/test').Page,
  viewport: string,
  text: string,
) {
  return viewport === 'mobile'
    ? page.locator('[data-slot="data-mobile-row"]', { hasText: text })
    : page.locator('tr', { hasText: text });
}

test.describe('brand visual library captures', () => {
  test('captures the r21 library browse states', async ({
    page,
    playwright,
  }, testInfo) => {
    testInfo.setTimeout(8 * 60_000);
    await adilWorld(page, playwright);
    await signInAs(page, dewi);
    await installAdilMemberCount(page);
    await installMatterFixtures(page, () => 'matters-list', {
      items: () => matterList('owner'),
    });
    await installLibraryFixtures(page);
    await gotoWorkspace(page, 'Dewi');

    const openLibrary = async (path: string, waitFor: string) => {
      const response = await page.goto(libraryUrl(path));
      expect(response?.status()).toBe(200);
      await expect(page.getByText(waitFor).first()).toBeVisible({
        timeout: 15_000,
      });
    };

    await captureBrandViews(page, 'library-files', {
      open: async () => {
        // r21 library-files: the personal Files root — the scope switcher,
        // breadcrumbs, three folders, and four document rows.
        await openLibrary(
          '/library/personal/files',
          'Putusan PN Jakarta Pusat 2019.pdf',
        );
        await expect(page.getByText('Precedents').first()).toBeVisible();
        await expect(
          page.getByText('Analisis perjanjian franchise.docx'),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'New folder' }),
        ).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-templates', {
      open: async () => {
        await openLibrary(
          '/library/personal/templates',
          'Template Perjanjian Sewa.docx',
        );
        await expect(
          page.getByText('Template NDA timbal balik.docx'),
        ).toBeVisible();
        await expect(page.getByText('Contracts').first()).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-firm-files', {
      open: async (viewport) => {
        await openLibrary(
          '/library/firm/files',
          'Klausul standar wanprestasi.docx',
        );
        await expect(
          page.getByText('Standard contracts').first(),
        ).toBeVisible();
        // The uploaded-by column exists on the desktop table only; mobile
        // rows render name and meta, exactly like the documents card.
        if (viewport !== 'mobile')
          await expect(page.getByText('Rina Kusuma').first()).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-folder', {
      open: async () => {
        // Inside Precedents/Termination: the breadcrumb chain and the
        // nested folders r21 draws.
        await openLibrary(
          `/library/personal/files?folder=${F.termination}`,
          'Putusan PTUN 2021.pdf',
        );
        await expect(page.getByText('Supreme court').first()).toBeVisible();
        await expect(
          page.locator('[aria-current="page"]', { hasText: 'Termination' }),
        ).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-folder-empty', {
      open: async () => {
        await openLibrary(
          `/library/personal/files?folder=${F.arbitration}`,
          'This folder is empty',
        );
      },
    });

    await captureBrandViews(page, 'library-folder-create', {
      open: async () => {
        await openLibrary(
          '/library/personal/files',
          'Putusan PN Jakarta Pusat 2019.pdf',
        );
        await page
          .getByRole('button', { name: 'New folder' })
          .first()
          .click({ timeout: 15_000 });
        // The inline editor row — focused, with the caret in the empty
        // name field — is the state itself, so focus must survive the shot.
        await expect(
          page.getByRole('textbox', { name: 'Folder name' }),
        ).toBeVisible({ timeout: 15_000 });
      },
      keepFocus: true,
    });

    await captureBrandViews(page, 'library-folder-rename', {
      open: async (viewport) => {
        await openLibrary(
          '/library/personal/files',
          'Putusan PN Jakarta Pusat 2019.pdf',
        );
        await rowWithText(page, viewport, 'Precedents')
          .first()
          .getByRole('button', { name: 'Actions for Precedents' })
          .click({ timeout: 15_000 });
        await page
          .getByRole('menuitem', { name: 'Rename folder' })
          .click({ timeout: 15_000 });
        const input = page.getByRole('textbox', { name: 'Folder name' });
        await expect(input).toBeVisible({ timeout: 15_000 });
        await expect(input).toHaveValue('Precedents');
      },
      keepFocus: true,
    });

    await captureBrandViews(page, 'library-presets', {
      open: async () => {
        // The preset catalog is real: the backend ships the static manifest,
        // and this fresh organization has imported nothing yet.
        await openLibrary(
          '/library/personal/templates?catalog=presets',
          'Surat Kuasa Template',
        );
        await expect(
          page.getByText('Perjanjian Kerahasiaan Template'),
        ).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-search', {
      open: async () => {
        await openLibrary(
          '/library/personal/files?query=perjanjian',
          'Perjanjian kerja sama vendor.docx',
        );
        await expect(
          page.getByText('Flat results across all folders.'),
        ).toBeVisible();
        await expect(
          page.getByText('Perjanjian sewa ruko — notes.docx'),
        ).toBeVisible();
      },
    });
  });
});
