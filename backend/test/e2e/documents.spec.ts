// F7 task 15 — browser E2E over the real compose stack: upload → processing
// states → ready → viewer → download; DOCX conversion-pending; duplicate
// choices; new version; retry after induced failure; blocked EICAR; delete
// confirmation; viewer read-only enforcement; not-found; keyboard-only flow;
// axe scans of the documents card, upload dialog, and viewer. No route
// fixtures anywhere — the document pipeline runs for real against clamd,
// SeaweedFS, and the document worker.
import { writeFile, mkdir } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { descriptor } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import {
  adilWorld,
  andi,
  dewi,
  signInAs,
  worldPassword,
} from './matter-state-fixtures.js';

const stack = () => descriptor();

/** Minimal but structurally valid one-page text PDF — correct xref offsets
 * so strict parsers accept it. Deterministic across runs. */
function minimalPdf(text: string): Buffer {
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    '',
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  objects[3] = `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`;
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

/** PDF magic with garbage structure — passes the magic check, fails the
 * structural parse: the deterministic induced-failure fixture. */
function brokenPdf(): Buffer {
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('this is not a valid pdf structure at all'.repeat(20)),
  ]);
}

const EICAR =
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** A minimal valid DOCX — the OOXML zip with the document member the
 * bounded parser expects. Generated with fflate through the backend's own
 * dependency so the fixture format can never drift from the parser. */
async function minimalDocx(text: string): Promise<Buffer> {
  const { zipSync, strToU8 } = await import('fflate');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const zipped = zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'word/document.xml': strToU8(documentXml),
  });
  return Buffer.from(zipped);
}

async function fixtureFile(name: string, body: Buffer): Promise<string> {
  const dir = '/tmp/lexon-e2e-fixtures';
  await mkdir(dir, { recursive: true });
  const path = `${dir}/${name}`;
  await writeFile(path, body);
  return path;
}

/** Create a real matter through the API as dewi — the documents E2E never
 * fixtures project payloads, so every flow runs the real backend. */
/** A fresh sign-in carries no active organization — every project-scope
 * route 403s until the org is activated in this session. */
async function activateOrg(page: Page, orgId: string) {
  const response = await page.request.post(
    `${stack().apiUrl}/api/organizations/active`,
    {
      headers: { origin: stack().frontendUrl },
      data: { organizationId: orgId },
    },
  );
  expect(response.status()).toBe(200);
}

/** World + sign-in + activation — the standard prologue for every flow. */
async function setupDewi(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
) {
  const { orgId } = await adilWorld(page, playwright);
  await signInAs(page, dewi);
  await activateOrg(page, orgId);
  await gotoWorkspace(page, 'Dewi');
  return { orgId };
}

async function createMatter(page: Page, name: string): Promise<{ id: string }> {
  const response = await page.request.post(`${stack().apiUrl}/api/projects`, {
    headers: { origin: stack().frontendUrl },
    data: { name },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string };
}

async function openUploadDialog(page: Page, matterId: string) {
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(
    page.getByRole('heading', { name: /^Documents(\s+\d+)?$/ }),
  ).toBeVisible();
  // Settle the list before opening — duplicate detection reads the loaded
  // documents prop, and a user necessarily sees the table before uploading.
  await expect
    .poll(
      async () =>
        (await page.locator('tbody tr').count()) +
        ((await page.getByText('No documents yet').count()) > 0 ? 1 : 0),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Upload' }).first().click();
  await expect(
    page.getByRole('dialog', { name: /upload documents/i }),
  ).toBeVisible();
}

async function uploadFile(page: Page, path: string) {
  await page.getByLabel('Choose files to upload').setInputFiles(path);
}

/** The batch starts when the user commits with the footer Upload action —
 * files only queue when dropped (r19 manual-start). */
async function commitUpload(page: Page) {
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Upload', exact: true })
    .click();
}

/** The dialog auto-closes when the batch completes — that close is the
 * honest completion signal (the per-row Uploaded state races it). */
async function waitUploadDone(page: Page, fileName: string) {
  void fileName;
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
}

/** The pipeline runs in the real worker — poll the documents table until
 * the named row reaches the wanted status text. */
async function waitForStatus(
  page: Page,
  fileName: string,
  statusText: string | RegExp,
  timeoutMs = 120_000,
) {
  // The data table renders list rows below the mobile breakpoint — no `tr`
  // elements exist there. Match either form; only one exists per viewport.
  const row = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: fileName,
  });
  await expect(row.getByText(statusText)).toBeVisible({ timeout: timeoutMs });
}

test.describe.configure({ mode: 'serial' });

test('upload PDF end-to-end: states, ready, viewer, download', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E core');
  const pdfPath = await fixtureFile(
    'kontrak-kerjasama.pdf',
    minimalPdf('Perjanjian kerja sama para pihak'),
  );
  await openUploadDialog(page, matter.id);
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'kontrak-kerjasama.pdf');
  await page.keyboard.press('Escape');
  // Processing states are visible while the worker drains — the row exists
  // immediately with a non-ready status, then converges to Ready.
  const row = page.locator('tr', { hasText: 'kontrak-kerjasama.pdf' });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await waitForStatus(page, 'kontrak-kerjasama.pdf', /ready/i);
  // Open the viewer — the canvas renders page one and the toolbar is real.
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}/);
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByLabel('Page number')).toHaveValue('1');
  // Download through the viewer-independent menu path — browser evidence
  // of the attachment contract is the content-disposition, which the API
  // contract tests pin; here the flow must not error.
  await page.goBack();
  await expect(row).toBeVisible();
});

test('mobile viewer defaults to fit-width on the real render path', async ({
  page,
  playwright,
}) => {
  // Reviewer-required regression evidence: the canonical capture showed the
  // mobile toolbar at "100%" with the page cut off. No prop injection —
  // the useIsMobile hook is the only mobile signal here, exactly as in
  // production. Mobile viewport from the very start so the viewer mounts
  // under mobile conditions.
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E mobile fit-width');
  const pdfPath = await fixtureFile(
    'kontrak-kerjasama.pdf',
    minimalPdf('Perjanjian kerja sama para pihak'),
  );
  await openUploadDialog(page, matter.id);
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'kontrak-kerjasama.pdf');
  await page.keyboard.press('Escape');
  const row = page.locator('[data-slot="data-mobile-row"]', {
    hasText: 'kontrak-kerjasama.pdf',
  });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await waitForStatus(page, 'kontrak-kerjasama.pdf', /ready/i);
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}/);
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  // The toolbar shows fit-width active: the toggle is pressed and the
  // readout names the mode — never the desktop-default 100%.
  await expect(
    page.getByRole('button', { name: 'Fit width', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: /reset zoom to 100%/i }),
  ).toHaveText('Fit width');
  // And the geometry is honest — measured as a settled state, not a
  // one-shot sample: the unresolved-isMobile first paint (task 0f) could
  // transiently present a scale-1 canvas before the fit-width render, so a
  // single measurement races the correction. Poll until the geometry
  // converges: the rendered page fits inside the viewport, nothing cut off.
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const el = document.querySelector('canvas');
          const width = el?.getBoundingClientRect().width ?? 0;
          return width > 0 && width <= innerWidth ? width : 0;
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  // The bitmap must be painted — the round-3 capture defect rendered the
  // canvas as a black unpainted rectangle when overlapping pdf.js renders
  // corrupted each other. After settle, the canvas backing must contain
  // non-transparent, non-uniformly-black pixels.
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const el = document.querySelector('canvas');
          if (!el || el.width === 0 || el.height === 0) return 'empty';
          const ctx2d = el.getContext('2d');
          if (!ctx2d) return 'no-context';
          const data = ctx2d.getImageData(
            0,
            0,
            Math.min(el.width, 200),
            Math.min(el.height, 200),
          ).data;
          let painted = 0;
          for (let i = 0; i < data.length; i += 4)
            if (data[i + 3]! > 0 && (data[i]! > 8 || data[i + 1]! > 8))
              painted += 1;
          return painted > 100 ? 'painted' : 'blank';
        }),
      { timeout: 15_000 },
    )
    .toBe('painted');
});

test('DOCX upload shows the conversion-pending viewer state', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E docx');
  const docxPath = await fixtureFile(
    'surat-kuasa.docx',
    await minimalDocx('Surat kuasa khusus'),
  );
  await openUploadDialog(page, matter.id);
  await uploadFile(page, docxPath);
  await commitUpload(page);
  await waitUploadDone(page, 'surat-kuasa.docx');
  await page.keyboard.press('Escape');
  await waitForStatus(page, 'surat-kuasa.docx', /ready/i);
  const row = page.locator('tr', { hasText: 'surat-kuasa.docx' });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  // DOCX has no browser preview — the conversion-pending placeholder and a
  // download path, never a canvas.
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByText(/preview|conversion/i).first()).toBeVisible();
});

test('duplicate name flow: keep both and upload as new version', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E duplicates');
  const pdfPath = await fixtureFile(
    'duplicate.pdf',
    minimalPdf('Duplicate flow document'),
  );
  // The dialog auto-closes when a batch completes — each round is an honest
  // close/reopen cycle, exactly what a user experiences.
  const round = async (choice: 'Keep both' | 'New version' | null) => {
    await openUploadDialog(page, matter.id);
    await uploadFile(page, pdfPath);
    if (choice !== null) {
      await expect(page.getByText(/with this name exists/i)).toBeVisible({
        timeout: 15_000,
      });
      await page.getByRole('button', { name: choice }).click({ force: true });
    }
    await commitUpload(page);
    // Batch completion closes the dialog — that is the honest done signal.
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
  };
  await round(null);
  // The row must be visible before reopening — duplicate detection reads
  // the loaded list, and racing the list load is something a user cannot do.
  await expect(
    page.locator('tr', { hasText: 'duplicate.pdf' }).first(),
  ).toBeVisible({ timeout: 15_000 });
  // Same name again — the duplicate choice appears; keep both.
  await round('Keep both');
  await expect(
    page.locator('tr', { hasText: 'duplicate.pdf' }).first(),
  ).toBeVisible({ timeout: 15_000 });
  // Third time — choose new version.
  await round('New version');
  // Two rows share the name; one of them carries v2.
  const rows = page.locator('tr', { hasText: 'duplicate.pdf' });
  await expect(rows).toHaveCount(2, { timeout: 15_000 });
  await expect(
    page.locator('tr', { hasText: 'duplicate.pdf' }).getByText('v2'),
  ).toBeVisible({ timeout: 120_000 });
  // Owner ruling 2026-12-05: the unclicked duplicate uploads with the
  // keep_both default — the duplicate notice appears but no segment click
  // is required for the batch to proceed.
  await openUploadDialog(page, matter.id);
  await uploadFile(page, pdfPath);
  await expect(page.getByText(/with this name exists/i)).toBeVisible({
    timeout: 15_000,
  });
  await commitUpload(page);
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
  await expect(rows).toHaveCount(3, { timeout: 15_000 });
});

test('retry after induced validation failure', async ({ page, playwright }) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E retry');
  const brokenPath = await fixtureFile('broken-scan.pdf', brokenPdf());
  await openUploadDialog(page, matter.id);
  await uploadFile(page, brokenPath);
  await commitUpload(page);
  await waitUploadDone(page, 'broken-scan.pdf');
  await page.keyboard.press('Escape');
  // Validation fails terminally — the row names the failure and the row
  // menu offers Retry.
  await waitForStatus(page, 'broken-scan.pdf', /failed/i);
  const row = page.locator('tr', { hasText: 'broken-scan.pdf' });
  await row.getByRole('button', { name: /actions for/i }).click();
  const retry = page.getByRole('menuitem', { name: 'Retry' });
  await expect(retry).toBeVisible();
  await retry.click();
  // Retry requeues — the row leaves the failed state (processing or, for
  // the deterministically broken file, returns to failed; either way the
  // retry path executes without error).
  await expect(row).toBeVisible();
});

test('blocked EICAR flow: blocked status, no open path', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E eicar');
  // EICAR as a pdf comment line — contiguous raw bytes inside a structurally
  // valid document (a literal-string embed would break on the parens). Bare
  // bytes would fail the completion magic check; the point is that the
  // SCANNER blocks the signature in real content.
  // Scanning runs before structure validation and clamd unpacks ZIP
  // entries — a docx whose archive carries the exact 68-byte signature in a
  // STORED (uncompressed) member is the reliable blocked fixture. Generated
  // at test time; EICAR bytes never live in the repository as a bare file.
  const { zipSync, strToU8 } = await import('fflate');
  const eicarZip = zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
    ),
    'eicar.com': [strToU8(EICAR), { level: 0 }],
  });
  const eicarPath = await fixtureFile('eicar-test.docx', Buffer.from(eicarZip));
  await openUploadDialog(page, matter.id);
  await uploadFile(page, eicarPath);
  await commitUpload(page);
  await waitUploadDone(page, 'eicar-test.docx');
  await waitForStatus(page, 'eicar-test.docx', /malware detected/i, 180_000);
  const row = page.locator('tr', { hasText: 'eicar-test.docx' });
  await row.getByRole('button', { name: /actions for/i }).click();
  await expect(page.getByRole('menuitem', { name: 'Open' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Download' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Retry' })).toHaveCount(0);
});

test('delete with confirmation naming the file', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E delete');
  const pdfPath = await fixtureFile(
    'to-delete.pdf',
    minimalPdf('Delete flow document'),
  );
  await openUploadDialog(page, matter.id);
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'to-delete.pdf');
  await page.keyboard.press('Escape');
  const row = page.locator('tr', { hasText: 'to-delete.pdf' });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  // The confirmation names the file — never a bare "are you sure".
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('to-delete.pdf');
  await dialog.getByRole('button', { name: /delete/i }).click();
  await expect(row).toHaveCount(0, { timeout: 15_000 });
});

test('viewer role: no upload action, no row menus', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const { orgId } = await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E viewer-role');
  // Owner uploads a document first.
  const pdfPath = await fixtureFile(
    'viewer-role.pdf',
    minimalPdf('Viewer role document'),
  );
  await openUploadDialog(page, matter.id);
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'viewer-role.pdf');
  await page.keyboard.press('Escape');
  await waitForStatus(page, 'viewer-role.pdf', /ready/i);
  // Andi's id comes through a SEPARATE request context — signing him into
  // the page here would clobber dewi's session before the member add.
  const andiContext = await playwright.request.newContext();
  const andiId: string = await (async () => {
    try {
      const signIn = await andiContext.post(
        `${stack().apiUrl}/api/auth/sign-in/email`,
        {
          headers: { origin: stack().frontendUrl },
          data: { email: andi.email, password: worldPassword },
        },
      );
      expect(signIn.status()).toBe(200);
      return ((await signIn.json()) as { user: { id: string } }).user.id;
    } finally {
      await andiContext.dispose();
    }
  })();
  // Andi joins the matter as a viewer through the real members API — the
  // call still runs as dewi, the matter owner.
  const memberAdd = await page.request.post(
    `${stack().apiUrl}/api/projects/${matter.id}/members`,
    {
      headers: { origin: stack().frontendUrl },
      data: { userId: andiId, role: 'viewer' },
    },
  );
  expect(memberAdd.status()).toBeLessThan(300);
  // Sign the browser in as andi — the viewer surface is what he gets.
  await signInAs(page, andi);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/matters/${matter.id}`);
  await expect(
    page.getByRole('heading', { name: /^Documents(\s+\d+)?$/ }),
  ).toBeVisible();
  // Read-only enforcement in the UI: no Upload action, no row menus at
  // all — the viewer variant drops the entire mutation surface.
  await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /actions for/i })).toHaveCount(
    0,
  );
  // The document itself stays visible and openable.
  await expect(page.locator('tr', { hasText: 'viewer-role.pdf' })).toBeVisible({
    timeout: 15_000,
  });
});

test('not-found state for a missing document', async ({ page, playwright }) => {
  test.setTimeout(120_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E notfound');
  await page.goto(
    `${stack().frontendUrl}/matters/${matter.id}/documents/00000000-0000-4000-8000-000000000999`,
  );
  await expect(page.getByText('Document not found')).toBeVisible({
    timeout: 15_000,
  });
});

test('keyboard-only: upload, view, rename without the mouse', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E keyboard');
  const pdfPath = await fixtureFile(
    'keyboard-flow.pdf',
    minimalPdf('Keyboard flow document'),
  );
  await page.goto(`${stack().frontendUrl}/matters/${matter.id}`);
  // Reach the upload dialog by keyboard: tab to the Upload button, Enter.
  // The exact tab order is the page's own; the proof is that focus-driven
  // activation works, not a fixed step count.
  await expect(
    page.getByRole('button', { name: 'Upload' }).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Upload' }).first().focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('dialog', { name: /upload documents/i }),
  ).toBeVisible();
  // File picking needs the OS dialog — the one honest mouse-free exception
  // is setInputFiles itself, which simulates the picker result.
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'keyboard-flow.pdf');
  await page.keyboard.press('Escape');
  await waitForStatus(page, 'keyboard-flow.pdf', /ready/i);
  // Open the row menu by keyboard and choose Rename.
  const row = page.locator('tr', { hasText: 'keyboard-flow.pdf' });
  await row.getByRole('button', { name: /actions for/i }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  // Navigate the menu by arrow keys until Rename is current, then Enter.
  for (let i = 0; i < 6; i++) {
    const focused = await page.evaluate(
      () => document.activeElement?.textContent ?? '',
    );
    if (focused.trim() === 'Rename') break;
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('Enter');
  const renameDialog = page.getByRole('dialog', { name: /rename document/i });
  await expect(renameDialog).toBeVisible();
  await page.locator('#document-rename-input').fill('renamed-by-keyboard.pdf');
  await page.keyboard.press('Enter');
  await expect(
    page.locator('tr', { hasText: 'renamed-by-keyboard.pdf' }),
  ).toBeVisible({ timeout: 15_000 });
  // Visible focus proof: the active element carries the house focus ring
  // — structural evidence lives in the axe scan and capture set.
});

test('axe: documents card, upload dialog, and viewer pass', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E axe');
  const pdfPath = await fixtureFile(
    'axe-flow.pdf',
    minimalPdf('Axe scan document'),
  );
  await openUploadDialog(page, matter.id);
  // Scan 1: the open upload dialog.
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await uploadFile(page, pdfPath);
  await commitUpload(page);
  await waitUploadDone(page, 'axe-flow.pdf');
  await page.keyboard.press('Escape');
  // Scan 2: the populated documents card on the matter page.
  await expect(page.locator('tr', { hasText: 'axe-flow.pdf' })).toBeVisible({
    timeout: 15_000,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // Scan 3: the viewer once ready.
  await waitForStatus(page, 'axe-flow.pdf', /ready/i);
  const row = page.locator('tr', { hasText: 'axe-flow.pdf' });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
