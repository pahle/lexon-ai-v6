// F4.1/F17 visual captures: organization usage, personal activity,
// organization audit, export states, and quota admission UX. Backend usage and
// audit APIs are deterministic route fixtures; identity, shell, chat fixtures,
// accessibility scans, and capture governance are the real browser pipeline.
import { expect, test, type Page } from '@playwright/test';
import {
  captureBrandViews,
  hideDevOverlayOnLoad,
  type BrandViewport,
} from './brand-visual-support.js';
import { startTeamChatStates } from './brand-visual-chats-settings-support.js';
import { chatId } from './chat-state-fixtures.js';
import { prototypeNow } from './prototype-fixtures.js';

const orgId = '00000000-0000-4000-8000-000000000110';
const actorId = '00000000-0000-4000-8000-000000000111';
const actor = {
  userId: actorId,
  name: 'Dewi Lestari',
  email: 'dewi@example.test',
};
type UsageMode =
  | 'normal'
  | 'admin'
  | 'warning'
  | 'exceeded'
  | 'member'
  | 'unlimited'
  | 'loading'
  | 'error';
type AuditMode = 'populated' | 'empty' | 'loading' | 'error';

function usage(mode: UsageMode) {
  const base = {
    version: 1,
    orgId,
    periodStart: '2026-11-01T00:00:00.000Z',
    canManage: mode !== 'member',
  };
  if (mode === 'unlimited')
    return {
      ...base,
      usedCredits: '420.000000',
      monthlyCreditLimit: null,
      ratioBasisPoints: null,
      thresholdState: 'unlimited',
    };
  const exceeded = mode === 'exceeded';
  const warning = mode === 'warning';
  return {
    ...base,
    usedCredits: exceeded
      ? '1010.000000'
      : warning
        ? '840.000000'
        : '620.000000',
    monthlyCreditLimit: '1000.000000',
    ratioBasisPoints: exceeded ? 10100 : warning ? 8400 : 6200,
    thresholdState: exceeded ? 'exceeded' : warning ? 'warning' : 'normal',
  };
}

function auditRow(
  suffix: number,
  type: string,
  metadata: Record<string, unknown>,
  actorUserId: string,
) {
  const id = String(suffix).padStart(12, '0');
  return {
    eventId: `00000000-0000-4000-8000-${id}`,
    version: 1,
    type,
    occurredAt: '2026-11-14T03:42:00.000Z',
    outcome: 'success',
    actorUserId,
    subjectUserId: null,
    sessionId: null,
    orgId,
    invitationId: null,
    memberId: null,
    requestId: null,
    metadata,
  };
}
function auditRows(actorUserId: string) {
  return [
    auditRow(
      201,
      'organization.quota_changed.v1',
      {
        previousLimit: '8.000000',
        newLimit: '10.000000',
      },
      actorUserId,
    ),
    auditRow(
      202,
      'document.viewed.v1',
      {
        documentId: '00000000-0000-4000-8000-000000000501',
        version: 3,
      },
      actorUserId,
    ),
    auditRow(
      203,
      'chat.run_started.v1',
      {
        runId: '00000000-0000-4000-8000-000000000502',
        modelId: 'openai/gpt-5.2-codex',
      },
      actorUserId,
    ),
    auditRow(
      204,
      'audit.export_requested.v1',
      {
        exportId: '00000000-0000-4000-8000-000000000503',
        scope: 'organization',
      },
      actorUserId,
    ),
    auditRow(
      205,
      'memory.item_updated.v1',
      {
        memoryId: '00000000-0000-4000-8000-000000000504',
        scope: 'user',
      },
      actorUserId,
    ),
  ];
}
const emptyPage = { items: [], pageInfo: { nextCursor: null } };
function exportJob(
  suffix: number,
  scope: 'personal' | 'organization',
  status: 'queued' | 'running' | 'completed',
) {
  const id = String(suffix).padStart(12, '0');
  return {
    exportId: `00000000-0000-4000-8000-${id}`,
    scope,
    orgId: scope === 'organization' ? orgId : null,
    status,
    rowCount: status === 'completed' ? 5 : null,
    byteCount: status === 'completed' ? 1200 : null,
    errorCode: null,
    createdAt: '2026-11-14T03:50:00.000Z',
    completedAt: status === 'completed' ? '2026-11-14T03:52:00.000Z' : null,
    expiresAt: status === 'completed' ? '2026-11-14T04:07:00.000Z' : null,
  };
}

async function installF17Fixtures(page: Page) {
  let usageMode: UsageMode = 'admin';
  let auditMode: AuditMode = 'populated';
  let jobs: ReturnType<typeof exportJob>[] = [];
  let visibleActor = actor;
  const delayed = async () => {
    if (usageMode === 'loading' || auditMode === 'loading')
      await new Promise((done) => setTimeout(done, 20_000));
  };
  await page.route(
    (url) => url.pathname === '/api/organizations/active/usage',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (usageMode === 'error')
        return route.fulfill({ status: 500, body: '{}' });
      await delayed();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(usage(usageMode)),
      });
    },
  );
  await page.route(
    (url) =>
      url.pathname === '/api/audit/me' ||
      /^\/api\/organizations\/[0-9a-f-]+\/audit$/.test(url.pathname),
    async (route) => {
      if (auditMode === 'error')
        return route.fulfill({ status: 500, body: '{}' });
      await delayed();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          auditMode === 'empty'
            ? emptyPage
            : {
                items: auditRows(
                  new URL(route.request().url()).pathname === '/api/audit/me'
                    ? visibleActor.userId
                    : actorId,
                ),
                pageInfo: { nextCursor: null },
              },
        ),
      });
    },
  );
  await page.route(
    (url) =>
      /^\/api\/organizations\/[0-9a-f-]+\/audit\/actors$/.test(url.pathname),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [actor],
          pageInfo: { nextCursor: null },
        }),
      }),
  );
  await page.route(
    (url) => url.pathname === '/api/audit/exports',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: jobs, pageInfo: { nextCursor: null } }),
      });
    },
  );
  return {
    setUsage(mode: UsageMode) {
      usageMode = mode;
    },
    setAudit(mode: AuditMode) {
      auditMode = mode;
    },
    setJobs(next: ReturnType<typeof exportJob>[]) {
      jobs = next;
    },
    setActorIdentity(next: typeof actor) {
      visibleActor = next;
    },
  };
}

test.beforeEach(({ page }) => hideDevOverlayOnLoad(page));

test('F17 Settings usage states', async ({ page, playwright }) => {
  test.setTimeout(430_000);
  const env = await startTeamChatStates(page, playwright);
  const fixtures = await installF17Fixtures(page);
  const openUsage = (state: UsageMode, ready: RegExp) => ({
    open: async () => {
      fixtures.setUsage(state);
      await page.goto(
        `${env.stack.frontendUrl}/chats/${chatId}?settings=usage&visual-state=${state}`,
      );
      await expect(
        page.getByRole('dialog', { name: 'Settings' }),
      ).toBeVisible();
      await expect(page.getByText(ready)).toBeVisible();
    },
  });
  await captureBrandViews(
    page,
    'settings-usage-admin',
    openUsage('admin', /credits used of/),
  );
  await captureBrandViews(
    page,
    'settings-usage-warning',
    openUsage('warning', /80% warning threshold/),
  );
  await captureBrandViews(
    page,
    'settings-usage-exceeded',
    openUsage('exceeded', /New runs are currently blocked/),
  );
  await captureBrandViews(
    page,
    'settings-usage-member',
    openUsage('member', /Only organization owners and admins/),
  );
  await captureBrandViews(
    page,
    'settings-usage-unlimited',
    openUsage('unlimited', /Unlimited budget/),
  );
  await captureBrandViews(
    page,
    'settings-usage-loading',
    openUsage('loading', /Reading exact monthly usage/),
  );
  await captureBrandViews(
    page,
    'settings-usage-error',
    openUsage('error', /Usage details could not be loaded/),
  );
});

test('F17 Settings activity and organization audit states', async ({
  page,
  playwright,
}) => {
  test.setTimeout(430_000);
  const env = await startTeamChatStates(page, playwright);
  const fixtures = await installF17Fixtures(page);
  const identityResponse = await page.request.get(
    `${env.stack.frontendUrl}/api/identity`,
  );
  expect(identityResponse.status()).toBe(200);
  const identity = (await identityResponse.json()) as {
    user: { id: string; name: string; email: string };
  };
  fixtures.setActorIdentity({
    userId: identity.user.id,
    name: identity.user.name,
    email: identity.user.email,
  });
  fixtures.setUsage('admin');
  const openAudit = (
    section: 'activity' | 'audit',
    state: string,
    mode: AuditMode,
    ready: RegExp,
    jobs: ReturnType<typeof exportJob>[] = [],
    actorMenu = false,
  ) => ({
    open: async (viewport: BrandViewport) => {
      fixtures.setAudit(mode);
      fixtures.setJobs(jobs);
      await page.goto(
        `${env.stack.frontendUrl}/chats/${chatId}?settings=${section}&visual-state=${state}`,
      );
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText(ready)).toBeVisible();
      if (
        viewport === 'mobile' &&
        (state === 'my-activity-export' || state === 'audit-export-ready')
      ) {
        const download = dialog.getByRole('link', { name: 'Download CSV' });
        await download.evaluate((element) =>
          element.closest('section')?.scrollIntoView({ block: 'start' }),
        );
        await expect(download).toBeInViewport();
        const request = dialog.getByRole('button', {
          name: 'Request CSV export',
        });
        const viewportWidth = page.viewportSize()?.width ?? 0;
        for (const action of [download, request]) {
          const box = await action.boundingBox();
          expect(box, 'mobile export action is visible').not.toBeNull();
          expect(box!.x).toBeGreaterThanOrEqual(0);
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth);
        }
      }
      if (actorMenu) {
        await dialog
          .getByRole('button', { name: 'Actor filter: All actors' })
          .click();
        await dialog.getByLabel('Search actors').fill('Dewi');
        await expect(
          dialog.getByRole('option', { name: /Dewi Lestari/ }),
        ).toBeVisible();
      }
    },
  });
  const populated = /Document viewed/;
  await captureBrandViews(
    page,
    'settings-my-activity',
    openAudit('activity', 'my-activity', 'populated', populated),
  );
  await captureBrandViews(
    page,
    'settings-my-activity-empty',
    openAudit(
      'activity',
      'my-activity-empty',
      'empty',
      /No activity matches these filters/,
    ),
  );
  await captureBrandViews(
    page,
    'settings-my-activity-loading',
    openAudit(
      'activity',
      'my-activity-loading',
      'loading',
      /Request CSV export/,
    ),
  );
  await captureBrandViews(
    page,
    'settings-my-activity-error',
    openAudit(
      'activity',
      'my-activity-error',
      'error',
      /Audit events could not be loaded/,
    ),
  );
  await captureBrandViews(
    page,
    'settings-my-activity-export',
    openAudit('activity', 'my-activity-export', 'populated', populated, [
      exportJob(301, 'personal', 'completed'),
    ]),
  );
  await captureBrandViews(
    page,
    'settings-org-audit',
    openAudit('audit', 'org-audit', 'populated', populated),
  );
  await captureBrandViews(
    page,
    'settings-org-audit-actor',
    openAudit('audit', 'org-audit-actor', 'populated', populated, [], true),
  );
  await captureBrandViews(
    page,
    'settings-org-audit-empty',
    openAudit(
      'audit',
      'org-audit-empty',
      'empty',
      /No organization audit events match these filters/,
    ),
  );
  await captureBrandViews(
    page,
    'settings-org-audit-loading',
    openAudit('audit', 'org-audit-loading', 'loading', /Request CSV export/),
  );
  await captureBrandViews(
    page,
    'settings-org-audit-error',
    openAudit(
      'audit',
      'org-audit-error',
      'error',
      /Audit events could not be loaded/,
    ),
  );
  await captureBrandViews(
    page,
    'settings-audit-export-ready',
    openAudit('audit', 'audit-export-ready', 'populated', populated, [
      exportJob(302, 'organization', 'completed'),
    ]),
  );
});

test('F17 quota warning and blocked chat states', async ({
  page,
  playwright,
}) => {
  test.setTimeout(160_000);
  const env = await startTeamChatStates(page, playwright);
  const fixtures = await installF17Fixtures(page);
  fixtures.setAudit('populated');
  const openChat = (state: 'warning' | 'blocked') => ({
    open: async () => {
      fixtures.setUsage(state === 'blocked' ? 'exceeded' : 'normal');
      const usageProbe = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname ===
            '/api/organizations/active/usage' && response.status() === 200,
      );
      await page.goto(
        `${env.stack.frontendUrl}/chats/${chatId}?visual-state=quota-${state}`,
      );
      await usageProbe;
      const composer = page.getByLabel('Message input');
      await expect(composer).toBeVisible();
      await page.waitForSelector(
        'html[data-lexon-quota-listener-ready="true"]',
      );
      if (state === 'warning') {
        await page.evaluate(() => {
          window.dispatchEvent(
            new CustomEvent('lexon:quota-admission', {
              detail: {
                kind: 'warning',
                admission: {
                  state: 'warning',
                  usageCredits: '8.400000',
                  monthlyCreditLimit: '10.000000',
                  ratioBasisPoints: 8400,
                  thresholdBasisPoints: 8000,
                },
              },
            }),
          );
        });
        await expect(page.getByText('Usage warning')).toBeVisible();
      } else {
        await expect(
          page.getByText('Monthly credit limit reached'),
        ).toBeVisible();
        await expect(composer).toBeDisabled();
      }
    },
  });
  await page.clock.setFixedTime(prototypeNow);
  await captureBrandViews(page, 'chat-quota-warning', openChat('warning'));
  await captureBrandViews(page, 'chat-quota-blocked', openChat('blocked'));
});
