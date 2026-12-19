// F18 browser proof over the real compose stack: destructive organization
// deletion confirmation, the asynchronous personal-export download lifecycle,
// and legal-hold refusal of a document delete. Backend mutation/worker code is
// real; direct SQL is used only to locate the uploaded fixture row.
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { authenticateApi } from './identity-support.js';
import { containerId, descriptor, docker } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import { adilWorld, dewi, signInAs } from './matter-state-fixtures.js';

const stack = () => descriptor();
const password = 'F18-lifecycle-42!';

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
  const complete = await page.request.post(
    `${stack().apiUrl}/api/identity/onboarding/complete`,
    { headers: { origin: stack().frontendUrl }, data: {} },
  );
  expect(complete.status()).toBe(204);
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

function minimalPdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

async function fixtureFile(name: string, bytes: Buffer) {
  await mkdir('/tmp/lexon-e2e-fixtures', { recursive: true });
  const path = `/tmp/lexon-e2e-fixtures/${randomUUID()}-${name}`;
  await writeFile(path, bytes);
  return path;
}

test('F18 organization deletion requires exact typed confirmation and starts asynchronously', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await onboard(page, 'F18 Org Owner');
  const name = `F18 delete org ${randomUUID().slice(0, 8)}`;
  await createAndActivateOrg(page, name);
  await page.goto(`${stack().frontendUrl}/workspace?settings=general`);
  const settingsDialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(settingsDialog).toBeVisible();
  await settingsDialog
    .getByRole('button', { name: 'Delete organization' })
    .click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(
    'backup copies expire under the documented retention window',
  );
  const action = confirm.getByRole('button', { name: 'Delete organization' });
  await expect(action).toBeDisabled();
  await confirm
    .getByRole('checkbox', { name: 'I understand this cannot be undone.' })
    .click();
  const confirmation = confirm.getByRole('textbox', {
    name: `Type ${name} to confirm`,
  });
  await confirmation.fill(`wrong-${name}`);
  await expect(action).toBeDisabled();
  await confirmation.fill(name);
  await expect(action).toBeEnabled();
  const requested = page.waitForResponse(
    (response) =>
      /\/api\/organizations\/[0-9a-f-]+\/deletion$/.test(
        new URL(response.url()).pathname,
      ) && response.request().method() === 'POST',
  );
  await action.click();
  expect((await requested).status()).toBe(201);
  await expect(confirm.getByText('Deleting organization data…')).toBeVisible();
});

test('F18 personal export completes asynchronously and downloads an authenticated ZIP', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await onboard(page, 'F18 Export Owner');
  await page.goto(`${stack().frontendUrl}/workspace?settings=export`);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('No export is ready')).toBeVisible();
  await dialog.getByRole('button', { name: 'Request export' }).click();
  const download = dialog.getByRole('button', { name: 'Download ZIP' });
  await expect(download).toBeVisible({ timeout: 90_000 });
  await expect(
    dialog.getByText(/expires 15 minutes after completion/),
  ).toBeVisible();
  const href = await download.getAttribute('href');
  expect(href).toMatch(/^\/api\/personal-exports\/[0-9a-f-]+\/download$/);
  const response = await page.request.get(`${stack().frontendUrl}${href}`);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/zip');
  const entries = unzipSync(new Uint8Array(await response.body()));
  expect(Object.keys(entries)).toContain('manifest.json');
  expect(Object.keys(entries)).toContain('profile.json');
  const manifest = JSON.parse(strFromU8(entries['manifest.json']!)) as {
    excludes?: string[];
  };
  expect(manifest.excludes).toContain('key material');
});

test('F18 legal hold blocks document deletion in the browser with the typed product copy', async ({
  page,
  playwright,
}) => {
  test.setTimeout(180_000);
  const { orgId } = await adilWorld(page, playwright);
  await signInAs(page, dewi);
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
  await gotoWorkspace(page, 'Dewi');
  const created = await api(page, '/api/projects', {
    data: { name: 'F18 legal hold matter' },
    expected: 201,
  });
  const matter = (await created.json()) as { id: string };
  const pdfPath = await fixtureFile(
    'held-delete.pdf',
    minimalPdf('Legal hold deletion proof'),
  );
  await page.goto(`${stack().frontendUrl}/matters/${matter.id}`);
  await page.getByRole('button', { name: 'Upload' }).first().click();
  await page.getByLabel('Choose files to upload').setInputFiles(pdfPath);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Upload', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
  const row = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: 'held-delete.pdf',
  });
  await expect(row.getByText(/ready/i)).toBeVisible({ timeout: 120_000 });
  const documentId = (
    await psql(
      `SELECT id FROM app.documents WHERE project_id='${matter.id}' ORDER BY created_at DESC LIMIT 1`,
    )
  ).trim();
  expect(documentId).toMatch(/^[0-9a-f-]{36}$/);
  await api(page, `/api/organizations/${orgId}/legal-holds`, {
    data: {
      resourceType: 'document',
      resourceId: documentId,
      basisNote: 'Court preservation request',
    },
    expected: 201,
  });
  await page.reload();
  await expect(row.getByText(/ready/i)).toBeVisible({ timeout: 30_000 });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete document' }).click();
  await expect(
    dialog.getByText(
      /is on legal hold\. A matter owner or organization owner\/admin can lift the hold/,
    ),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'View hold' }).click();
  await expect(dialog.getByText('Basis note', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Court preservation request')).toBeVisible();
  await expect(
    dialog.getByText(/cannot be deleted manually or by retention/),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toBeVisible();
  const deletedCount = (
    await psql(
      `SELECT count(*) FROM app.documents WHERE org_id='${orgId}' AND id='${documentId}' AND deleted_at IS NOT NULL`,
    )
  ).trim();
  expect(deletedCount).toBe('0');
});
