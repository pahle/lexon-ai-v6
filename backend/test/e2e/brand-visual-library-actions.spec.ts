// F7.2 task 13 — the r21 library action capture states: dialogs, selection,
// drag-and-drop, the depth refusal, and the matter documents card with
// folders. Same fixture discipline as the browse captures.
import { expect, test, type Page } from '@playwright/test';
import {
  captureBrandViews,
  runBrandAxeExcept,
} from './brand-visual-support.js';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import {
  adilWorld,
  dewi,
  installAdilMemberCount,
  installMatterFixtures,
  matterList,
  signInAs,
  sinarId,
} from './matter-state-fixtures.js';
import {
  DEEP_NAMES,
  F,
  installLibraryFixtures,
  installMatterFolderFixtures,
} from './brand-visual-library-support.js';

const stack = () => descriptor();
const libraryUrl = (path: string) => `${stack().frontendUrl}${path}`;

function rowWithText(page: Page, viewport: string, text: string) {
  return viewport === 'mobile'
    ? page.locator('[data-slot="data-mobile-row"]', { hasText: text })
    : page.locator('tr', { hasText: text });
}

test.describe('brand visual library action captures', () => {
  test('captures the r21 library action states', async ({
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
    // Registered after the matter fixtures so the folder-tree route wins for
    // the matter documents card and the copy dialog's target picker.
    await installMatterFolderFixtures(page);
    // Folder creation always refuses with the depth error in this spec: the
    // only creation the scenarios perform is the depth-refused one.
    await installLibraryFixtures(page, { folderCreateError: () => true });
    await gotoWorkspace(page, 'Dewi');

    const openFiles = async (path = '/library/personal/files') => {
      const response = await page.goto(libraryUrl(path));
      expect(response?.status()).toBe(200);
      await expect(
        page.getByText('Putusan PN Jakarta Pusat 2019.pdf').first(),
      ).toBeVisible({ timeout: 15_000 });
    };

    await captureBrandViews(page, 'library-folder-delete', {
      open: async (viewport) => {
        await openFiles();
        await rowWithText(page, viewport, 'Precedents')
          .first()
          .getByRole('button', { name: 'Actions for Precedents' })
          .click({ timeout: 15_000 });
        await page
          .getByRole('menuitem', { name: 'Delete folder' })
          .click({ timeout: 15_000 });
        const dialog = page.getByRole('alertdialog');
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        // r21's impact line: fresh counts from the delete-counts fixture.
        await expect(dialog).toContainText('3 folders, 17 documents');
        await expect(dialog).toContainText('permanently deleted');
      },
      close: async () => {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
      },
    });

    const selectRows = async (labels: string[]) => {
      for (const label of labels) {
        await page
          .getByRole('checkbox', { name: label })
          .first()
          .click({ timeout: 15_000 });
      }
    };

    await captureBrandViews(page, 'library-move-dialog', {
      open: async () => {
        await openFiles();
        await selectRows([
          'Select folder Research notes',
          'Select Analisis perjanjian franchise.docx',
        ]);
        await page
          .getByRole('button', { name: 'Move to…' })
          .click({ timeout: 15_000 });
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        // The folder picker lists the root level; rows expand on demand.
        await expect(
          dialog.locator('[data-folder-picker-row]').first(),
        ).toBeVisible({ timeout: 15_000 });
      },
      close: async () => {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      },
    });

    await captureBrandViews(page, 'library-copy-matter', {
      open: async () => {
        await openFiles();
        await selectRows(['Select Analisis perjanjian franchise.docx']);
        await page
          .getByRole('button', { name: 'Copy to matter' })
          .click({ timeout: 15_000 });
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        await expect(dialog).toContainText('Copy 1 document to a matter');
        // Choose the first matter so the target folder tree loads — r21
        // frames the dialog with both columns populated.
        await dialog.locator('[data-copy-matter-row]').first().click({
          timeout: 15_000,
        });
        await expect(
          dialog.locator('[data-copy-folder-row]').first(),
        ).toBeVisible({ timeout: 15_000 });
      },
      close: async () => {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      },
    });

    await captureBrandViews(page, 'library-bulk-selected', {
      open: async () => {
        await openFiles();
        await selectRows([
          'Select folder Precedents',
          'Select Putusan PN Jakarta Pusat 2019.pdf',
          'Select Analisis perjanjian franchise.docx',
        ]);
        // The floating action bar frames the selection count and actions.
        await expect(
          page.getByRole('button', { name: 'Move to…' }),
        ).toBeVisible({ timeout: 15_000 });
        await expect(
          page.getByRole('button', { name: 'Copy to matter' }),
        ).toBeVisible();
      },
    });

    await captureBrandViews(page, 'library-drag', {
      open: async () => {
        await openFiles();
        // Native HTML5 drag-and-drop cannot be driven by trusted input in
        // Chromium; dispatch the honest event sequence instead. React's
        // handlers run, the dragged row dims, the drop target highlights,
        // and the "release to move" pill appears — exactly what a real drag
        // renders mid-flight.
        const dragged = await page.evaluate(
          ([sourceId, targetId]) => {
            const source = document.querySelector(
              `[data-row-id="${sourceId}"]`,
            );
            const target = document.querySelector(
              `[data-row-id="${targetId}"]`,
            );
            if (!source || !target) return 'rows missing';
            const dataTransfer = new DataTransfer();
            source.dispatchEvent(
              new DragEvent('dragstart', { bubbles: true, dataTransfer }),
            );
            target.dispatchEvent(
              new DragEvent('dragenter', { bubbles: true, dataTransfer }),
            );
            target.dispatchEvent(
              new DragEvent('dragover', {
                bubbles: true,
                cancelable: true,
                dataTransfer,
              }),
            );
            return 'ok';
          },
          [
            'document-22222222-2222-4222-8222-000000000003',
            `folder-${F.precedents}`,
          ],
        );
        expect(dragged).toBe('ok');
        await expect(page.getByText('1 item — release to move')).toBeVisible({
          timeout: 15_000,
        });
      },
      // The full-page axe cannot run here: the rows mid-drag are dimmed to
      // 60% opacity, the standard transient drag affordance r21 specifies,
      // and axe reports that dimming as color-contrast even though WCAG
      // 1.4.3 exempts text in a momentary component state. The close hook
      // still axes the whole page with exactly the dragged rows excluded.
      // This spec never pauses the fake clock, so no stepper runs anywhere
      // near the scan and no legacy mode is needed.
      axe: false,
      close: async () => {
        await runBrandAxeExcept(page, 'library-drag', '.opacity-60');
      },
    });

    await captureBrandViews(page, 'matter-documents-folders', {
      open: async (viewport) => {
        const response = await page.goto(
          `${stack().frontendUrl}/matters/${sinarId}`,
        );
        expect(response?.status()).toBe(200);
        await expect(
          page.getByRole('heading', { name: 'Documents' }),
        ).toBeVisible({ timeout: 15_000 });
        // The documents card groups rows under the matter's folders.
        await expect(page.getByText('Pleadings').first()).toBeVisible({
          timeout: 15_000,
        });
        await expect(
          page.getByText('Perjanjian Jual Beli Tanah.pdf').first(),
        ).toBeVisible();
        if (viewport === 'mobile') {
          // The card sits below the chat composer, instructions, and chats
          // on the narrow page: without scrolling the frame shows only the
          // matter header and none of the folder rows the state is about.
          // Same framing as matter-documents-ocr in
          // brand-visual-documents.spec.ts.
          await page
            .getByRole('heading', { name: 'Documents' })
            .first()
            .evaluate((el) => el.scrollIntoView({ block: 'start' }));
        }
      },
    });
    await captureBrandViews(page, 'library-depth-refused', {
      open: async () => {
        // Inside Signed — the tenth level of the deep chain — a further
        // child would exceed the nesting cap, and the create refuses.
        const response = await page.goto(
          libraryUrl(`/library/personal/files?folder=${F.deep[9]}`),
        );
        expect(response?.status()).toBe(200);
        await expect(
          page.locator('[aria-current="page"]', {
            hasText: DEEP_NAMES[9]!,
          }),
        ).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText('This folder is empty')).toBeVisible();
        await page
          .getByRole('button', { name: 'New folder' })
          .first()
          .click({ timeout: 15_000 });
        const input = page.getByRole('textbox', { name: 'Folder name' });
        await expect(input).toBeVisible({ timeout: 15_000 });
        // Char-by-char typing plus the settled-value assertion: the editor's
        // controlled input must hold the name in React state before the
        // submit reads it, or the submit races the input events and the
        // editor reports an empty name instead of the depth refusal.
        await input.pressSequentially('Exhibits');
        await expect(input).toHaveValue('Exhibits');
        await page
          .getByRole('button', { name: 'Create folder' })
          .click({ timeout: 15_000 });
        await expect(
          page.getByRole('alert').filter({
            hasText: 'Folders can nest up to 10 levels',
          }),
        ).toBeVisible({ timeout: 15_000 });
      },
      keepFocus: true,
    });
  });
});
