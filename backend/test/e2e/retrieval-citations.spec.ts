// F8 task 8 — browser E2E over the real compose stack for retrieval-grounded
// answers and citations. Documents upload through the real browser/API and the
// real pipeline chunks them; only the model is scripted. Assertions wait for
// terminal answer/document states, never transient streaming or indexing text.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { containerId, descriptor, docker } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import { authenticateApi } from './identity-support.js';
import {
  adilWorld,
  andi,
  dewi,
  signInAs,
  worldPassword,
} from './matter-state-fixtures.js';
import {
  CITATION_JUMP_PAGE,
  citationAgreementPdf,
  expectCitationJumpLanding,
  pagedTextPdf,
} from './citation-agreement-fixture.js';

const stack = () => descriptor();

function brokenPdf(): Buffer {
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('this is not a valid pdf structure at all'.repeat(20)),
  ]);
}

/** Minimal valid DOCX for the composer-upload golden path. Generated with
 * fflate through the backend dependency exactly as the document suite does. */
async function minimalDocx(text: string): Promise<Buffer> {
  const { zipSync, strToU8 } = await import('fflate');
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rels),
      'word/document.xml': strToU8(documentXml),
    }),
  );
}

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

/** One-page image-only PDF embedding a JPEG losslessly. OCR then produces the
 * searchable text layer through the real document worker. */
function imageOnlyPdf(jpeg: Buffer): Buffer {
  const { width, height } = jpegDimensions(jpeg);
  const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ`;
  const objects: Buffer[] = [];
  const textObject = (body: string) => Buffer.from(body, 'latin1');
  objects.push(
    textObject('<</Type/Catalog/Pages 2 0 R>>'),
    textObject('<</Type/Pages/Kids[3 0 R]/Count 1>>'),
    textObject(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${width} ${height}]/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>`,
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

async function fixtureFile(name: string, body: Buffer): Promise<string> {
  const dir = '/tmp/lexon-e2e-fixtures';
  await mkdir(dir, { recursive: true });
  const path = `${dir}/${name}`;
  await writeFile(path, body);
  return path;
}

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

async function activateOrg(page: Page, orgId: string) {
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
}

async function setupDewi(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
) {
  const { orgId } = await adilWorld(page, playwright);
  const userId = await signInAs(page, dewi);
  await activateOrg(page, orgId);
  await gotoWorkspace(page, 'Dewi');
  return { orgId, userId };
}

async function createIsolatedRetrievalOrg(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
  unique: string,
) {
  // The shared Kantor Hukum Adil world is reused by the visual specs, whose
  // documents remain searchable in that org. Retrieval assertions need an
  // empty document corpus, so Dewi owns a fresh org here and Andi joins it
  // through the real invitation path for the shared-chat denial check.
  const created = await api(page, '/api/organizations', {
    data: {
      name: `F8 Retrieval ${unique}`,
      slug: `f8-retrieval-${unique}`,
    },
    expected: 201,
  });
  const { id: orgId } = (await created.json()) as { id: string };
  await activateOrg(page, orgId);
  const invitation = await api(
    page,
    `/api/organizations/${orgId}/invitations`,
    {
      data: { email: andi.email, role: 'member' },
      expected: 201,
    },
  );
  const { id: invitationId } = (await invitation.json()) as { id: string };
  const recipient = await playwright.request.newContext();
  try {
    const headers = { origin: stack().frontendUrl };
    const signIn = await recipient.post(
      `${stack().apiUrl}/api/auth/sign-in/email`,
      {
        headers,
        data: { email: andi.email, password: worldPassword },
      },
    );
    expect(signIn.status()).toBe(200);
    const accepted = await recipient.post(
      `${stack().apiUrl}/api/invitations/${invitationId}/accept`,
      { headers, data: {} },
    );
    expect(accepted.status()).toBe(200);
  } finally {
    await recipient.dispose();
  }
  return orgId;
}

async function setupSoloUser(page: Page) {
  const email = `f8-zero-${randomUUID()}@example.test`;
  const headers = await authenticateApi(page.request, {
    name: 'Zero Coverage User',
    email,
  });
  const onboarded = await page.request.post(
    `${stack().apiUrl}/api/identity/onboarding/complete`,
    { headers, data: {} },
  );
  expect(onboarded.status()).toBe(204);
  const created = await page.request.post(
    `${stack().apiUrl}/api/organizations`,
    {
      headers,
      data: {
        name: `Zero Coverage ${randomUUID().slice(0, 8)}`,
        slug: `zero-${randomUUID().slice(0, 8)}`,
      },
    },
  );
  expect(created.status()).toBe(201);
  const { id: orgId } = (await created.json()) as { id: string };
  await api(page, '/api/organizations/active', {
    data: { organizationId: orgId },
  });
  await gotoWorkspace(page, 'Zero');
  return { orgId };
}

async function createMatter(page: Page, name: string) {
  const response = await api(page, '/api/projects', {
    data: { name },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function uploadFilesInMatter(
  page: Page,
  matterId: string,
  paths: readonly string[],
) {
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(
    page.getByRole('heading', { name: /^Documents(\s+\d+)?$/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Upload' }).first().click();
  await expect(
    page.getByRole('dialog', { name: /upload documents/i }),
  ).toBeVisible();
  await page.getByLabel('Choose files to upload').setInputFiles([...paths]);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Upload', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 30_000 });
  await page.keyboard.press('Escape');
}

async function waitForStatus(
  page: Page,
  fileName: string,
  statusText: string | RegExp,
  timeoutMs = 180_000,
) {
  const row = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: fileName,
  });
  await expect(row.getByText(statusText)).toBeVisible({ timeout: timeoutMs });
}

type WireDocument = {
  id: string;
  displayName: string;
  currentVersion: {
    id: string;
    versionNumber: number;
    status: string;
    ocrState: string;
    previewState: string;
  } | null;
};

async function detailByName(
  page: Page,
  matterId: string,
  fileName: string,
): Promise<WireDocument> {
  const listResponse = await api(page, `/api/projects/${matterId}/documents`);
  const list = (await listResponse.json()) as { items: WireDocument[] };
  const row = list.items.find((item) => item.displayName === fileName);
  expect(row, `document row for ${fileName}`).toBeTruthy();
  const detailResponse = await api(
    page,
    `/api/projects/${matterId}/documents/${row!.id}`,
  );
  return (await detailResponse.json()) as WireDocument;
}

async function waitForWireField(
  page: Page,
  matterId: string,
  fileName: string,
  field: 'ocrState' | 'previewState',
  expected: string,
  timeoutMs = 240_000,
) {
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

async function sendPrompt(page: Page, prompt: string) {
  await page.goto(`${stack().frontendUrl}/workspace`);
  const composer = page.getByRole('textbox', { name: 'Message input' });
  await expect(composer).toBeVisible();
  await composer.fill(prompt);
  await composer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i);
  return new URL(page.url()).pathname.split('/').at(-1)!;
}

async function openCitationPopover(page: Page, ordinal = 1) {
  const pill = page.locator('[data-citation-pill]').nth(ordinal - 1);
  await expect(pill).toBeVisible({ timeout: 30_000 });
  const popover = page.locator('[data-citation-popover]').first();
  await expect(async () => {
    await pill.click({ timeout: 1000 });
    await expect(popover).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  return popover;
}

test.describe.configure({ mode: 'serial' });

test('retrieval answers render verified, Indonesian, hallucinated, OCR, and denied citation states end-to-end', async ({
  page,
  playwright,
}) => {
  test.setTimeout(600_000);
  await setupDewi(page, playwright);
  const unique = randomUUID().slice(0, 8);
  const orgId = await createIsolatedRetrievalOrg(page, playwright, unique);
  const matterId = await createMatter(page, `Retrieval citations ${unique}`);
  const englishName = `english-retrieval-${unique}.pdf`;
  const indonesianName = `indonesian-retrieval-${unique}.pdf`;
  const scanName = `ocr-scan-${unique}.pdf`;

  const englishPath = await fixtureFile(englishName, citationAgreementPdf());
  const indonesianPath = await fixtureFile(
    indonesianName,
    pagedTextPdf([
      [
        'Perjanjian ini dibuat oleh para pihak dalam rangka kerja sama.',
        'Klausul pengalihan kerja memerlukan persetujuan tertulis dari para pihak.',
        'Ketentuan ini berlaku dan tidak mengurangi hak yang diberikan undang undang.',
        'Setiap pemberitahuan disampaikan kepada para pihak dengan itikad baik.',
      ],
    ]),
  );
  const scanJpeg = await readFile('evals/ocr-fixtures/eng-scan-200dpi.jpg');
  const scanPath = await fixtureFile(scanName, imageOnlyPdf(scanJpeg));

  await uploadFilesInMatter(page, matterId, [
    englishPath,
    indonesianPath,
    scanPath,
  ]);
  await waitForStatus(page, englishName, /ready/i);
  await waitForStatus(page, indonesianName, /ready/i);
  await waitForStatus(page, scanName, /ready/i);

  // English retrieval → verified pill → popover → viewer page jump.
  const verifiedChatId = await sendPrompt(
    page,
    `[f8-retrieval:verified] indemnification ceiling survives termination [f8-case:${unique}]`,
  );
  await expect(page.locator('[data-search-activity]').first()).toContainText(
    /Searched all accessible documents:/,
    { timeout: 60_000 },
  );
  const firstPill = page.locator('[data-citation-pill]').first();
  await expect(firstPill).toBeVisible({ timeout: 60_000 });
  await expect(firstPill).toHaveAttribute(
    'aria-label',
    new RegExp(
      `Citation 1: ${englishName.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}, verified`,
    ),
  );
  const verifiedPopover = await openCitationPopover(page);
  await expect(verifiedPopover).toContainText(englishName);
  await expect(verifiedPopover).toContainText(
    'Verified — matches the document text',
  );
  await expect(verifiedPopover).toContainText(
    'indemnification ceiling survives termination',
  );
  await verifiedPopover
    .getByRole('link', { name: `Open ${englishName} at this citation` })
    .click();
  // The jump must actually jump: the cited chunk sits mid-document on page
  // 3 of the multi-page agreement, never on page 1, and the URL carries both
  // the page and the bounding-box anchor of the citation.
  await expect(page).toHaveURL(
    new RegExp(
      `/matters/${matterId}/documents/[0-9a-f-]{36}\\?page=${CITATION_JUMP_PAGE}&`,
    ),
  );
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30_000 });
  await expectCitationJumpLanding(page);
  // Proof the highlight is page-scoped rather than always painted: leaving
  // the cited page removes the highlight entirely.
  await page.getByRole('button', { name: 'First page' }).click();
  await expect(page.getByLabel('Page number')).toHaveValue('1');
  await expect(page.locator('[data-citation-highlight]')).toHaveCount(0);

  // Indonesian-language content is indexed with the Indonesian configuration
  // and recalled by an Indonesian query through the same retrieval path.
  await sendPrompt(
    page,
    `[f8-retrieval:verified] klausul pengalihan kerja memerlukan persetujuan tertulis [f8-case:${unique}]`,
  );
  const indonesianPill = page.locator('[data-citation-pill]').first();
  await expect(indonesianPill).toBeVisible({ timeout: 60_000 });
  const indonesianPopover = await openCitationPopover(page);
  await expect(indonesianPopover).toContainText(indonesianName);
  await expect(indonesianPopover).toContainText(
    'Klausul pengalihan kerja memerlukan persetujuan tertulis',
  );
  await expect(indonesianPopover).toContainText(
    'Verified — matches the document text',
  );

  // A real chunk reference with a fabricated quote remains unverified and
  // carries the red treatment instead of pretending certainty.
  await sendPrompt(
    page,
    `[f8-retrieval:hallucinated] indemnification ceiling survives termination [f8-case:${unique}]`,
  );
  const badPill = page.locator('[data-citation-unverified]').first();
  await expect(badPill).toBeVisible({ timeout: 60_000 });
  const badPopover = await openCitationPopover(page);
  await expect(badPopover).toContainText('Unverified');
  await expect(badPopover).toContainText(
    'This passage was not found in the document text — check the source before relying on it.',
  );

  // OCR low confidence is metadata on the already-OCRed chunk. The scan itself
  // is real OCR output; the confidence flag is then forced for a deterministic
  // UI fixture because the production OCR-quality threshold is measured in the
  // OCR integration/eval lanes, not re-measured in a browser test.
  const scanDetail = await waitForWireField(
    page,
    matterId,
    scanName,
    'ocrState',
    'done',
  );
  const scanVersionId = scanDetail.currentVersion!.id;
  await expect
    .poll(async () =>
      psql(
        `SELECT count(*) FROM app.document_chunks WHERE document_version_id='${scanVersionId}'`,
      ),
    )
    .not.toBe('0');
  await psql(
    `UPDATE app.document_chunks SET ocr_low_confidence=true WHERE document_version_id='${scanVersionId}'`,
  );
  await sendPrompt(
    page,
    `[f8-retrieval:ocr] we the people [f8-case:${unique}]`,
  );
  const ocrPill = page.locator('[data-citation-pill]').first();
  await expect(ocrPill).toBeVisible({ timeout: 60_000 });
  const ocrPopover = await openCitationPopover(page);
  await expect(ocrPopover).toContainText(scanName);
  await expect(ocrPopover).toContainText(
    'This page has low-confidence OCR; compare the scan before relying on exact wording.',
  );

  // A shared-chat reader can see the answer's citation metadata, but document
  // click-through re-authorizes independently and lands on the standard
  // existence-hiding denied state for a cross-matter document.
  const andiRequest = await playwright.request.newContext();
  let andiId: string;
  try {
    const signIn = await andiRequest.post(
      `${stack().apiUrl}/api/auth/sign-in/email`,
      {
        headers: { origin: stack().frontendUrl },
        data: { email: andi.email, password: worldPassword },
      },
    );
    expect(signIn.status()).toBe(200);
    andiId = ((await signIn.json()) as { user: { id: string } }).user.id;
  } finally {
    await andiRequest.dispose();
  }
  // Return the browser session to Dewi before granting the share.
  await signInAs(page, dewi);
  await activateOrg(page, orgId);
  // Shares are collection resources created for each recipient; the API
  // contract returns 201 (covered by the chat-shares integration tests).
  await api(page, `/api/chats/${verifiedChatId}/shares`, {
    data: { userIds: [andiId] },
    expected: 201,
  });
  await signInAs(page, andi);
  await activateOrg(page, orgId);
  await page.goto(`${stack().frontendUrl}/chats/${verifiedChatId}`);
  const deniedPill = page.locator('[data-citation-pill]').first();
  await expect(deniedPill).toBeVisible({ timeout: 30_000 });
  const deniedPopover = await openCitationPopover(page);
  await deniedPopover
    .getByRole('link', { name: `Open ${englishName} at this citation` })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Document not found' }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByText(
      'This document was deleted, or you do not have access to it. Ask the matter owner if you expected to see it.',
    ),
  ).toBeVisible();
});

test('zero-coverage retrieval shows the dedicated honesty warning and never absence-proof framing', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await setupSoloUser(page);
  const unique = randomUUID().slice(0, 8);
  const matterId = await createMatter(page, `Zero coverage ${unique}`);
  const brokenName = `broken-zero-${unique}.pdf`;
  const brokenPath = await fixtureFile(brokenName, brokenPdf());
  await uploadFilesInMatter(page, matterId, [brokenPath]);
  await waitForStatus(page, brokenName, /failed/i);

  await sendPrompt(
    page,
    `[f8-retrieval:zero] force majeure keadaan memaksa [f8-case:${unique}]`,
  );
  const row = page.locator('[data-search-activity]').first();
  await expect(row).toContainText('No matches', { timeout: 60_000 });
  await expect(page.locator('[data-coverage-warning]')).toHaveText(
    /1 of 1 document is not yet searchable — 0 still indexing, 1 failed\./,
    { timeout: 30_000 },
  );
  await expect(page.locator('[data-citation-pill]')).toHaveCount(0);
  const assistant = page.locator('[data-role="assistant"]').last();
  await expect(assistant).toContainText(
    'This is not proof the clause is absent',
  );
  await expect(assistant).not.toContainText('does not contain the clause');
});

test('composer uploads answer in a matter and land in personal Library root for standalone chats', async ({
  page,
  playwright,
}) => {
  test.setTimeout(600_000);
  await setupDewi(page, playwright);
  const unique = randomUUID().slice(0, 8);
  await createIsolatedRetrievalOrg(page, playwright, `upload-${unique}`);

  // Matter golden path: upload from the matter composer, wait for the
  // user-visible Ready state, send, and verify that the new matter document is
  // searchable enough to ground the generated citation.
  const matterId = await createMatter(page, `Composer upload ${unique}`);
  const matterFileName = 'Perjanjian-Sewa-Kantor.docx';
  const uploadedMatterFileName = `${unique}-${matterFileName}`;
  const matterPath = await fixtureFile(
    uploadedMatterFileName,
    await minimalDocx(
      'Klausul pengalihan kerja memerlukan persetujuan tertulis dari para pihak.',
    ),
  );
  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  const matterComposer = page.getByRole('textbox', {
    name: 'Start a chat in this matter',
  });
  await expect(matterComposer).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"]').last().setInputFiles(matterPath);
  const matterChip = page.locator('[data-composer-upload]', {
    hasText: matterFileName,
  });
  await expect(matterChip).toBeVisible({ timeout: 15_000 });
  await expect(matterChip).toContainText(/Uploading|Processing/, {
    timeout: 30_000,
  });
  // Extraction time in the full malware/OCR stack is environment-dependent.
  // The golden path therefore waits for the same user-visible readiness state
  // a patient user would see; the bounded in-flight wait itself is covered by
  // backend integration and worker unit tests.
  await expect(matterChip).toContainText('Ready', { timeout: 180_000 });
  await matterComposer.fill(
    `[f8-retrieval:verified] klausul pengalihan kerja memerlukan persetujuan tertulis [f8-case:${unique}]`,
  );
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i, {
    timeout: 30_000,
  });
  await expect(page.locator('[data-search-activity]').first()).toContainText(
    /Searched all accessible documents:/,
    { timeout: 180_000 },
  );
  const matterPill = page.locator('[data-citation-pill]').first();
  await expect(matterPill).toBeVisible({ timeout: 60_000 });
  await expect(matterPill).toHaveAttribute(
    'aria-label',
    new RegExp(`Citation 1: ${uploadedMatterFileName}, verified`),
  );

  // The upload belongs to the matter, not merely to the chat message.
  const matterDocument = await detailByName(
    page,
    matterId,
    uploadedMatterFileName,
  );
  expect(matterDocument.currentVersion?.status).toBe('ready');

  // Standalone golden path: the workspace composer upload lands in the root
  // of Dewi's personal Library, then answers through the same bounded wait.
  const personalFileName = `standalone-upload-${unique}.pdf`;
  const personalPath = await fixtureFile(
    personalFileName,
    pagedTextPdf([
      [
        'Pasal perlindungan pembayaran menyatakan bahwa jaminan tetap berlaku setelah pengakhiran.',
        'Ketentuan tambahan tidak mengurangi hak para pihak menurut undang undang.',
      ],
    ]),
  );
  await page.goto(`${stack().frontendUrl}/workspace`);
  const workspaceComposer = page.getByRole('textbox', {
    name: 'Message input',
  });
  await expect(workspaceComposer).toBeVisible();
  await page.getByRole('button', { name: 'Attach a document' }).click();
  await page.locator('input[type="file"]').last().setInputFiles(personalPath);
  const personalChip = page.locator('[data-composer-upload]', {
    hasText: personalFileName,
  });
  await expect(personalChip).toBeVisible({ timeout: 15_000 });
  await expect(personalChip).toContainText(/Uploading|Processing/, {
    timeout: 30_000,
  });
  await expect(personalChip).toContainText('Ready', { timeout: 180_000 });
  await workspaceComposer.fill(
    `[f8-retrieval:verified] jaminan tetap berlaku setelah pengakhiran [f8-case:${unique}]`,
  );
  await workspaceComposer.press('Enter');
  await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/i, {
    timeout: 30_000,
  });
  await expect(page.locator('[data-search-activity]').first()).toContainText(
    /Searched all accessible documents:/,
    { timeout: 180_000 },
  );
  const personalPill = page.locator('[data-citation-pill]').first();
  await expect(personalPill).toBeVisible({ timeout: 60_000 });
  await expect(personalPill).toHaveAttribute(
    'aria-label',
    new RegExp(`Citation 1: ${personalFileName}, verified`),
  );

  // Root placement and own-uploader attribution are user-visible in Library.
  await page.goto(`${stack().frontendUrl}/library/personal/files`);
  const libraryRow = page.locator('tr, [data-slot="data-mobile-row"]', {
    hasText: personalFileName,
  });
  await expect(libraryRow).toBeVisible({ timeout: 30_000 });
  await expect(libraryRow).toContainText('Dewi Lestari');
  await expect(libraryRow).not.toContainText('Former member');
  await expect
    .poll(
      async () => {
        const response = await api(
          page,
          '/api/library/personal/files/folders?sort=uploaded&limit=20',
        );
        const body = (await response.json()) as {
          folder: unknown;
          documents: {
            items: Array<{ displayName: string; folderId: string | null }>;
          };
        };
        return body.documents.items.find(
          (item) => item.displayName === personalFileName,
        )?.folderId;
      },
      { timeout: 30_000 },
    )
    .toBeNull();
});
