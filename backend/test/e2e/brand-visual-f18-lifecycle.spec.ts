// F18 lifecycle visual captures: retention, personal export, account deletion,
// and organization deletion settings. Auth, shell, accessibility scanning, and
// capture governance are real; lifecycle API payloads are deterministic route
// fixtures because deletion/retention jobs are asynchronous and destructive.
import { expect, test, type Page } from '@playwright/test';
import {
  captureBrandViews,
  hideDevOverlayOnLoad,
} from './brand-visual-support.js';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import { installChatFixtures } from './chat-state-fixtures.js';
import {
  adilWorld,
  dewi,
  installAdilMemberCount,
  installMatterFixtures,
  signInAs,
} from './matter-state-fixtures.js';
import { prototypeNow } from './prototype-fixtures.js';

const stack = () => descriptor();
const holdId = '00000000-0000-4000-8000-000000000402';
const exportId = '00000000-0000-4000-8000-000000000403';
const deletionId = '00000000-0000-4000-8000-000000000404';
const uuid = (suffix: number) =>
  `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;

type RetentionMode =
  | 'admin'
  | 'unlimited'
  | 'warning'
  | 'held'
  | 'member'
  | 'loading'
  | 'error'
  | 'execution-error';
type ExportMode = 'empty' | 'ready' | 'running' | 'error' | 'expired';
type DeletionMode = 'none' | 'running' | 'failed';

function retentionPolicy(mode: RetentionMode) {
  if (mode === 'unlimited')
    return {
      conversationsRetentionDays: null,
      documentsRetentionDays: null,
      aiResultsRetentionDays: null,
    };
  return {
    conversationsRetentionDays: mode === 'warning' ? 180 : 365,
    documentsRetentionDays: 730,
    aiResultsRetentionDays: 365,
  };
}

function warningItem(
  suffix: number,
  resourceType: 'chat' | 'document' | 'ai_run_artifacts',
  title: string,
  status: 'pending' | 'held' | 'failed',
) {
  return {
    id: uuid(suffix),
    batchId: uuid(500),
    resourceType,
    resourceId: uuid(suffix + 100),
    status,
    deleteAfter: '2026-12-19T00:00:00.000Z',
    title,
    heldLegalHoldId: status === 'held' ? holdId : null,
    failureCode: status === 'failed' ? 'execution_failed' : null,
  };
}

function warnings(mode: RetentionMode) {
  if (!['warning', 'held', 'execution-error'].includes(mode))
    return { batches: [] };
  const failed = mode === 'execution-error';
  const items = failed
    ? [warningItem(501, 'chat', 'Vendor onboarding notes', 'failed')]
    : [
        warningItem(
          502,
          'document',
          'PKS distribution template',
          mode === 'held' ? 'held' : 'pending',
        ),
        warningItem(503, 'chat', 'Termination review', 'pending'),
      ];
  return {
    batches: [
      {
        id: uuid(500),
        status: 'open',
        warnedAt: '2026-12-12T00:00:00.000Z',
        deleteAfter: '2026-12-19T00:00:00.000Z',
        itemCount: items.length,
        heldCount: items.filter((item) => item.status === 'held').length,
        failedCount: items.filter((item) => item.status === 'failed').length,
        items,
      },
    ],
  };
}

function exportJob(status: 'running' | 'completed' | 'expired') {
  const completed = status !== 'running';
  return {
    exportId,
    status,
    fileCount: completed ? 12 : null,
    byteCount: completed ? 42_000_000 : null,
    errorCode: null,
    createdAt: '2026-11-14T03:42:00.000Z',
    completedAt: completed ? '2026-11-14T03:52:00.000Z' : null,
    expiresAt:
      status === 'completed'
        ? '2026-11-14T04:07:00.000Z'
        : completed
          ? '2026-11-14T03:57:00.000Z'
          : null,
  };
}

function deletionJob(mode: DeletionMode) {
  if (mode === 'none') return null;
  return {
    id: deletionId,
    status: mode === 'running' ? 'running' : 'failed',
    errorCode: mode === 'failed' ? 'key_destruction_unverified' : null,
    createdAt: '2026-11-14T03:42:00.000Z',
    startedAt: '2026-11-14T03:43:00.000Z',
    completedAt: null,
  };
}

async function installLifecycleFixtures(page: Page) {
  let retentionMode: RetentionMode = 'admin';
  let exportMode: ExportMode = 'empty';
  let deletionMode: DeletionMode = 'none';
  let member = false;
  await page.route(
    (url) => url.pathname === '/api/identity',
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        organization?: { role?: string };
      };
      if (member && body.organization) body.organization.role = 'member';
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    },
  );
  await page.route(
    (url) => /\/api\/organizations\/[0-9a-f-]+\/retention$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (retentionMode === 'error')
        return route.fulfill({ status: 500, body: '{}' });
      if (retentionMode === 'loading')
        return new Promise(() => undefined) as never;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(retentionPolicy(retentionMode)),
      });
    },
  );
  await page.route(
    (url) =>
      /\/api\/organizations\/[0-9a-f-]+\/retention\/warnings$/.test(
        url.pathname,
      ),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(warnings(retentionMode)),
      }),
  );
  await page.route(
    (url) => url.pathname === '/api/personal-exports',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (exportMode === 'error')
        return route.fulfill({ status: 500, body: '{}' });
      const items =
        exportMode === 'empty'
          ? []
          : [
              exportJob(
                exportMode === 'ready'
                  ? 'completed'
                  : exportMode === 'expired'
                    ? 'expired'
                    : 'running',
              ),
            ];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items }),
      });
    },
  );
  await page.route(
    (url) => /\/api\/organizations\/[0-9a-f-]+\/deletion$/.test(url.pathname),
    async (route) => {
      if (route.request().method() === 'POST')
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ id: deletionId, status: 'queued' }),
        });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job: deletionJob(deletionMode) }),
      });
    },
  );
  return {
    setRetention(mode: RetentionMode) {
      retentionMode = mode;
    },
    setExport(mode: ExportMode) {
      exportMode = mode;
    },
    setDeletion(mode: DeletionMode) {
      deletionMode = mode;
    },
    setMember(next: boolean) {
      member = next;
    },
  };
}

async function openSettings(page: Page, section: string, ready: RegExp) {
  await page.goto(
    `${stack().frontendUrl}/workspace?settings=${section}&visual-state=${section}`,
  );
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(ready).first()).toBeVisible();
  return dialog;
}

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('F18 retention settings capture states', async ({ page, playwright }) => {
  test.setTimeout(560_000);
  await adilWorld(page, playwright);
  const dewiId = await signInAs(page, dewi);
  await installAdilMemberCount(page);
  await installMatterFixtures(page, () => 'matters-list', {
    userIds: () => ({ [dewi.userId]: dewiId }),
  });
  await installChatFixtures(
    page,
    () => 'new-chat',
    () => undefined,
  );
  const fixtures = await installLifecycleFixtures(page);
  await gotoWorkspace(page, 'Dewi');

  const capture = (
    state: string,
    mode: RetentionMode,
    ready: RegExp,
    member = false,
  ) =>
    captureBrandViews(page, state, {
      open: async () => {
        fixtures.setRetention(mode);
        fixtures.setMember(member);
        await openSettings(page, 'retention', ready);
      },
    });
  await capture(
    'settings-retention-admin',
    'admin',
    /No deletion is scheduled/,
  );
  await capture(
    'settings-retention-unlimited',
    'unlimited',
    /Everything is currently retained forever/,
  );
  await capture(
    'settings-retention-warning',
    'warning',
    /Deletion warning sent/,
  );
  await capture('settings-retention-held', 'held', /Skipped while held/);
  await capture('settings-retention-member', 'admin', /Read only/, true);
  await capture(
    'settings-retention-loading',
    'loading',
    /Loading retention settings/,
  );
  await capture(
    'settings-retention-error',
    'error',
    /We could not load retention settings/,
  );
  await capture(
    'settings-retention-execution-error',
    'execution-error',
    /could not be deleted/,
  );
});

test('F18 personal export and destructive deletion capture states', async ({
  page,
  playwright,
}) => {
  test.setTimeout(560_000);
  await adilWorld(page, playwright);
  const dewiId = await signInAs(page, dewi);
  await installAdilMemberCount(page);
  await installMatterFixtures(page, () => 'matters-list', {
    userIds: () => ({ [dewi.userId]: dewiId }),
  });
  await installChatFixtures(
    page,
    () => 'new-chat',
    () => undefined,
  );
  const fixtures = await installLifecycleFixtures(page);
  await gotoWorkspace(page, 'Dewi');

  const exportCapture = (state: string, mode: ExportMode, ready: RegExp) =>
    captureBrandViews(page, state, {
      open: async () => {
        fixtures.setExport(mode);
        await openSettings(page, 'export', ready);
      },
    });
  await exportCapture(
    'settings-personal-export',
    'empty',
    /No export is ready/,
  );
  await exportCapture(
    'settings-personal-export-ready',
    'ready',
    /Your export is ready/,
  );
  await exportCapture(
    'settings-personal-export-loading',
    'running',
    /Building your archive/,
  );
  await exportCapture(
    'settings-personal-export-error',
    'error',
    /We could not load your export/,
  );
  await exportCapture(
    'settings-personal-export-expired',
    'expired',
    /Your export expired/,
  );

  await captureBrandViews(page, 'settings-account-delete', {
    open: async () => {
      const dialog = await openSettings(page, 'security', /Delete account/);
      await dialog.getByRole('button', { name: 'Delete account' }).click();
      const confirm = page.getByRole('alertdialog');
      await expect(confirm).toBeVisible();
      await confirm.locator('input').fill('DELETE');
      await expect(
        confirm.getByRole('button', { name: 'Delete account' }),
      ).toBeEnabled();
    },
    close: async () => {
      await page.keyboard.press('Escape');
    },
    keepFocus: true,
  });

  const orgCapture = (
    state: string,
    mode: DeletionMode,
    ready: RegExp,
    openDialog = false,
  ) =>
    captureBrandViews(page, state, {
      open: async () => {
        fixtures.setDeletion(mode);
        const dialog = await openSettings(page, 'general', ready);
        if (openDialog) {
          await dialog
            .getByRole('button', { name: 'Delete organization' })
            .click();
          const confirm = page.getByRole('alertdialog');
          await expect(confirm).toBeVisible();
          await confirm.locator('input').first().fill('Kantor Hukum Adil');
          await confirm.locator('input[type="checkbox"]').check();
          await expect(
            confirm.getByRole('button', { name: 'Delete organization' }),
          ).toBeEnabled();
        }
      },
      close: async () => {
        if (openDialog) await page.keyboard.press('Escape');
      },
      keepFocus: openDialog,
    });
  await orgCapture('settings-org-delete', 'none', /Delete organization/, true);
  await orgCapture(
    'settings-org-delete-running',
    'running',
    /Deletion running/,
  );
  await orgCapture('settings-org-delete-error', 'failed', /Deletion failed/);
  await page.clock.setFixedTime(prototypeNow);
});
