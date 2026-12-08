// F7.2 task 12 — browser E2E over the real compose stack for the library
// flows: folder create/rename in personal and firm scope, exact-count cascade
// deletion (including the deterministic count-mismatch refresh), dialog and
// HTML5 drag-and-drop moves, copy-to-matter refusal surfacing, bulk selection
// capped by the server, preset browsing/import, matter folder navigation and
// deep links, and firm-member read-only enforcement. Assertions target stable
// end states; processing is polled only where a real copy source must be ready.
import { createHash, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { containerId, descriptor, docker } from './runtime-support.js';
import { gotoWorkspace } from './brand-visual-world.js';
import { adilWorld, andi, dewi, signInAs } from './matter-state-fixtures.js';

const stack = () => descriptor();

/** Minimal but structurally valid one-page text PDF — correct xref offsets so
 * strict parsers accept it. Kept local to this spec so the library flow tests
 * do not import another test module. */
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

async function setupUser(
  page: Page,
  playwright: Parameters<typeof adilWorld>[1],
  user: typeof dewi,
) {
  const { orgId } = await adilWorld(page, playwright);
  const userId = await signInAs(page, user);
  await activateOrg(page, orgId);
  await gotoWorkspace(page, user.name.split(' ')[0]!);
  return { orgId, userId };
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

const sqlString = (value: string) => `'${value.replaceAll("'", "''")}'`;
const sqlNullable = (value: string | null | undefined) =>
  value ? sqlString(value) : 'NULL';

async function createLibraryFolder(
  page: Page,
  scope: 'personal' | 'firm',
  kind: 'files' | 'templates',
  name: string,
  parentId?: string,
) {
  const response = await api(page, `/api/library/${scope}/${kind}/folders`, {
    data: {
      name,
      ...(parentId === undefined ? {} : { parentId }),
    },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

async function createMatterFolder(
  page: Page,
  projectId: string,
  name: string,
  parentId?: string,
) {
  const response = await api(page, `/api/projects/${projectId}/folders`, {
    data: {
      name,
      ...(parentId === undefined ? {} : { parentId }),
    },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

/** Seed a document row directly. This is fixture data for UI flows; copy
 * sources that must decrypt real bytes are instead created through the real
 * upload-session API below. */
async function seedDocument({
  orgId,
  userId,
  name,
  projectId,
  libraryScope,
  libraryKind,
  libraryOwnerUserId,
  folderId,
}: {
  orgId: string;
  userId: string;
  name: string;
  projectId?: string;
  libraryScope?: 'personal' | 'firm';
  libraryKind?: 'files' | 'templates';
  libraryOwnerUserId?: string | null;
  folderId?: string | null;
}): Promise<string> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const bytes = minimalPdf(`fixture ${name}`);
  const digest = createHash('sha256').update(bytes).digest('hex');
  await psql(`
INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
VALUES('${orgId}','${documentId}',${sqlNullable(projectId)},${sqlNullable(libraryScope)},${sqlNullable(libraryKind)},${sqlNullable(libraryOwnerUserId ?? null)},${sqlNullable(folderId ?? null)},'${userId}',${sqlString(name)},1,now(),now());
INSERT INTO app.document_versions(org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id,activated_at)
VALUES('${orgId}','${versionId}','${documentId}',1,${sqlString(name)},'application/pdf',${bytes.length},decode('${digest}','hex'),NULL,'failed','${userId}',NULL);
UPDATE app.documents SET current_version_id='${versionId}' WHERE org_id='${orgId}' AND id='${documentId}';
`);
  return documentId;
}

/** Bulk fixture insertion for the server-cap test. It keeps the hundred-row
 * fixture inside one postgres round trip instead of spending minutes in docker
 * exec startup overhead; every row is still ordinary committed database state. */
async function seedPersonalLibraryDocuments({
  orgId,
  userId,
  names,
}: {
  orgId: string;
  userId: string;
  names: string[];
}) {
  const statements: string[] = [];
  for (const [index, name] of names.entries()) {
    const documentId = randomUUID();
    const versionId = randomUUID();
    const bytes = minimalPdf(`fixture ${name}`);
    const digest = createHash('sha256').update(bytes).digest('hex');
    statements.push(
      `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at) VALUES('${orgId}','${documentId}',NULL,'personal','files','${userId}',NULL,'${userId}',${sqlString(name)},1,now()+interval '1 millisecond' * ${index},now());`,
      `INSERT INTO app.document_versions(org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id,activated_at) VALUES('${orgId}','${versionId}','${documentId}',1,${sqlString(name)},'application/pdf',${bytes.length},decode('${digest}','hex'),NULL,'failed','${userId}',NULL);`,
      `UPDATE app.documents SET current_version_id='${versionId}' WHERE org_id='${orgId}' AND id='${documentId}';`,
    );
  }
  await psql(statements.join('\n'));
}

/** Create a real library document through the upload-session wire, including
 * the checksummed Seaweed PUT and completion mutation. This is the honest
 * fixture for copy-through-quarantine. */
async function uploadLibraryDocument(
  page: Page,
  scope: 'personal' | 'firm',
  kind: 'files' | 'templates',
  name: string,
) {
  const bytes = minimalPdf(`library copy source ${name}`);
  const digestHex = createHash('sha256').update(bytes).digest('hex');
  const digestBase64 = createHash('sha256').update(bytes).digest('base64');
  const fileId = randomUUID();
  const created = await api(
    page,
    `/api/library/${scope}/${kind}/upload-sessions`,
    {
      data: {
        files: [
          {
            fileId,
            name,
            mediaType: 'application/pdf',
            sizeBytes: bytes.length,
            sha256: digestHex,
            duplicateAction: 'keep_both',
          },
        ],
      },
      expected: 201,
    },
  );
  const session = (await created.json()) as {
    id: string;
    files: Array<{ id: string; uploadUrl?: string }>;
  };
  const remote = session.files.find((file) => file.id === fileId);
  expect(remote?.uploadUrl).toBeTruthy();
  const put = await page.request.put(remote!.uploadUrl!, {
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
    `/api/library/${scope}/${kind}/upload-sessions/${session.id}/files/${fileId}/complete`,
    { method: 'POST', data: {}, expected: 200 },
  );
  const file = (await completed.json()) as { documentId: string | null };
  expect(file.documentId).toBeTruthy();
  return file.documentId!;
}

async function waitDocumentStatus(documentId: string, status: string) {
  await expect
    .poll(
      async () =>
        psql(
          `SELECT v.status FROM app.document_versions v JOIN app.documents d ON d.org_id=v.org_id AND d.current_version_id=v.id WHERE d.id='${documentId}'`,
        ),
      { timeout: 120_000, intervals: [500, 1000, 2000] },
    )
    .toBe(status);
}

async function createMatter(page: Page, name: string) {
  const response = await api(page, '/api/projects', {
    data: { name },
    expected: 201,
  });
  return ((await response.json()) as { id: string }).id;
}

const rowWithText = (page: Page, text: string) =>
  page.locator('tr, [data-slot="data-mobile-row"]', { hasText: text });

async function selectRow(page: Page, label: string) {
  await page.getByRole('checkbox', { name: label }).click();
}

test.describe.configure({ mode: 'serial' });

test.beforeEach(() => test.setTimeout(300_000));

test('creates and renames folders in personal and firm scope, then cascade-deletes with exact fresh counts', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);

  await page.goto(`${stack().frontendUrl}/library/personal/files`);
  await page.getByRole('button', { name: 'New folder' }).first().click();
  await page.getByLabel('Folder name').fill(`Personal alpha ${unique}`);
  await page.getByRole('button', { name: 'Create folder' }).click();
  await expect(
    rowWithText(page, `Personal alpha ${unique}`).first(),
  ).toBeVisible();
  await page
    .getByRole('button', { name: `Actions for Personal alpha ${unique}` })
    .click();
  await page.getByRole('menuitem', { name: 'Rename folder' }).click();
  await page.getByLabel('Folder name').fill(`Personal renamed ${unique}`);
  await page.getByRole('button', { name: 'Rename folder' }).click();
  await expect(
    rowWithText(page, `Personal renamed ${unique}`).first(),
  ).toBeVisible();

  await page.goto(`${stack().frontendUrl}/library/firm/files`);
  await page.getByRole('button', { name: 'New folder' }).first().click();
  await page.getByLabel('Folder name').fill(`Firm alpha ${unique}`);
  await page.getByRole('button', { name: 'Create folder' }).click();
  await expect(rowWithText(page, `Firm alpha ${unique}`).first()).toBeVisible();
  await page
    .getByRole('button', { name: `Actions for Firm alpha ${unique}` })
    .click();
  await page.getByRole('menuitem', { name: 'Rename folder' }).click();
  await page.getByLabel('Folder name').fill(`Firm renamed ${unique}`);
  await page.getByRole('button', { name: 'Rename folder' }).click();
  await expect(
    rowWithText(page, `Firm renamed ${unique}`).first(),
  ).toBeVisible();

  // Deterministic cascade fixture: root + child + three documents. The folder
  // rows are created through the real API; documents are terminal fixture rows
  // because the F7.2 UI slice does not expose library upload-into-folder controls.
  const rootName = `Cascade root ${unique}`;
  const childName = `Cascade child ${unique}`;
  const rootId = await createLibraryFolder(page, 'personal', 'files', rootName);
  const childId = await createLibraryFolder(
    page,
    'personal',
    'files',
    childName,
    rootId,
  );
  await seedDocument({
    orgId,
    userId,
    libraryScope: 'personal',
    libraryKind: 'files',
    libraryOwnerUserId: userId,
    folderId: rootId,
    name: `cascade-one-${unique}.pdf`,
  });
  for (const name of [
    `cascade-two-${unique}.pdf`,
    `cascade-three-${unique}.pdf`,
  ])
    await seedDocument({
      orgId,
      userId,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: userId,
      folderId: childId,
      name,
    });

  await page.goto(`${stack().frontendUrl}/library/personal/files`);
  await page.getByRole('button', { name: `Actions for ${rootName}` }).click();
  await page.getByRole('menuitem', { name: 'Delete folder' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByText('2 folders, 3 documents')).toBeVisible();

  // Insert one more document after the counts were enumerated. The server must
  // reject the stale exact-count confirmation with 409; the dialog refreshes
  // instead of deleting a partially-counted tree.
  await seedDocument({
    orgId,
    userId,
    libraryScope: 'personal',
    libraryKind: 'files',
    libraryOwnerUserId: userId,
    folderId: childId,
    name: `cascade-late-${unique}.pdf`,
  });
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(
    dialog.getByText(
      'The counts changed while this dialog was open. Review the refreshed impact and confirm again.',
    ),
  ).toBeVisible();
  await expect(dialog.getByText('2 folders, 4 documents')).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete permanently' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(rowWithText(page, rootName)).toHaveCount(0);
  await expect
    .poll(async () =>
      psql(
        `SELECT count(*) FROM app.folders WHERE org_id='${orgId}' AND id IN ('${rootId}','${childId}')`,
      ),
    )
    .toBe('0');

  // Document deletion uses the explicit selected-count dialog. The exact-count
  // server protocol exists for folder cascades; document rows are deleted by id
  // and any per-item refusal would remain visible with retry.
  const deleteNames = [`delete-one-${unique}.pdf`, `delete-two-${unique}.pdf`];
  for (const name of deleteNames)
    await seedDocument({
      orgId,
      userId,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: userId,
      name,
    });
  await page.goto(`${stack().frontendUrl}/library/personal/files`);
  await selectRow(page, `Select ${deleteNames[0]}`);
  await selectRow(page, `Select ${deleteNames[1]}`);
  await page
    .getByRole('toolbar', { name: 'Selected rows' })
    .getByRole('button', { name: 'Delete' })
    .click();
  const deleteDialog = page.getByRole('alertdialog');
  await expect(deleteDialog.getByText('Delete 2 documents?')).toBeVisible();
  await expect(
    deleteDialog.getByText('2 documents', { exact: true }),
  ).toBeVisible();
  await deleteDialog.getByRole('button', { name: 'Delete documents' }).click();
  await expect(deleteDialog).not.toBeVisible();
  await expect(rowWithText(page, deleteNames[0]!)).toHaveCount(0);
  await expect(rowWithText(page, deleteNames[1]!)).toHaveCount(0);
  await expect
    .poll(async () =>
      psql(
        `SELECT count(*) FROM app.documents WHERE org_id='${orgId}' AND display_name IN ('${deleteNames[0]!}','${deleteNames[1]!}') AND deleted_at IS NOT NULL`,
      ),
    )
    .toBe('2');
});

test('moves documents through the keyboard-operated folder dialog and by native drag-and-drop', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);
  const targetName = `Target ${unique}`;
  const targetId = await createLibraryFolder(
    page,
    'personal',
    'files',
    targetName,
  );
  const folderDragName = `Folder payload ${unique}`;
  const folderDragId = await createLibraryFolder(
    page,
    'personal',
    'files',
    folderDragName,
  );
  const keyboardName = `keyboard-move-${unique}.pdf`;
  const dragName = `drag-move-${unique}.pdf`;
  for (const name of [keyboardName, dragName])
    await seedDocument({
      orgId,
      userId,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: userId,
      name,
    });

  await page.goto(`${stack().frontendUrl}/library/personal/files`);
  await selectRow(page, `Select ${keyboardName}`);
  await page.getByRole('button', { name: 'Move to…' }).click();
  const moveDialog = page.getByRole('dialog');
  await expect(moveDialog.getByText('Move 1 item to…')).toBeVisible();
  const tree = moveDialog.getByRole('tree', { name: 'Folder picker' });
  await expect(
    moveDialog.getByRole('treeitem', { name: new RegExp(targetName) }),
  ).toBeVisible();
  await tree.click();
  // Keyboard typeahead jumps to the unique Target folder; Enter completes the
  // destination selection without a pointer click on the tree row.
  await page.keyboard.press('T');
  await page.keyboard.press('Enter');
  await moveDialog.getByRole('button', { name: 'Move here' }).click();
  await expect(moveDialog).not.toBeVisible();
  await expect(rowWithText(page, keyboardName)).toHaveCount(0);
  await expect
    .poll(async () =>
      psql(
        `SELECT folder_id FROM app.documents WHERE org_id='${orgId}' AND display_name='${keyboardName}'`,
      ),
    )
    .toBe(targetId);

  await rowWithText(page, targetName).first().click();
  await expect(rowWithText(page, keyboardName).first()).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Library breadcrumbs' })
    .getByRole('button', { name: 'Files' })
    .click();

  const source = rowWithText(page, dragName).first();
  const target = rowWithText(page, targetName).first();
  await expect(source).toBeVisible();
  await expect(target).toBeVisible();
  await source.dragTo(target);
  await expect(rowWithText(page, dragName)).toHaveCount(0);
  await expect
    .poll(async () =>
      psql(
        `SELECT folder_id FROM app.documents WHERE org_id='${orgId}' AND display_name='${dragName}'`,
      ),
    )
    .toBe(targetId);

  // Folder rows use the same native drag-and-drop move path; dropping a folder
  // reparents its whole subtree through the folder move endpoint.
  const folderSource = rowWithText(page, folderDragName).first();
  await expect(folderSource).toBeVisible();
  await folderSource.dragTo(target);
  await expect(rowWithText(page, folderDragName)).toHaveCount(0);
  await expect
    .poll(async () =>
      psql(
        `SELECT parent_id FROM app.folders WHERE org_id='${orgId}' AND id='${folderDragId}'`,
      ),
    )
    .toBe(targetId);
  await target.click();
  await expect(rowWithText(page, dragName).first()).toBeVisible();
  await expect(rowWithText(page, folderDragName).first()).toBeVisible();
});

test('copies library documents into a matter and leaves per-item refusals visible with retry', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);
  const matterName = `Library copy matter ${unique}`;
  const matterId = await createMatter(page, matterName);
  const readyName = `copy-ready-${unique}.pdf`;
  const refusedName = `copy-not-ready-${unique}.pdf`;
  const readyId = await uploadLibraryDocument(
    page,
    'personal',
    'templates',
    readyName,
  );
  await waitDocumentStatus(readyId, 'ready');
  await seedDocument({
    orgId,
    userId,
    libraryScope: 'personal',
    libraryKind: 'templates',
    libraryOwnerUserId: userId,
    name: refusedName,
  });

  await page.goto(`${stack().frontendUrl}/library/personal/templates`);
  await selectRow(page, `Select ${readyName}`);
  await selectRow(page, `Select ${refusedName}`);
  await page.getByRole('button', { name: 'Copy to matter' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Copy 2 documents to a matter')).toBeVisible();
  await dialog.getByLabel('Search matters').fill(matterName);
  await dialog.getByRole('option', { name: new RegExp(matterName) }).click();
  // The root tree row is the first destination row; clicking it selects the
  // matter root deterministically before the copy button enables.
  await dialog.locator('[data-copy-folder-row="root"]').click();
  await dialog.getByRole('button', { name: 'Copy to matter' }).last().click();
  await expect(dialog.getByText('1 copied · 1 refused')).toBeVisible();
  await expect(dialog.getByText(refusedName)).toBeVisible();
  await expect(
    dialog.getByText(/the source document is still being prepared/i),
  ).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: 'Retry refused' }),
  ).toBeVisible();

  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await expect(rowWithText(page, readyName).first()).toBeVisible();
});

test('selects bulk rows and selects all flat search matches only up to the server cap', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);
  const prefix = `capflow-${unique}`;
  await seedPersonalLibraryDocuments({
    orgId,
    userId,
    names: Array.from(
      { length: 105 },
      (_, index) => `${prefix}-${String(index).padStart(3, '0')}.pdf`,
    ),
  });

  await page.goto(
    `${stack().frontendUrl}/library/personal/files?query=${encodeURIComponent(prefix)}`,
  );
  await expect(rowWithText(page, `${prefix}-104.pdf`).first()).toBeVisible();
  await selectRow(page, `Select ${prefix}-104.pdf`);
  const bar = page.getByRole('toolbar', { name: 'Selected rows' });
  await expect(bar).toContainText('1 selected');
  await bar.getByRole('button', { name: 'Select all matching' }).click();
  await expect(bar).toContainText('100 selected');
  await expect(
    page.getByText(
      'Only the first 100 matching documents are selected (server cap).',
    ),
  ).toBeVisible();
});

test('browses preset metadata and imports a catalog preset into personal Templates', async ({
  page,
  playwright,
}) => {
  await setupUser(page, playwright, dewi);
  const presetsResponse = await api(page, '/api/library/presets');
  const preset = (
    (await presetsResponse.json()) as {
      items: Array<{
        id: string;
        title: string;
        fileName: string;
        sha256: string;
      }>;
    }
  ).items[0];
  expect(preset).toBeTruthy();

  await page.goto(`${stack().frontendUrl}/library/personal/templates`);
  await page.getByRole('button', { name: 'Preset catalog' }).click();
  await page.getByLabel('Search preset catalog').fill(preset!.title);
  await expect(page.getByText(preset!.fileName).first()).toBeVisible();
  await page.getByRole('button', { name: 'Preview' }).first().click();
  const metadata = page.getByRole('dialog');
  await expect(metadata.getByText(preset!.sha256)).toBeVisible();
  await metadata.getByRole('button', { name: 'Close' }).first().click();
  await page
    .getByRole('button', { name: /^Import$/ })
    .first()
    .click();
  const importDialog = page.getByRole('dialog');
  await importDialog
    .getByRole('button', { name: 'Import to personal Templates' })
    .click();
  await expect(importDialog).not.toBeVisible();
  await page.getByRole('button', { name: 'Back to Templates' }).click();
  await expect(rowWithText(page, preset!.fileName).first()).toBeVisible();
});

test('navigates matter folders by rows, breadcrumbs, deep link, and missing-folder fallback', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);
  const matterId = await createMatter(page, `Folder navigation ${unique}`);
  const rootName = `Contracts ${unique}`;
  const childName = `Signed ${unique}`;
  const rootId = await createMatterFolder(page, matterId, rootName);
  const childId = await createMatterFolder(page, matterId, childName, rootId);
  const documentName = `matter-folder-${unique}.pdf`;
  await seedDocument({
    orgId,
    userId,
    projectId: matterId,
    folderId: childId,
    name: documentName,
  });

  await page.goto(`${stack().frontendUrl}/matters/${matterId}`);
  await rowWithText(page, rootName).first().click();
  await expect(page).toHaveURL(new RegExp(`\\?folder=${rootId}`));
  await rowWithText(page, childName).first().click();
  await expect(page).toHaveURL(new RegExp(`\\?folder=${childId}`));
  const breadcrumbs = page.getByRole('navigation', {
    name: 'Matter folder breadcrumbs',
  });
  await expect(breadcrumbs.getByText(rootName)).toBeVisible();
  await expect(breadcrumbs.getByText(childName)).toBeVisible();
  await expect(rowWithText(page, documentName).first()).toBeVisible();

  // The same terminal state is reachable directly through the deep link.
  await page.goto(
    `${stack().frontendUrl}/matters/${matterId}?folder=${childId}`,
  );
  await expect(rowWithText(page, documentName).first()).toBeVisible();
  await expect(breadcrumbs.getByText(childName)).toBeVisible();

  await breadcrumbs.getByRole('button', { name: rootName }).click();
  await expect(page).toHaveURL(new RegExp(`\\?folder=${rootId}`));
  await expect(rowWithText(page, childName).first()).toBeVisible();
  await breadcrumbs.getByRole('button', { name: 'Documents' }).click();
  await expect(page).not.toHaveURL(/folder=/);
  await expect(rowWithText(page, rootName).first()).toBeVisible();

  await page.goto(
    `${stack().frontendUrl}/matters/${matterId}?folder=${randomUUID()}`,
  );
  await expect(
    page.getByText(
      'That folder is no longer available. Showing the matter root.',
    ),
  ).toBeVisible();
  await expect(rowWithText(page, rootName).first()).toBeVisible();
});

test('enforces read-only firm-library surfaces for an ordinary firm member', async ({
  page,
  playwright,
}) => {
  const { orgId, userId } = await setupUser(page, playwright, dewi);
  const unique = randomUUID().slice(0, 8);
  const folderName = `Member readable ${unique}`;
  const documentName = `member-readable-${unique}.pdf`;
  const folderId = await createLibraryFolder(page, 'firm', 'files', folderName);
  // Firm documents are ownerless at container level; uploaded_by still records
  // the writer, while library_owner_user_id must remain NULL by invariant.
  await seedDocument({
    orgId,
    userId,
    libraryScope: 'firm',
    libraryKind: 'files',
    libraryOwnerUserId: null,
    folderId,
    name: documentName,
  });

  const andiId = await signInAs(page, andi);
  expect(andiId).toBeTruthy();
  await activateOrg(page, orgId);
  await gotoWorkspace(page, 'Andi');
  await page.goto(`${stack().frontendUrl}/library/firm/files`);
  await expect(rowWithText(page, folderName).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'New folder' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: `Actions for ${folderName}` }),
  ).toHaveCount(0);
  // Selection itself remains available because copying a readable firm document
  // into a writable matter is a read operation on the library. The read-only
  // boundary is enforced by the absence of move/delete/rename mutation controls.
  await expect(
    page.getByRole('checkbox', { name: `Select folder ${folderName}` }),
  ).toBeVisible();

  await rowWithText(page, folderName).first().click();
  await expect(rowWithText(page, documentName).first()).toBeVisible();
  const documentCheckbox = page.getByRole('checkbox', {
    name: `Select ${documentName}`,
  });
  await expect(documentCheckbox).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Actions for ${documentName}` }),
  ).toHaveCount(0);
  await documentCheckbox.click();
  const bar = page.getByRole('toolbar', { name: 'Selected rows' });
  await expect(
    bar.getByRole('button', { name: 'Copy to matter' }),
  ).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Move to…' })).toHaveCount(0);
  await expect(bar.getByRole('button', { name: 'Delete' })).toHaveCount(0);

  const forbidden = await page.request.fetch(
    `${stack().apiUrl}/api/library/firm/files/folders`,
    {
      method: 'POST',
      headers: { origin: stack().frontendUrl },
      data: { name: `member-write-${unique}` },
    },
  );
  expect(forbidden.status()).toBe(403);
});
