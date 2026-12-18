// F13 STOP (d) browser acceptance: the grid, add-documents picker, run
// lifecycle, cell drawer, export, and review chat execute in Chromium against
// the real compose stack. Only provider calls are scripted inside the worker;
// upload/indexing, queues, RLS, SSE, persistence, and all React wiring are real.
import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { descriptor, containerId, docker } from './runtime-support.js';
import { prepareIdentity } from './brand-visual-world.js';
import { captureBrandViews } from './brand-visual-support.js';
import { applyTheme } from './visual-support.js';
import { pagedTextPdf } from './citation-agreement-fixture.js';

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
  expect(response.status()).toBe(options.expected ?? 200);
  return response;
}

async function psql(sql: string) {
  return docker([
    'exec',
    await containerId('postgres'),
    'sh',
    '-c',
    'export PGPASSWORD="$POSTGRES_PASSWORD"; exec psql -U postgres -d lexon -v ON_ERROR_STOP=1 -At -c "$0"',
    sql,
  ]);
}

async function createMatter(page: Page) {
  const response = await api(page, '/api/projects', {
    data: { name: 'F13 vendor contract review' },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function uploadPdf(
  page: Page,
  matterId: string,
  fileName = 'Vendor agreement 05.pdf',
) {
  const bytes = pagedTextPdf([
    [
      'Vendor Services Agreement',
      'The agreement may be terminated with thirty days written notice.',
      'The liability cap is two hundred fifty thousand dollars.',
      'Payment is due within thirty days of invoice.',
    ],
  ]);
  const digestHex = createHash('sha256').update(bytes).digest('hex');
  const digestBase64 = createHash('sha256').update(bytes).digest('base64');
  const fileId = randomUUID();
  const created = await api(page, `/api/projects/${matterId}/upload-sessions`, {
    data: {
      files: [
        {
          fileId,
          name: fileName,
          mediaType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: digestHex,
          duplicateAction: 'keep_both',
        },
      ],
    },
    expected: 201,
  });
  const session = (await created.json()) as {
    id: string;
    files: Array<{ id: string; uploadUrl?: string }>;
  };
  const uploadUrl = session.files.find((file) => file.id === fileId)?.uploadUrl;
  expect(uploadUrl).toBeTruthy();
  const put = await page.request.put(uploadUrl!, {
    data: bytes,
    headers: {
      'content-type': 'application/pdf',
      'x-amz-checksum-sha256': digestBase64,
    },
  });
  expect(put.status()).toBeGreaterThanOrEqual(200);
  expect(put.status()).toBeLessThan(300);
  const completed = await api(
    page,
    `/api/projects/${matterId}/upload-sessions/${session.id}/files/${fileId}/complete`,
    { method: 'POST', data: {} },
  );
  const file = (await completed.json()) as { documentVersionId: string };
  await expect
    .poll(
      () =>
        psql(
          `SELECT status FROM app.document_versions WHERE id='${file.documentVersionId}'`,
        ),
      { timeout: 180_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe('ready');
  return file.documentVersionId;
}

async function captureState(page: Page, name: string) {
  await captureBrandViews(page, name);
  await page.setViewportSize({ width: 1440, height: 960 });
  await applyTheme(page, 'light');
}

test('tabular review browser journey, accessibility, and approved-state captures', async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(360_000);
  await prepareIdentity(page, { name: 'Dewi Lestari' }, 'Partner');
  const matterId = await createMatter(page);
  const firstVersionId = await uploadPdf(page, matterId);
  await uploadPdf(page, matterId, 'Supply contract 18.pdf');
  const reviewResponse = await api(page, '/api/tabular-reviews', {
    data: { name: 'Vendor agreement risk matrix', matterId },
    expected: 201,
  });
  const review = (await reviewResponse.json()) as { id: string };
  const reviewId = review.id;
  await api(page, `/api/tabular-reviews/${reviewId}/rows`, {
    data: { documentVersionId: firstVersionId, position: 0 },
    expected: 201,
  });
  for (const [position, label, question] of [
    [0, 'Notice period', 'What notice period applies?'],
    [1, 'Liability cap', 'What liability cap applies?'],
  ] as const)
    await api(page, `/api/tabular-reviews/${reviewId}/columns`, {
      data: { label, question, outputType: 'text', position },
      expected: 201,
    });

  const listResponse = await page.goto(`${stack().frontendUrl}/reviews`);
  expect(listResponse?.status()).toBe(200);
  await expect(
    page.getByRole('cell', { name: /Vendor agreement risk matrix/ }),
  ).toBeVisible();
  await captureState(page, 'tabular-reviews-list');

  const response = await page.goto(
    `${stack().frontendUrl}/reviews/${reviewId}`,
  );
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Vendor agreement risk matrix' }),
  ).toBeVisible();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByText('Ready to run.')).toBeVisible();

  await page.getByRole('button', { name: 'Add documents' }).click();
  const picker = page.getByRole('dialog', { name: 'Add documents' });
  await expect(picker).toBeVisible();
  await expect(picker.getByText('Supply contract 18.pdf')).toBeVisible();
  await picker.getByText('Supply contract 18.pdf').click();
  await picker.getByRole('button', { name: 'Add document' }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByText('2 documents')).toBeVisible();

  await page.getByRole('button', { name: 'Run review' }).click();
  const estimate = page.getByRole('dialog', { name: /Run tabular review/ });
  await expect(estimate).toBeVisible();
  await expect(estimate.getByText('Estimated calls')).toBeVisible();
  await expect(estimate.getByText('Estimated cost')).toBeVisible();
  await captureState(page, 'tabular-review-cost-estimate');

  const workerId = await containerId('ai-worker');
  await estimate.getByRole('button', { name: 'Run review' }).click();
  await expect(page.getByText('Run in progress.')).toBeVisible();
  await expect
    .poll(
      async () =>
        Number(
          await psql(
            `SELECT count(*) FROM app.tabular_cells WHERE review_id='${reviewId}' AND status='running'`,
          ),
        ),
      { timeout: 10_000, intervals: [50, 100, 250] },
    )
    .toBeGreaterThan(0);
  await expect(page.getByText('Extracting…').first()).toBeVisible({
    timeout: 10_000,
  });
  await docker(['pause', workerId]);
  try {
    await captureState(page, 'tabular-review-grid-running');
  } finally {
    await docker(['unpause', workerId]);
  }

  await expect
    .poll(
      async () =>
        psql(
          `SELECT count(*) FILTER (WHERE status='done') || ':' || count(*) FROM app.tabular_cells WHERE review_id='${reviewId}'`,
        ),
      { timeout: 120_000, intervals: [500, 1_000, 2_000] },
    )
    .toBe('4:4');
  await expect(page.getByText('Run complete.')).toBeVisible({
    timeout: 30_000,
  });

  await page.locator('[role="gridcell"]').first().click();
  const drawer = page.getByRole('complementary', { name: 'Cell detail' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Notice period')).toBeVisible();
  await expect(
    drawer.getByText(
      'The agreement may be terminated with thirty days written notice.',
    ),
  ).toBeVisible();
  await captureState(page, 'tabular-review-cell-drawer');

  await drawer.getByRole('button', { name: 'Open at citation' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/matters/${matterId}/documents/[0-9a-f-]{36}\\?page=1`),
  );
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await page.goBack();
  await expect(
    page.getByRole('heading', { name: 'Vendor agreement risk matrix' }),
  ).toBeVisible();

  await page.locator('[role="gridcell"]').first().click();
  await expect(
    page.getByRole('complementary', { name: 'Cell detail' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit manually' }).click();
  await page.getByLabel('Cell value').fill('45 days');
  await page
    .getByLabel('Reviewer note')
    .fill('Corrected against the signed original.');
  await page.getByRole('button', { name: 'Save edit' }).click();
  await expect(
    page.getByText('Manually edited', { exact: true }),
  ).toBeVisible();
  await page.getByLabel('Close cell detail').click();

  await page
    .getByRole('button', { name: 'Edit column Notice period' })
    .first()
    .click();
  const columnDialog = page.getByRole('dialog', { name: 'Edit column' });
  await expect(columnDialog).toBeVisible();
  await columnDialog
    .getByLabel('Column question')
    .fill('What written notice period applies to termination?');
  await columnDialog.getByRole('button', { name: 'Save column' }).click();
  await expect(page.getByText('Re-run needed.')).toBeVisible({
    timeout: 15_000,
  });

  await page.getByRole('button', { name: 'Re-run stale/failed' }).click();
  const rerunDialog = page.getByRole('alertdialog', {
    name: 'Re-run stale and failed cells?',
  });
  await expect(rerunDialog).toBeVisible();
  await expect(rerunDialog.getByText(/Keep 1 manual edits/)).toBeVisible();
  await captureState(page, 'tabular-review-manual-edit-confirm');
  await rerunDialog.getByRole('button', { name: /Re-run/ }).click();
  await expect
    .poll(
      async () =>
        psql(
          `SELECT count(*) FILTER (WHERE manually_edited AND status='done') || ':' || count(*) FILTER (WHERE status='done') || ':' || count(*) FROM app.tabular_cells WHERE review_id='${reviewId}'`,
        ),
      { timeout: 120_000, intervals: [500, 1_000, 2_000] },
    )
    .toBe('1:4:4');
  await expect(page.getByText('45 days')).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Chat' }).click();
  const chatPanel = page.getByRole('complementary', { name: 'Review chat' });
  await expect(chatPanel).toBeVisible();
  await expect(
    chatPanel.getByText('Grounded in extracted cells and source documents'),
  ).toBeVisible();
  const composer = chatPanel.getByRole('textbox', { name: 'Message input' });
  await composer.fill('Summarize the extraction results');
  await composer.press('Enter');
  await expect(
    chatPanel
      .locator('p:not(.sr-only)')
      .filter({ hasText: /^Scripted answer:/ }),
  ).toBeVisible({ timeout: 30_000 });
  await captureState(page, 'tabular-review-chat-panel');
  const binding = await psql(
    `SELECT rc.review_id IS NOT NULL AND r.profile_id='tabular-chat'
     FROM app.tabular_review_chats rc
     JOIN app.chat_runs cr ON cr.org_id=rc.org_id AND cr.chat_id=rc.chat_id
     JOIN app.ai_runs r ON r.org_id=cr.org_id AND r.id=cr.run_id
     WHERE rc.review_id='${reviewId}' ORDER BY rc.created_at DESC LIMIT 1`,
  );
  expect(binding).toBe('t');

  await page.getByRole('button', { name: 'Share' }).click();
  const shareDialog = page.getByRole('dialog', {
    name: /Share “Vendor agreement risk matrix”/,
  });
  await expect(shareDialog).toBeVisible();
  await expect(
    shareDialog.getByText('Sharing stays inside this organization.'),
  ).toBeVisible();
  await captureState(page, 'tabular-review-share-dialog');
  await shareDialog.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('button', { name: 'Export XLSX' }).click();
  await expect(page.getByText(/Export queued|XLSX export ready/)).toBeVisible();
  await expect(page.getByText('XLSX export ready')).toBeVisible({
    timeout: 60_000,
  });
  await captureState(page, 'tabular-review-export-ready');
  const downloadPromise = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByRole('link', { name: 'Download' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
});
