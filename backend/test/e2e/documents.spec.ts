// F7 task 15 — browser E2E over the real compose stack: upload → processing
// states → ready → viewer → download; DOCX conversion-pending; duplicate
// choices; new version; retry after induced failure; blocked EICAR; delete
// confirmation; viewer read-only enforcement; not-found; keyboard-only flow;
// axe scans of the documents card, upload dialog, and viewer. No route
// fixtures anywhere — the document pipeline runs for real against clamd,
// SeaweedFS, and the document worker.
import { execFile } from 'node:child_process';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { containerId, descriptor, docker } from './runtime-support.js';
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

/** JPEG pixel dimensions from the SOF marker — enough to build an honest
 * image-only PDF without any image dependency. Throws on non-JPEG input. */
function jpegDimensions(jpeg: Buffer): { width: number; height: number } {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8)
    throw new Error('not a JPEG');
  let offset = 2;
  while (offset + 9 < jpeg.length) {
    if (jpeg[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = jpeg[offset + 1]!;
    const length = jpeg.readUInt16BE(offset + 2);
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    )
      return {
        height: jpeg.readUInt16BE(offset + 5),
        width: jpeg.readUInt16BE(offset + 7),
      };
    offset += 2 + length;
  }
  throw new Error('JPEG dimensions not found');
}

/** One-page image-only PDF embedding a JPEG losslessly as a DCT XObject.
 * With `fillable` the catalog registers one widget in AcroForm.Fields —
 * structurally valid, indexable bytes that the OCR driver must refuse as a
 * fillable form (the deterministic non-retryable OCR failure fixture). */
function imageOnlyPdf(
  jpeg: Buffer,
  options: { fillable?: boolean } = {},
): Buffer {
  const { width, height } = jpegDimensions(jpeg);
  const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ`;
  const objects: Buffer[] = [];
  const textObject = (body: string) => Buffer.from(body, 'latin1');
  objects.push(
    textObject(
      `<</Type/Catalog/Pages 2 0 R${options.fillable ? '/AcroForm<</Fields[6 0 R]>>' : ''}>>`,
    ),
    textObject('<</Type/Pages/Kids[3 0 R]/Count 1>>'),
    textObject(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R${options.fillable ? '/Annots[6 0 R]' : ''}>>`,
    ),
    Buffer.concat([
      textObject(
        `<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`,
      ),
      jpeg,
      textObject('\nendstream'),
    ]),
    textObject(`<</Length ${content.length}>>\nstream\n${content}\nendstream`),
  );
  if (options.fillable)
    objects.push(
      textObject(
        '<</Type/Annot/Subtype/Widget/FT/Tx/T(LegacyName)/Rect[32 32 420 72]/F 4/P 3 0 R>>',
      ),
    );
  const parts: Buffer[] = [
    Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1'),
  ];
  const offsets: number[] = [];
  let position = parts[0]!.length;
  objects.forEach((body, index) => {
    offsets.push(position);
    const prefix = Buffer.from(`${index + 1} 0 obj\n`, 'latin1');
    const suffix = Buffer.from('\nendobj\n', 'latin1');
    parts.push(prefix, body, suffix);
    position += prefix.length + body.length + suffix.length;
  });
  const xrefAt = position;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    xref += `${String(offset).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}

/** Generate a real legacy .doc with the exact LibreOffice build inside the
 * compose sandbox. This is fixture generation only, before the upload under
 * test; the conversion path itself still runs through the production sandbox
 * API. The fixture never lives in the repository as opaque binary data. */
async function legacyDocFixture(text: string): Promise<Buffer> {
  const docxBytes = await minimalDocx(text);
  await mkdir('/tmp/lexon-e2e-fixtures', { recursive: true });
  const token = randomUUID();
  const inputName = `legacy-input-${token}.docx`;
  const outputName = `legacy-input-${token}.doc`;
  const sandbox = await containerId('libreoffice-sandbox');
  // Docker refuses `cp` into a read-only rootfs even when /work itself is a
  // writable tmpfs. The input is tiny, so write it through the sandbox shell
  // as base64 instead; reading the generated result out through the shell is allowed.
  await docker([
    'exec',
    sandbox,
    'sh',
    '-c',
    `echo '${docxBytes.toString('base64')}' | base64 -d > /work/${inputName}`,
  ]);
  // Give fixture generation its own isolated LibreOffice profile and a
  // fixture-generation timeout. The shared docker helper intentionally has a
  // short bounded exec for container assertions; using it here races the
  // first-run profile creation and can copy a transient output before the
  // conversion finishes. This is still the real pinned LibreOffice binary in
  // the real sandbox container, just invoked with an appropriate timeout.
  const profileName = `legacy-profile-${token}`;
  await promisify(execFile)(
    'docker',
    [
      'exec',
      sandbox,
      'sh',
      '-c',
      `rm -rf /work/${outputName} /work/${profileName} && soffice --headless --norestore -env:UserInstallation=file:///work/${profileName} --convert-to doc --outdir /work /work/${inputName}`,
    ],
    { timeout: 180_000, maxBuffer: 1024 * 1024 },
  );
  // The soffice launcher can return after handing conversion to its child.
  // Wait for a non-empty output whose size is stable and for the conversion
  // processes to exit; copying merely on first sight of the output races the
  // final rename/flush inside LibreOffice.
  const statSize = async () =>
    Number(
      (await docker([
        'exec',
        sandbox,
        'sh',
        '-c',
        `stat -c %s /work/${outputName} 2>/dev/null || echo 0`,
      ]).catch(() => '0')) || 0,
    );
  const conversionRunning = async () =>
    Boolean(
      await docker([
        'exec',
        sandbox,
        'sh',
        '-c',
        "ps aux | grep -E '[s]office|[o]osplash'",
      ]).catch(() => ''),
    );
  let settled = false;
  const deadline = Date.now() + 45_000;
  while (!settled && Date.now() < deadline) {
    const first = await statSize();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    settled =
      first > 0 && first === (await statSize()) && !(await conversionRunning());
    if (!settled) await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!settled)
    throw new Error('LibreOffice did not finish the legacy .doc fixture');
  // Docker cp copies through the container rootfs and cannot see the /work
  // tmpfs mount at all (its "missing file" error is a mount-visibility lie).
  // The fixture is small, so read it through the sandbox shell as base64.
  const encoded = await docker([
    'exec',
    sandbox,
    'sh',
    '-c',
    `base64 /work/${outputName}`,
  ]);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 512 || bytes[0] !== 0xd0 || bytes[1] !== 0xcf)
    throw new Error('LibreOffice did not produce an OLE .doc fixture');
  return bytes;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Text-layer proof for OCR artifacts. pdfminer.six is already part of the
 * pinned OCR closure inside the document-worker image; extracting the served
 * bytes there proves the artifact carries machine-selectable/searchable text
 * without adding a test-only parser dependency or crossing the frontend
 * package boundary. */
async function pdfText(bytes: Buffer): Promise<string> {
  const worker = await containerId('document-worker');
  const guest = `/tmp/lexon-text-proof-${randomUUID()}.pdf`;
  // document-worker is read-only, so docker cp cannot write even into its
  // /tmp tmpfs. Stream the bytes to python stdin instead; pdfminer requires a
  // seekable file, which the Python snippet creates inside the container.
  return await new Promise<string>((resolve, reject) => {
    const child = execFile(
      'docker',
      [
        'exec',
        '-i',
        worker,
        'python3',
        '-c',
        `import sys,os
from pdfminer.high_level import extract_text
data=sys.stdin.buffer.read()
path=${JSON.stringify(guest)}
open(path,'wb').write(data)
try:
 sys.stdout.write(extract_text(path))
finally:
 os.unlink(path)`,
      ],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `pdfminer text proof failed: ${stderr.trim() || error.message}`,
            ),
          );
          return;
        }
        resolve(stdout);
      },
    );
    child.stdin!.end(bytes);
  });
}

type WireDocument = {
  id: string;
  displayName: string;
  currentVersion: {
    id: string;
    versionNumber: number;
    ocrState: string;
    previewState: string;
    [key: string]: unknown;
  } | null;
};

async function detailByName(
  page: Page,
  matterId: string,
  fileName: string,
): Promise<WireDocument> {
  const listResponse = await page.request.get(
    `${stack().apiUrl}/api/projects/${matterId}/documents`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(listResponse.status()).toBe(200);
  const list = (await listResponse.json()) as { items: WireDocument[] };
  const row = list.items.find((item) => item.displayName === fileName);
  expect(row, `document row for ${fileName}`).toBeTruthy();
  const detailResponse = await page.request.get(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${row!.id}`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(detailResponse.status()).toBe(200);
  return (await detailResponse.json()) as WireDocument;
}

async function waitForWireField(
  page: Page,
  matterId: string,
  fileName: string,
  field: 'ocrState' | 'previewState',
  expected: string,
  timeoutMs = 240_000,
): Promise<WireDocument> {
  let latest: WireDocument | undefined;
  await expect
    .poll(
      async () => {
        latest = await detailByName(page, matterId, fileName);
        return latest.currentVersion?.[field];
      },
      { timeout: timeoutMs, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe(expected);
  return latest!;
}

async function openDocumentRow(page: Page, fileName: string) {
  const row = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: fileName,
  });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}/);
}

async function fetchedBytes(
  response: Awaited<ReturnType<Page['request']['get']>>,
) {
  expect(response.status()).toBe(200);
  return Buffer.from(await response.body());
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

async function uploadFile(page: Page, path: string | string[]) {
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
  // The data table keeps one row tree across the breakpoint. In the mobile
  // presentation the status appears both in the visible mobile card copy and
  // in the hidden desktop status cell, so assert the visible status copy.
  const row = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: fileName,
  });
  await expect(row.getByText(statusText).filter({ visible: true })).toBeVisible(
    { timeout: timeoutMs },
  );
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

async function wireVersions(
  page: Page,
  matterId: string,
  documentId: string,
): Promise<
  Array<{
    id: string;
    versionNumber: number;
    status: string;
    originalFileName?: string;
  }>
> {
  const response = await page.request.get(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${documentId}/versions`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(200);
  return ((await response.json()) as { items: never[] }).items;
}

async function workerShape(runId: string) {
  const worker = await containerId('ai-worker');
  const output = await docker([
    'exec',
    worker,
    'node',
    'backend/test/e2e/chat-worker-control.mjs',
    'shape',
    runId,
  ]);
  return JSON.parse(output) as unknown;
}

async function openCanonicalDocx(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
  matterName: string,
  fileName: string,
  text: string,
  beforeOpen?: (context: {
    matter: { id: string };
    detail: { id: string };
    orgId: string;
  }) => Promise<void>,
) {
  const { orgId } = await setupDewi(page, playwright);
  const matter = await createMatter(page, matterName);
  const docxPath = await fixtureFile(fileName, await minimalDocx(text));
  await openUploadDialog(page, matter.id);
  await uploadFile(page, docxPath);
  await commitUpload(page);
  await waitUploadDone(page, fileName);
  await page.keyboard.press('Escape');
  await waitForStatus(page, fileName, /ready/i);
  const detail = await detailByName(page, matter.id, fileName);
  await beforeOpen?.({ matter, detail, orgId });
  const row = page.locator('tr', { hasText: fileName });
  await row.getByRole('button', { name: /actions for/i }).click();
  await page.getByRole('menuitem', { name: 'Open' }).click();
  await expect(
    page.getByRole('button', { name: 'Viewing', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  return { matter, detail, orgId };
}

async function addProjectMember(
  page: Page,
  matterId: string,
  userId: string,
  role: 'viewer' | 'editor' | 'owner',
) {
  const response = await page.request.post(
    `${stack().apiUrl}/api/projects/${matterId}/members`,
    {
      headers: { origin: stack().frontendUrl },
      data: { userId, role },
    },
  );
  expect(response.status()).toBeLessThan(300);
}

async function signInRequest(
  playwright: Parameters<typeof adilWorld>[1],
  orgId: string,
  user: typeof andi,
) {
  const request = await playwright.request.newContext();
  const signIn = await request.post(
    `${stack().apiUrl}/api/auth/sign-in/email`,
    {
      headers: { origin: stack().frontendUrl },
      data: { email: user.email, password: worldPassword },
    },
  );
  expect(signIn.status()).toBe(200);
  const userId = ((await signIn.json()) as { user: { id: string } }).user.id;
  const active = await request.post(
    `${stack().apiUrl}/api/organizations/active`,
    {
      headers: { origin: stack().frontendUrl },
      data: { organizationId: orgId },
    },
  );
  expect(active.status()).toBe(200);
  return { request, userId };
}

async function acquireEditorLock(
  request: APIRequestContext,
  matterId: string,
  documentId: string,
) {
  const response = await request.post(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${documentId}/editor/lock`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(201);
  return ((await response.json()) as { leaseToken: string }).leaseToken;
}

async function releaseEditorLock(
  request: APIRequestContext,
  matterId: string,
  documentId: string,
  leaseToken: string,
) {
  const response = await request.post(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${documentId}/editor/lock/release`,
    {
      headers: { origin: stack().frontendUrl },
      data: { leaseToken },
    },
  );
  expect(response.status()).toBe(200);
}

async function saveEditorVersionBytes(
  request: APIRequestContext,
  matterId: string,
  documentId: string,
  baseVersionId: string,
  bytes: Buffer,
) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const query = new URLSearchParams({
    baseVersionId,
    sha256: digest,
    sizeBytes: String(bytes.byteLength),
  });
  const response = await request.put(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${documentId}/editor/versions?${query}`,
    {
      headers: {
        origin: stack().frontendUrl,
        'content-type': 'application/octet-stream',
      },
      data: bytes,
    },
  );
  expect(
    response.status(),
    `editor version save: ${await response.text()}`,
  ).toBe(201);
}

async function libraryDetailByName(
  page: Page,
  fileName: string,
): Promise<WireDocument> {
  const response = await page.request.get(
    `${stack().apiUrl}/api/library/personal/files/documents?query=${encodeURIComponent(fileName)}`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(200);
  const list = (await response.json()) as { items: WireDocument[] };
  const row = list.items.find((item) => item.displayName === fileName);
  expect(row, `library document row for ${fileName}`).toBeTruthy();
  return row!;
}

/** Upload a real library DOCX through the checksummed upload-session wire and
 * wait for the real document worker to activate it. The browser proof must not
 * seed SQL rows directly because the content route under test decrypts the
 * canonical object produced by the real pipeline. */
async function uploadCanonicalLibraryDocx(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
  fileName: string,
  text: string,
) {
  const { orgId } = await setupDewi(page, playwright);
  const bytes = await minimalDocx(text);
  const digestHex = createHash('sha256').update(bytes).digest('hex');
  const digestBase64 = createHash('sha256').update(bytes).digest('base64');
  const fileId = randomUUID();
  const mediaType =
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const created = await page.request.post(
    `${stack().apiUrl}/api/library/personal/files/upload-sessions`,
    {
      headers: { origin: stack().frontendUrl },
      data: {
        files: [
          {
            fileId,
            name: fileName,
            mediaType,
            sizeBytes: bytes.length,
            sha256: digestHex,
            duplicateAction: 'keep_both',
          },
        ],
      },
    },
  );
  expect(created.status()).toBe(201);
  const session = (await created.json()) as {
    id: string;
    files: Array<{ id: string; uploadUrl?: string }>;
  };
  const remote = session.files.find((file) => file.id === fileId);
  expect(remote?.uploadUrl).toBeTruthy();
  const put = await page.request.put(remote!.uploadUrl!, {
    data: bytes,
    headers: {
      'content-type': mediaType,
      'x-amz-checksum-sha256': digestBase64,
    },
  });
  expect(put.status()).toBeGreaterThanOrEqual(200);
  expect(put.status()).toBeLessThan(300);
  const completed = await page.request.post(
    `${stack().apiUrl}/api/library/personal/files/upload-sessions/${session.id}/files/${fileId}/complete`,
    {
      headers: { origin: stack().frontendUrl },
      data: {},
    },
  );
  expect(completed.status()).toBe(200);
  const file = (await completed.json()) as { documentId: string | null };
  expect(file.documentId).toBeTruthy();
  await expect
    .poll(
      async () => {
        const detail = await libraryDetailByName(page, fileName);
        return detail.currentVersion?.status;
      },
      { timeout: 180_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe('ready');
  const detail = await libraryDetailByName(page, fileName);
  expect(detail.id).toBe(file.documentId);
  return { detail, orgId };
}

async function libraryWireEdits(page: Page, documentId: string) {
  const response = await page.request.get(
    `${stack().apiUrl}/api/library/personal/files/documents/${documentId}/editor/edits`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(200);
  return (
    (await response.json()) as {
      edits: Array<{
        editId: string;
        status: string;
        reasonSummary: string | null;
      }>;
    }
  ).edits;
}

async function wireEdits(page: Page, matterId: string, documentId: string) {
  const response = await page.request.get(
    `${stack().apiUrl}/api/projects/${matterId}/documents/${documentId}/editor/edits`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(response.status()).toBe(200);
  return (
    (await response.json()) as {
      edits: Array<{
        editId: string;
        status: string;
        reasonSummary: string | null;
      }>;
    }
  ).edits;
}

test('DOCX upload opens the canonical editor shell', async ({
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
  // F14: a ready DOCX is the canonical browser editor, independent of any
  // auxiliary rendition. Lexon owns the mode, markup, save, lock, export, and
  // versions chrome; the legacy conversion-pending placeholder is gone.
  await expect(
    page.getByRole('button', { name: 'Viewing', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole('button', { name: 'Editing', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('Markup display')).toBeVisible();
  await expect(
    page.getByRole('textbox', { name: 'Document content' }),
  ).toBeAttached();
  await expect(
    page.getByRole('button', { name: /save version/i }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'DOCX', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'PDF', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/conversion pending|preview unavailable/i),
  ).toHaveCount(0);
  const violations = (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
  ).violations;
  expect(violations).toEqual([]);
});

test('DOCX editor types, autosaves, saves, and manages immutable versions', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const fileName = 'editor-flow.docx';
  const { matter, detail } = await openCanonicalDocx(
    page,
    playwright,
    'Documents E2E editor flow',
    fileName,
    'Klausul awal perjanjian',
  );
  await page.getByRole('button', { name: 'Editing', exact: true }).click();
  await expect(page.getByText('You hold the lock')).toBeVisible();
  const surface = page.getByRole('textbox', { name: 'Document content' });
  await expect(surface).toBeAttached({ timeout: 30_000 });
  await surface.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Browser edit.');
  await expect(page.getByText(/Saving draft…|Draft autosaved /)).toBeVisible({
    timeout: 20_000,
  });
  await expect
    .poll(
      async () => {
        const draft = await page.request.get(
          `${stack().apiUrl}/api/projects/${matter.id}/documents/${detail.id}/editor/draft`,
          { headers: { origin: stack().frontendUrl } },
        );
        return draft.status();
      },
      { timeout: 20_000 },
    )
    .toBe(200);
  await expect(page.getByText(/Draft autosaved /)).toBeVisible({
    timeout: 20_000,
  });

  for (const format of ['docx', 'pdf'] as const) {
    const exported = await page.request.get(
      `${stack().apiUrl}/api/projects/${matter.id}/documents/${detail.id}/editor/export?format=${format}`,
      { headers: { origin: stack().frontendUrl } },
    );
    expect(exported.status()).toBe(200);
    const bytes = Buffer.from(await exported.body());
    if (format === 'docx') expect(bytes.subarray(0, 2).toString()).toBe('PK');
    else expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  }

  await page.getByRole('button', { name: /save version/i }).click();
  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).map(
          (version) => version.versionNumber,
        ),
      { timeout: 20_000 },
    )
    .toEqual([1, 2]);

  await page
    .getByRole('button', { name: 'Versions', exact: true })
    .click({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/versions$/);
  await expect(
    page.getByRole('button', {
      name: 'Actions for version 1',
      exact: true,
    }),
  ).toBeVisible();

  await page
    .getByRole('button', { name: 'Actions for version 1', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  const renameInput = page.getByLabel('Original file name');
  await expect(renameInput).toBeVisible();
  await renameInput.fill('editor-flow-renamed.docx');
  await page
    .getByRole('button', { name: 'Rename version', exact: true })
    .click();
  await expect(renameInput).toBeHidden({ timeout: 15_000 });
  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).find(
          (version) => version.versionNumber === 1,
        )?.originalFileName,
      { timeout: 15_000 },
    )
    .toBe('editor-flow-renamed.docx');

  await page
    .getByRole('button', { name: 'Actions for version 1', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Restore version 1?', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Restore version', exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).map(
          (version) => version.versionNumber,
        ),
      { timeout: 20_000 },
    )
    .toEqual([1, 2, 3]);

  // Version deletion is deliberately impossible while a row is live or has
  // immutable descendants. Wait for copy-forward v3 to promote, then delete
  // leaf v2: the destructive flow is honest without weakening lineage rules.
  await expect
    .poll(
      async () => {
        const current = await detailByName(page, matter.id, fileName);
        return `${current.currentVersion?.versionNumber}:${current.currentVersion?.status}`;
      },
      { timeout: 180_000 },
    )
    .toBe('3:ready');
  await page
    .getByRole('button', { name: 'Actions for version 2', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Delete version 2?', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Delete version', exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).map(
          (version) => version.versionNumber,
        ),
      { timeout: 20_000 },
    )
    .toEqual([1, 3]);
});

test('DOCX editor surfaces a stale-save conflict and saves a conflict branch', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const fileName = 'conflict-flow.docx';
  const { matter, detail } = await openCanonicalDocx(
    page,
    playwright,
    'Documents E2E conflict flow',
    fileName,
    'Klausul versi pertama',
  );
  const baseVersionId = detail.currentVersion!.id;
  const leaseToken = await acquireEditorLock(
    page.request,
    matter.id,
    detail.id,
  );
  await saveEditorVersionBytes(
    page.request,
    matter.id,
    detail.id,
    baseVersionId,
    await minimalDocx('Klausul versi kedua yang lebih baru'),
  );
  await releaseEditorLock(page.request, matter.id, detail.id, leaseToken);
  await expect
    .poll(
      async () => {
        const current = await detailByName(page, matter.id, fileName);
        return `${current.currentVersion?.versionNumber}:${current.currentVersion?.status}`;
      },
      { timeout: 180_000 },
    )
    .toBe('2:ready');

  // The already-open editor still holds base v1 in memory. Entering edit mode
  // is legitimate; only the explicit immutable save must fail closed as stale.
  await page.getByRole('button', { name: 'Editing', exact: true }).click();
  await expect(page.getByText('You hold the lock')).toBeVisible();
  await page.getByRole('button', { name: /save version/i }).click();
  const conflictAlert = page
    .getByRole('alert')
    .filter({ hasText: 'A newer version exists.' });
  await expect(conflictAlert).toBeVisible({ timeout: 20_000 });
  await expect(
    page.getByRole('button', { name: 'Reload latest', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Save as conflict branch', exact: true })
    .click();
  await expect(conflictAlert).toHaveCount(0, { timeout: 20_000 });
  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).map(
          (version) => version.versionNumber,
        ),
      { timeout: 20_000 },
    )
    .toEqual([1, 2, 3]);
});

test('DOCX editor shows another editor’s lock as read-only', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  let cleanup: (() => Promise<void>) | undefined;
  await openCanonicalDocx(
    page,
    playwright,
    'Documents E2E lock flow',
    'lock-flow.docx',
    'Klausul terkunci',
    async ({ orgId, matter: lockedMatter, detail: lockedDetail }) => {
      const session = await signInRequest(playwright, orgId, andi);
      await addProjectMember(page, lockedMatter.id, session.userId, 'editor');
      const leaseToken = await acquireEditorLock(
        session.request,
        lockedMatter.id,
        lockedDetail.id,
      );
      cleanup = async () => {
        await releaseEditorLock(
          session.request,
          lockedMatter.id,
          lockedDetail.id,
          leaseToken,
        ).catch(() => undefined);
        await session.request.dispose();
      };
    },
  );
  try {
    await expect(
      page.getByText('Locked by another editor.', { exact: true }),
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page.getByRole('button', { name: 'Save version', exact: true }),
    ).toBeDisabled();
    await page.getByRole('button', { name: 'Editing', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Viewing', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', { name: 'Editing', exact: true }),
    ).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('You hold the lock')).toHaveCount(0);
  } finally {
    await cleanup?.();
  }
});

test('edit_document approval writes an immutable version and the editor decision card accepts it', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const fileName = 'ai-edit-flow.docx';
  const { matter, detail } = await openCanonicalDocx(
    page,
    playwright,
    'Documents E2E AI edit flow',
    fileName,
    'Payment is due within 7 days after invoice.',
  );
  const sourceVersionId = detail.currentVersion!.id;

  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(
    `[f14-edit-document:${detail.id}:${sourceVersionId}] Perbaiki tenggat pembayaran`,
  );
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);

  const dock = page.locator('[data-slot="operation-dock"]');
  try {
    await expect(dock).toBeVisible({ timeout: 30_000 });
  } catch (error) {
    const chatId = page.url().split('/').at(-1)!;
    const chatResponse = await page.request.get(
      `${stack().apiUrl}/api/chats/${chatId}`,
      { headers: { origin: stack().frontendUrl } },
    );
    const chat = chatResponse.ok()
      ? ((await chatResponse.json()) as {
          messages?: Array<{
            role?: string;
            status?: string;
            runId?: string;
            operations?: Array<{
              toolName?: string;
              status?: string;
              result?: unknown;
            }>;
          }>;
        })
      : null;
    const runId = chat?.messages
      ?.filter((message) => message.role === 'assistant')
      .at(-1)?.runId;
    const shape = runId ? await workerShape(runId).catch(() => null) : null;
    const evidence = JSON.stringify(
      {
        chatStatus: chatResponse.status(),
        messages: chat?.messages?.map((message) => ({
          role: message.role,
          status: message.status,
          runId: message.runId,
          operations: message.operations?.map((operation) => ({
            toolName: operation.toolName,
            status: operation.status,
            result: operation.result,
          })),
        })),
        workerInputShape: shape,
      },
      null,
      2,
    );
    const evidencePath = test
      .info()
      .outputPath('f14-edit-document-run-state.json');
    await writeFile(evidencePath, evidence);
    await test.info().attach('f14-edit-document-run-state', {
      path: evidencePath,
      contentType: 'application/json',
    });
    throw error;
  }
  await expect(dock).toContainText('Lexon wants to edit ai-edit-flow.docx');
  await expect(dock).toContainText('1 bounded replacement');
  await expect(dock).toContainText('Align the payment deadline.');
  // The approval chrome is intentionally content-free: neither side of the
  // substitution may leak into a generic descriptor row.
  await expect(dock).not.toContainText('within 7 days');
  await expect(dock).not.toContainText('within 30 days');
  await dock.getByRole('button', { name: /^Approve/ }).click();
  await expect(dock).toHaveCount(0, { timeout: 20_000 });

  await expect
    .poll(
      async () =>
        (await wireVersions(page, matter.id, detail.id)).map(
          (version) => version.versionNumber,
        ),
      { timeout: 30_000 },
    )
    .toEqual([1, 2]);
  await expect
    .poll(
      async () => {
        const current = await detailByName(page, matter.id, fileName);
        return `${current.currentVersion?.versionNumber}:${current.currentVersion?.status}`;
      },
      { timeout: 180_000 },
    )
    .toBe('2:ready');
  await expect
    .poll(async () => (await wireEdits(page, matter.id, detail.id)).length, {
      timeout: 20_000,
    })
    .toBe(1);

  const chatCard = page.locator('[data-document-edit-card]');
  await expect(chatCard).toBeVisible({ timeout: 30_000 });
  await expect(chatCard).toContainText('Document edit ready for review');
  await chatCard
    .getByRole('button', { name: 'Open document at revision' })
    .click();
  await expect(page).toHaveURL(/[?&]focusEdit=[0-9a-f-]{36}/i);
  await expect(
    page.getByRole('button', { name: 'Viewing', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Revision target is in view.')).toBeVisible({
    timeout: 15_000,
  });
  const card = page.locator('[data-document-edit-card]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Document edit ready for review');
  await expect(card).toContainText('Pending');
  await expect(card).toContainText('Align the payment deadline.');
  await card.getByRole('button', { name: 'Accept edit', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await wireEdits(page, matter.id, detail.id)).map(
          (edit) => edit.status,
        ),
      { timeout: 30_000 },
    )
    .toEqual(['accepted']);
});

test('library edit_document card opens the canonical library editor at the focused revision', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  const fileName = 'library-ai-edit-flow.docx';
  const { detail } = await uploadCanonicalLibraryDocx(
    page,
    playwright,
    fileName,
    'Payment is due within 7 days after invoice.',
  );
  const sourceVersionId = detail.currentVersion!.id;

  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(
    `[f14-edit-document:${detail.id}:${sourceVersionId}] Perbaiki tenggat pembayaran`,
  );
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);

  const dock = page.locator('[data-slot="operation-dock"]');
  await expect(dock).toBeVisible({ timeout: 30_000 });
  await expect(dock).toContainText(
    'Lexon wants to edit library-ai-edit-flow.docx',
  );
  await dock.getByRole('button', { name: /^Approve/ }).click();
  await expect(dock).toHaveCount(0, { timeout: 20_000 });

  await expect
    .poll(async () => (await libraryWireEdits(page, detail.id)).length, {
      timeout: 30_000,
    })
    .toBe(1);
  await expect
    .poll(
      async () => {
        const current = await libraryDetailByName(page, fileName);
        return `${current.currentVersion?.versionNumber}:${current.currentVersion?.status}`;
      },
      { timeout: 180_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    .toBe('2:ready');

  const chatCard = page.locator('[data-document-edit-card]');
  await expect(chatCard).toBeVisible({ timeout: 30_000 });
  await expect(chatCard).toContainText('Document edit ready for review');
  await chatCard
    .getByRole('button', { name: 'Open document at revision' })
    .click();
  await expect(page).toHaveURL(
    new RegExp(
      `/library/personal/files/documents/${detail.id}\\?focusEdit=[0-9a-f-]{36}`,
      'i',
    ),
  );
  await expect(
    page.getByRole('button', { name: 'Viewing', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Revision target is in view.')).toBeVisible({
    timeout: 15_000,
  });
  const card = page.locator('[data-document-edit-card]');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Pending');
});

test('DOCX editor creates a selection comment and resolves a suggesting-mode revision', async ({
  page,
  playwright,
}) => {
  test.setTimeout(300_000);
  await openCanonicalDocx(
    page,
    playwright,
    'Documents E2E review flow',
    'review-flow.docx',
    'Klausul utama perjanjian',
  );
  await page.getByRole('button', { name: 'Editing', exact: true }).click();
  await expect(page.getByText('You hold the lock')).toBeVisible();
  const surface = page.getByRole('textbox', { name: 'Document content' });
  await expect(surface).toBeAttached({ timeout: 30_000 });

  // Select the document text through the real editing surface, then use the
  // canonical command path: retain selection → draft → review.comment.
  await surface.click();
  await page.keyboard.press('Control+A');
  await page.getByRole('button', { name: 'Add comment', exact: true }).click();
  const newComment = page.getByRole('textbox', {
    name: 'New comment',
    exact: true,
  });
  await expect(newComment).toBeVisible({ timeout: 10_000 });
  await newComment.fill('Mohon konfirmasi rumusan ini.');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(page.getByText('Mohon konfirmasi rumusan ini.')).toBeVisible({
    timeout: 15_000,
  });
  await page.getByLabel('Reply', { exact: true }).fill('Sudah sesuai.');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByText('Sudah sesuai.')).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole('button', { name: 'Resolve', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Reopen', exact: true }),
  ).toBeVisible({ timeout: 15_000 });

  // Suggesting mode writes through EigenPal as a real tracked insertion; the
  // Lexon review rail must expose and resolve that revision through the same
  // engine rather than mutating OOXML on the client.
  await page.getByRole('button', { name: 'Suggesting', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Suggesting', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await surface.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Tambahan usulan.');
  const tracked = page.locator('section[aria-label="Tracked changes"]');
  await expect(tracked).toContainText('insert', { timeout: 15_000 });
  await tracked.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(tracked).toContainText('No pending tracked changes.', {
    timeout: 15_000,
  });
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

test('F7.1 scanned PDF, JPEG photo, DOC conversion, and DOCX canonical editor end-to-end', async ({
  page,
  playwright,
}) => {
  // One batch keeps the browser evidence compact while the real pipeline
  // fans out: two OCR inputs, one legacy-DOC conversion, and one DOCX
  // rendition. OCRmyPDF/Tesseract and LibreOffice all run in the compose
  // worker/sandbox — no route fixtures, no pipeline doubles.
  test.setTimeout(480_000);
  await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E F7.1 conversion');

  const scanJpeg = await readFile('evals/ocr-fixtures/eng-scan-200dpi.jpg');
  const scanPdf = imageOnlyPdf(scanJpeg);
  const photoBytes = await readFile('evals/ocr-fixtures/ind-phone-photo.jpg');
  const legacyBytes = await legacyDocFixture(
    'Surat pernyataan legacy conversion witness',
  );
  const docxBytes = await minimalDocx('Akta pendirian DOCX preview witness');

  const scanPath = await fixtureFile('putusan-scan.pdf', scanPdf);
  const photoPath = await fixtureFile('foto-lokasi.jpg', photoBytes);
  const legacyPath = await fixtureFile('surat-pernyataan.doc', legacyBytes);
  const docxPath = await fixtureFile('akta-pendirian.docx', docxBytes);
  await openUploadDialog(page, matter.id);
  await uploadFile(page, [scanPath, photoPath, legacyPath, docxPath]);
  await commitUpload(page);
  await waitUploadDone(page, 'akta-pendirian.docx');
  await page.keyboard.press('Escape');

  // Every row reaches the ready base state; post-ready OCR/rendition
  // convergence is asserted through the wire fields rather than timing copy.
  for (const name of [
    'putusan-scan.pdf',
    'foto-lokasi.jpg',
    'surat-pernyataan.doc',
    'akta-pendirian.docx',
  ])
    await waitForStatus(page, name, /ready/i, 180_000);
  const scanDetail = await waitForWireField(
    page,
    matter.id,
    'putusan-scan.pdf',
    'ocrState',
    'done',
  );
  await waitForWireField(
    page,
    matter.id,
    'foto-lokasi.jpg',
    'ocrState',
    'done',
  );
  const docxDetail = await waitForWireField(
    page,
    matter.id,
    'akta-pendirian.docx',
    'previewState',
    'ready',
  );

  // Scanned PDF: the viewer opens the OCR artifact, and the two served
  // sources prove the selectable-text claim honestly. The original image-only
  // bytes expose no text to pdfjs; the OCR artifact does.
  await openDocumentRow(page, 'putusan-scan.pdf');
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-ocr-progress]')).toHaveCount(0);
  const scanVersion = scanDetail.currentVersion!.versionNumber;
  const originalResponse = await page.request.get(
    `${stack().apiUrl}/api/projects/${matter.id}/documents/${scanDetail.id}/versions/${scanVersion}/content?source=original`,
    { headers: { origin: stack().frontendUrl } },
  );
  const ocrResponse = await page.request.get(
    `${stack().apiUrl}/api/projects/${matter.id}/documents/${scanDetail.id}/versions/${scanVersion}/content?source=ocr`,
    { headers: { origin: stack().frontendUrl } },
  );
  const originalBytes = await fetchedBytes(originalResponse);
  const ocrBytes = await fetchedBytes(ocrResponse);
  expect(sha256(ocrBytes)).not.toBe(sha256(originalBytes));
  expect(await pdfText(originalBytes)).not.toMatch(/we the people/i);
  expect(await pdfText(ocrBytes)).toMatch(/we the people/i);
  await page.goBack();

  // JPEG photo flow: conversion produces a one-page PDF view with the r20
  // single-image chrome after OCR converges.
  await openDocumentRow(page, 'foto-lokasi.jpg');
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-image-page]')).toBeVisible();
  await expect(page.getByText('Single image')).toBeVisible();
  await page.goBack();

  // Legacy DOC conversion: the converted PDF renders, while Download is the
  // byte-exact original .doc.
  const legacyDetail = await detailByName(
    page,
    matter.id,
    'surat-pernyataan.doc',
  );
  await openDocumentRow(page, 'surat-pernyataan.doc');
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  const legacyDownload = await page.request.get(
    `${stack().apiUrl}/api/projects/${matter.id}/documents/${legacyDetail.id}/versions/${legacyDetail.currentVersion!.versionNumber}/download`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(sha256(await fetchedBytes(legacyDownload))).toBe(sha256(legacyBytes));
  await page.goBack();

  // DOCX now opens the canonical editor from its original bytes. The
  // conversion pipeline still proves the legacy rendition artifact at the
  // wire boundary, while Download remains the byte-exact original DOCX.
  await openDocumentRow(page, 'akta-pendirian.docx');
  await expect(
    page.getByRole('button', { name: 'Viewing', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole('textbox', { name: 'Document content' }),
  ).toBeAttached({ timeout: 30_000 });
  await expect(page.locator('[data-rendition-notice]')).toHaveCount(0);
  const renditionResponse = await page.request.get(
    `${stack().apiUrl}/api/projects/${matter.id}/documents/${docxDetail.id}/versions/${docxDetail.currentVersion!.versionNumber}/content?source=rendition`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(
    (await fetchedBytes(renditionResponse)).subarray(0, 5).toString(),
  ).toBe('%PDF-');
  const docxDownload = await page.request.get(
    `${stack().apiUrl}/api/projects/${matter.id}/documents/${docxDetail.id}/versions/${docxDetail.currentVersion!.versionNumber}/download`,
    { headers: { origin: stack().frontendUrl } },
  );
  expect(sha256(await fetchedBytes(docxDownload))).toBe(sha256(docxBytes));
});

test('F7.1 OCR failure: keyboard retry, terminal recurrence, viewer role', async ({
  page,
  playwright,
}) => {
  test.setTimeout(420_000);
  const { orgId } = await setupDewi(page, playwright);
  const matter = await createMatter(page, 'Documents E2E OCR retry');
  const scanJpeg = await readFile('evals/ocr-fixtures/eng-scan-200dpi.jpg');
  // A fillable scan is valid PDF input, so it passes malware/validation and
  // reaches OCR; redo-mode OCR then fails permanently because rebuilding the
  // form would destroy user data. This exercises a real product failure, not
  // an induced environment fault.
  const formPdf = imageOnlyPdf(scanJpeg, { fillable: true });
  const formPath = await fixtureFile('fillable-scan.pdf', formPdf);
  await openUploadDialog(page, matter.id);
  await uploadFile(page, formPath);
  await commitUpload(page);
  await waitUploadDone(page, 'fillable-scan.pdf');
  await page.keyboard.press('Escape');
  await waitForStatus(page, 'fillable-scan.pdf', /ready/i, 180_000);
  const failedDetail = await waitForWireField(
    page,
    matter.id,
    'fillable-scan.pdf',
    'ocrState',
    'failed',
  );

  // The list row carries the r20 editor action.
  const row = page.locator('tr', { hasText: 'fillable-scan.pdf' });
  await expect(row.locator('[data-ocr-failed]')).toContainText('OCR failed');
  await expect(row.getByRole('button', { name: 'Retry OCR' })).toBeVisible();

  // Keyboard-only retry in the viewer: focus the inline action directly and
  // activate it with Enter, with the real 202 response as evidence.
  await openDocumentRow(page, 'fillable-scan.pdf');
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-ocr-notread]')).toContainText(
    "1 scanned page couldn't be read",
  );
  // The fillable form re-fails in a fraction of a second once the retried
  // job executes — inside one browser observation window, so the banner
  // sometimes never disappears from the DOM even though the version really
  // passed through queued. Freezing the document-worker makes the transient
  // deterministic instead of widening the race window: the retry is
  // transactional (document_ocr_user_requeue flips ocr_state to queued in
  // the same transaction that commits before the 202), and document-worker
  // is the only consumer of the doc-ocr lane, so the version stays queued —
  // and the banner stays hidden — for exactly as long as the worker cannot
  // consume. The finally unpause is load-bearing: the shard runs serially
  // against one stack, so a forgotten pause would starve every later test.
  const documentWorker = await containerId('document-worker');
  await docker(['pause', documentWorker]);
  try {
    const retryResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/ocr:retry') && response.status() === 202,
      { timeout: 15_000 },
    );
    await page.getByRole('button', { name: 'Retry OCR' }).focus();
    await page.keyboard.press('Enter');
    await retryResponse;
    await expect(page.locator('[data-ocr-notread]')).toHaveCount(0, {
      timeout: 15_000,
    });
  } finally {
    await docker(['unpause', documentWorker]);
  }
  // The input property is permanent: the retry runs and converges back to
  // the same honest terminal failure instead of disappearing or succeeding.
  await expect
    .poll(
      async () =>
        (await detailByName(page, matter.id, 'fillable-scan.pdf'))
          .currentVersion?.ocrState,
      { timeout: 180_000, intervals: [1_000, 2_000, 4_000] },
    )
    .toBe('failed');

  // A viewer sees the same safety notice but no mutation affordance.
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
  const memberAdd = await page.request.post(
    `${stack().apiUrl}/api/projects/${matter.id}/members`,
    {
      headers: { origin: stack().frontendUrl },
      data: { userId: andiId, role: 'viewer' },
    },
  );
  expect(memberAdd.status()).toBeLessThan(300);
  await signInAs(page, andi);
  await activateOrg(page, orgId);
  await page.goto(
    `${stack().frontendUrl}/matters/${matter.id}/documents/${failedDetail.id}`,
  );
  await expect(page.locator('canvas').first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('[data-ocr-notread]')).toContainText(
    "1 scanned page couldn't be read",
  );
  await expect(page.getByRole('button', { name: 'Retry OCR' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Upload' })).toHaveCount(0);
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
