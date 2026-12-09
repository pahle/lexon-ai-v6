// F7.2 task 8 — upload-into-folder and directory-tree materialization.
// These integration tests run the real API, PostgreSQL RLS/migrations, and S3
// presigned-upload path. Folder fixtures are direct migrator SQL because task
// 3's folder CRUD routes are a separate integration branch; production behavior
// under test never bypasses the lexon_app RLS path.
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

const password = 'Upload-directory-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 directory probe\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

function fileInput(overrides: Record<string, unknown> = {}) {
  return {
    fileId: randomUUID(),
    name: 'brief.pdf',
    mediaType: 'application/pdf',
    sizeBytes: pdfBytes.byteLength,
    sha256: sha256hex(pdfBytes),
    duplicateAction: 'keep_both',
    ...overrides,
  };
}

type SessionFile = {
  id: string;
  uploadUrl?: string;
  state: string;
  refusalReason: string | null;
  documentId: string | null;
  documentVersionId: string | null;
  relative_path?: string | null;
};

type UploadSession = {
  id: string;
  projectId: string | null;
  folderId?: string | null;
  libraryScope?: 'personal' | 'firm' | null;
  libraryKind?: 'files' | 'templates' | null;
  libraryOwnerUserId?: string | null;
  state: string;
  files: SessionFile[];
};

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-upload-directory-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
  const pools = createPlatformPools(services);
  const security = securityHarness(proof);
  const switching = new OrganizationSwitchService(
    new IdentitySessionService(proof.integration),
  );
  async function activate(user: { cookieHeaders: Headers }, orgId: string) {
    await security.identity(user.cookieHeaders, (identity) =>
      switching.select(identity, orgId),
    );
  }
  async function signIn(name: string) {
    return proof.signIn({
      body: { name, email: `${randomUUID()}@example.test`, password },
    });
  }
  async function scenario(options: { member?: boolean } = {}) {
    const owner = await signIn('Upload owner');
    const member = options.member ? await signIn('Library member') : null;
    const memberIds = [owner.userId];
    if (member) memberIds.push(member.userId);
    const team = await organizations.seedTeam(memberIds);
    if (member) {
      const memberRow = team.members[1];
      if (!memberRow) throw new Error('Member fixture missing');
      await organizations.mutateMember(memberRow.id, 'demote');
    }
    await activate(owner, team.id);
    if (member) await activate(member, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Directory upload matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    return { owner, member, team, projectId: project.id };
  }
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  function createSession(
    actor: { cookieHeaders: Headers },
    projectId: string,
    files: unknown[] = [fileInput()],
    folderId?: string,
  ) {
    return fetch(`${origin}/api/projects/${projectId}/upload-sessions`, {
      method: 'POST',
      headers: jsonHeaders(actor.cookieHeaders),
      body: JSON.stringify({
        ...(folderId ? { folderId } : {}),
        files,
      }),
    });
  }
  function createLibrarySession(
    actor: { cookieHeaders: Headers },
    scope: 'personal' | 'firm',
    kind: 'files' | 'templates',
    files: unknown[] = [fileInput()],
    folderId?: string,
  ) {
    return fetch(`${origin}/api/library/${scope}/${kind}/upload-sessions`, {
      method: 'POST',
      headers: jsonHeaders(actor.cookieHeaders),
      body: JSON.stringify({
        ...(folderId ? { folderId } : {}),
        files,
      }),
    });
  }
  async function insertFolder(input: {
    orgId: string;
    projectId?: string | null;
    libraryScope?: 'personal' | 'firm' | null;
    libraryKind?: 'files' | 'templates' | null;
    libraryOwnerUserId?: string | null;
    parentId?: string | null;
    name: string;
    createdByUserId: string;
    id?: string;
  }) {
    const id = input.id ?? randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        input.orgId,
        id,
        input.projectId ?? null,
        input.libraryScope ?? null,
        input.libraryKind ?? null,
        input.libraryOwnerUserId ?? null,
        input.parentId ?? null,
        input.name,
        input.createdByUserId,
      ],
    );
    return id;
  }
  async function put(file: SessionFile) {
    if (!file.uploadUrl) throw new Error('Session file has no upload URL');
    const response = await fetch(file.uploadUrl, {
      method: 'PUT',
      headers: {
        'content-type': 'application/pdf',
        'x-amz-checksum-sha256': Buffer.from(
          sha256hex(pdfBytes),
          'hex',
        ).toString('base64'),
      },
      body: pdfBytes,
    });
    expect(response.status).toBe(200);
  }
  return {
    origin,
    proof,
    organizations,
    pools,
    scenario,
    signIn,
    activate,
    jsonHeaders,
    createSession,
    createLibrarySession,
    insertFolder,
    put,
    async close() {
      await app.close();
      await pools.close();
    },
  };
}

type Boot = Awaited<ReturnType<typeof boot>>;

async function createOk(
  api: Boot,
  actor: { cookieHeaders: Headers },
  input: {
    projectId?: string;
    scope?: 'personal' | 'firm';
    kind?: 'files' | 'templates';
    files?: unknown[];
    folderId?: string;
  },
): Promise<UploadSession> {
  const response = input.projectId
    ? await api.createSession(
        actor,
        input.projectId,
        input.files ?? [fileInput()],
        input.folderId,
      )
    : await api.createLibrarySession(
        actor,
        input.scope ?? 'personal',
        input.kind ?? 'files',
        input.files ?? [fileInput()],
        input.folderId,
      );
  expect(response.status).toBe(201);
  return (await response.json()) as UploadSession;
}

function completeProject(
  api: Boot,
  actor: { cookieHeaders: Headers },
  projectId: string,
  sessionId: string,
  fileId: string,
) {
  return fetch(
    `${api.origin}/api/projects/${projectId}/upload-sessions/${sessionId}/files/${fileId}/complete`,
    { method: 'POST', headers: api.jsonHeaders(actor.cookieHeaders) },
  );
}

function completeLibrary(
  api: Boot,
  actor: { cookieHeaders: Headers },
  scope: 'personal' | 'firm',
  kind: 'files' | 'templates',
  sessionId: string,
  fileId: string,
) {
  return fetch(
    `${api.origin}/api/library/${scope}/${kind}/upload-sessions/${sessionId}/files/${fileId}/complete`,
    { method: 'POST', headers: api.jsonHeaders(actor.cookieHeaders) },
  );
}

async function folderRows(api: Boot, orgId: string) {
  const result = await api.pools.migrator.query<{
    id: string;
    parent_id: string | null;
    name: string;
  }>(
    `SELECT id,parent_id,name FROM app.folders
      WHERE org_id=$1 ORDER BY name,id`,
    [orgId],
  );
  return result.rows;
}

async function documentRows(api: Boot, orgId: string) {
  const result = await api.pools.migrator.query<{
    id: string;
    folder_id: string | null;
    project_id: string | null;
    library_scope: string | null;
    library_kind: string | null;
    library_owner_user_id: string | null;
  }>(
    `SELECT id,folder_id,project_id,library_scope,library_kind,library_owner_user_id
       FROM app.documents WHERE org_id=$1 ORDER BY id`,
    [orgId],
  );
  return result.rows;
}

test('matter sessions validate folder binding and completion places the document inside it', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team, projectId } = await api.scenario();
    const missing = await api.createSession(
      owner,
      projectId,
      [fileInput()],
      randomUUID(),
    );
    expect(missing.status).toBe(422);
    const folderId = await api.insertFolder({
      orgId: team.id,
      projectId,
      name: 'Matter folder',
      createdByUserId: owner.userId,
    });
    const session = await createOk(api, owner, {
      projectId,
      folderId,
      files: [fileInput()],
    });
    expect(session.projectId).toBe(projectId);
    expect(session.folderId).toBe(folderId);
    const file = session.files[0]!;
    await api.put(file);
    const complete = await completeProject(
      api,
      owner,
      projectId,
      session.id,
      file.id,
    );
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as SessionFile).state).toBe('completed');
    const documents = await documentRows(api, team.id);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      folder_id: folderId,
      project_id: projectId,
    });
  } finally {
    await api.close();
  }
});

test('personal library sessions carry the library container, bind folders, complete, and audit library facts', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    const folderId = await api.insertFolder({
      orgId: team.id,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
      name: 'Personal precedents',
      createdByUserId: owner.userId,
    });
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      folderId,
      files: [fileInput({ relative_path: 'brief.pdf' })],
    });
    expect(session.projectId).toBeNull();
    expect(session.folderId).toBe(folderId);
    expect(session.libraryScope).toBe('personal');
    expect(session.libraryKind).toBe('files');
    expect(session.libraryOwnerUserId).toBe(owner.userId);
    expect(session.files[0]?.relative_path).toBe('brief.pdf');
    const get = await fetch(
      `${api.origin}/api/library/personal/files/upload-sessions/${session.id}`,
      { headers: owner.cookieHeaders },
    );
    expect(get.status).toBe(200);
    const fetched = (await get.json()) as UploadSession;
    expect(fetched.files[0]?.uploadUrl).toBeUndefined();
    const file = session.files[0]!;
    await api.put(file);
    const complete = await completeLibrary(
      api,
      owner,
      'personal',
      'files',
      session.id,
      file.id,
    );
    expect(complete.status).toBe(200);
    expect(((await complete.json()) as SessionFile).state).toBe('completed');
    const sessionRow = await api.pools.migrator.query<{
      project_id: string | null;
      library_scope: string | null;
      library_kind: string | null;
      library_owner_user_id: string | null;
      folder_id: string | null;
    }>(
      `SELECT project_id,library_scope,library_kind,library_owner_user_id,folder_id
         FROM app.document_upload_sessions WHERE org_id=$1 AND id=$2`,
      [team.id, session.id],
    );
    expect(sessionRow.rows[0]).toMatchObject({
      project_id: null,
      library_scope: 'personal',
      library_kind: 'files',
      library_owner_user_id: owner.userId,
      folder_id: folderId,
    });
    const documents = await documentRows(api, team.id);
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      folder_id: folderId,
      project_id: null,
      library_scope: 'personal',
      library_kind: 'files',
      library_owner_user_id: owner.userId,
    });
    const audit = await api.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
        WHERE org_id=$1 AND type='document.uploaded.v1'`,
      [team.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.metadata).toMatchObject({
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
    });
    expect(audit.rows[0]!.metadata.projectId).toBeUndefined();
  } finally {
    await api.close();
  }
});

test('firm library upload creation requires owner or administrator write access', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, member } = await api.scenario({ member: true });
    const ownerCreated = await api.createLibrarySession(
      owner,
      'firm',
      'templates',
    );
    expect(ownerCreated.status).toBe(201);
    const memberCreated = await api.createLibrarySession(
      member!,
      'firm',
      'templates',
    );
    expect(memberCreated.status).toBe(403);
  } finally {
    await api.close();
  }
});

test('directory files materialize one tree under concurrent completions and emit id-only folder audits', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    const first = fileInput({
      name: 'one.pdf',
      relative_path: 'Drop/inside/one.pdf',
    });
    const second = fileInput({
      name: 'two.pdf',
      relative_path: 'Drop/inside/two.pdf',
    });
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      files: [first, second],
    });
    expect(session.files.map((file) => file.relative_path).sort()).toEqual([
      'Drop/inside/one.pdf',
      'Drop/inside/two.pdf',
    ]);
    for (const file of session.files) await api.put(file);
    const completions = await Promise.all(
      session.files.map((file) =>
        completeLibrary(api, owner, 'personal', 'files', session.id, file.id),
      ),
    );
    for (const completion of completions) {
      expect(completion.status).toBe(200);
      expect(((await completion.json()) as SessionFile).state).toBe(
        'completed',
      );
    }
    const folders = await folderRows(api, team.id);
    expect(folders.map((folder) => folder.name).sort()).toEqual([
      'Drop',
      'inside',
    ]);
    const root = folders.find((folder) => folder.name === 'Drop');
    const leaf = folders.find((folder) => folder.name === 'inside');
    expect(root?.parent_id).toBeNull();
    expect(leaf?.parent_id).toBe(root?.id);
    const documents = await documentRows(api, team.id);
    expect(documents).toHaveLength(2);
    expect(new Set(documents.map((row) => row.folder_id))).toEqual(
      new Set([leaf!.id]),
    );
    const audit = await api.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
        WHERE org_id=$1 AND type='folder.created.v1'
        ORDER BY metadata->>'folderId'`,
      [team.id],
    );
    expect(audit.rows).toHaveLength(2);
    for (const row of audit.rows) {
      expect(row.metadata).toMatchObject({
        libraryScope: 'personal',
        libraryKind: 'files',
        libraryOwnerUserId: owner.userId,
      });
      expect(Object.keys(row.metadata).sort()).toEqual([
        'folderId',
        'libraryKind',
        'libraryOwnerUserId',
        'libraryScope',
        'parentFolderId',
      ]);
      expect(JSON.stringify(row.metadata)).not.toContain('Drop');
      expect(JSON.stringify(row.metadata)).not.toContain('inside');
    }
  } finally {
    await api.close();
  }
});

test('a changed top-level collision state refuses the file and materializes nothing', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    await api.insertFolder({
      orgId: team.id,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
      name: 'Drop',
      createdByUserId: owner.userId,
    });
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      files: [
        fileInput({
          name: 'collision.pdf',
          relative_path: 'Drop (2)/collision.pdf',
        }),
      ],
    });
    // The client chose Drop (2) while it was free. A concurrent writer then
    // claims that exact root before completion, so the upload must not merge.
    await api.insertFolder({
      orgId: team.id,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
      name: 'Drop (2)',
      createdByUserId: owner.userId,
    });
    const file = session.files[0]!;
    await api.put(file);
    const complete = await completeLibrary(
      api,
      owner,
      'personal',
      'files',
      session.id,
      file.id,
    );
    expect(complete.status).toBe(200);
    const body = (await complete.json()) as SessionFile;
    expect(body.state).toBe('refused');
    expect(body.refusalReason).toBe('folder_name_collision');
    expect(await documentRows(api, team.id)).toHaveLength(0);
    const audit = await api.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
        WHERE org_id=$1 AND type='document.upload_refused.v1'`,
      [team.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]!.metadata).toMatchObject({
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
      reason: 'folder_name_collision',
    });
  } finally {
    await api.close();
  }
});

test('concurrent same-tree drops serialize to one materialized tree and never duplicate folders', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    const makeManifest = (name: string) => [
      fileInput({ name, relative_path: `Race/tree/${name}` }),
    ];
    const firstSession = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      files: makeManifest('first.pdf'),
    });
    const secondSession = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      files: makeManifest('second.pdf'),
    });
    for (const session of [firstSession, secondSession])
      await api.put(session.files[0]!);
    const outcomes = await Promise.all([
      completeLibrary(
        api,
        owner,
        'personal',
        'files',
        firstSession.id,
        firstSession.files[0]!.id,
      ).then(async (response) => ({
        status: response.status,
        body: (await response.json()) as SessionFile,
      })),
      completeLibrary(
        api,
        owner,
        'personal',
        'files',
        secondSession.id,
        secondSession.files[0]!.id,
      ).then(async (response) => ({
        status: response.status,
        body: (await response.json()) as SessionFile,
      })),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual([200, 200]);
    expect(outcomes.map((outcome) => outcome.body.state).sort()).toEqual([
      'completed',
      'refused',
    ]);
    expect(
      outcomes.find((outcome) => outcome.body.state === 'refused')?.body
        .refusalReason,
    ).toBe('folder_name_collision');
    const folders = await folderRows(api, team.id);
    expect(folders.map((folder) => folder.name).sort()).toEqual([
      'Race',
      'tree',
    ]);
    expect(await documentRows(api, team.id)).toHaveLength(1);
  } finally {
    await api.close();
  }
});

test('depth overflow refuses only that file and rolls back only that file partial folders', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    let parentId: string | null = null;
    for (let depth = 1; depth <= 9; depth += 1)
      parentId = await api.insertFolder({
        orgId: team.id,
        libraryScope: 'personal',
        libraryKind: 'files',
        libraryOwnerUserId: owner.userId,
        parentId,
        name: `level-${depth}`,
        createdByUserId: owner.userId,
      });
    const good = fileInput({
      name: 'good.pdf',
      relative_path: 'good/good.pdf',
    });
    const bad = fileInput({
      name: 'bad.pdf',
      relative_path: 'bad/too-deep/bad.pdf',
    });
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      folderId: parentId!,
      files: [bad, good],
    });
    for (const file of session.files) await api.put(file);
    const complete = (file: SessionFile) =>
      completeLibrary(api, owner, 'personal', 'files', session.id, file.id);
    const badFile = session.files.find((file) =>
      file.relative_path?.includes('bad.pdf'),
    )!;
    const goodFile = session.files.find((file) =>
      file.relative_path?.includes('good.pdf'),
    )!;
    const badResponse = await complete(badFile);
    expect(badResponse.status).toBe(200);
    const badBody = (await badResponse.json()) as SessionFile;
    expect(badBody.state).toBe('refused');
    expect(badBody.refusalReason).toBe('folder_depth_exceeded');
    const goodResponse = await complete(goodFile);
    expect(goodResponse.status).toBe(200);
    expect(((await goodResponse.json()) as SessionFile).state).toBe(
      'completed',
    );
    const folders = await folderRows(api, team.id);
    expect(folders.some((folder) => folder.name === 'good')).toBe(true);
    expect(folders.some((folder) => folder.name === 'bad')).toBe(false);
    expect(folders.some((folder) => folder.name === 'too-deep')).toBe(false);
    expect(await documentRows(api, team.id)).toHaveLength(1);
  } finally {
    await api.close();
  }
});

test('a session whose bound folder disappears before completion refuses without a ghost document', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    const folderId = await api.insertFolder({
      orgId: team.id,
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: owner.userId,
      name: 'Doomed folder',
      createdByUserId: owner.userId,
    });
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
      folderId,
      files: [fileInput()],
    });
    const file = session.files[0]!;
    await api.put(file);
    await api.pools.migrator.query(
      'DELETE FROM app.folders WHERE org_id=$1 AND id=$2',
      [team.id, folderId],
    );
    const complete = await completeLibrary(
      api,
      owner,
      'personal',
      'files',
      session.id,
      file.id,
    );
    expect(complete.status).toBe(200);
    const body = (await complete.json()) as SessionFile;
    expect(body.state).toBe('refused');
    expect(body.refusalReason).toBe('folder_not_found');
    expect(await documentRows(api, team.id)).toHaveLength(0);
  } finally {
    await api.close();
  }
});

test('library cancel mirrors project sessions and traversal-shaped relative paths are rejected before persistence', async ({
  services,
}) => {
  const api = await boot(services);
  try {
    const { owner, team } = await api.scenario();
    for (const relativePath of [
      '../escape.pdf',
      'Drop/../escape.pdf',
      '/Drop/file.pdf',
      'Drop//file.pdf',
      'Drop\\file.pdf',
    ]) {
      const invalid = await api.createLibrarySession(
        owner,
        'personal',
        'files',
        [fileInput({ name: 'escape.pdf', relative_path: relativePath })],
      );
      expect(invalid.status).toBe(400);
    }
    const session = await createOk(api, owner, {
      scope: 'personal',
      kind: 'files',
    });
    const cancel = await fetch(
      `${api.origin}/api/library/personal/files/upload-sessions/${session.id}/cancel`,
      { method: 'POST', headers: api.jsonHeaders(owner.cookieHeaders) },
    );
    expect(cancel.status).toBe(204);
    const complete = await completeLibrary(
      api,
      owner,
      'personal',
      'files',
      session.id,
      session.files[0]!.id,
    );
    expect(complete.status).toBe(409);
    const rows = await api.pools.migrator.query<{ count: string }>(
      `SELECT count(*) FROM app.document_upload_sessions
        WHERE org_id=$1 AND library_scope IS NOT NULL`,
      [team.id],
    );
    // Traversal attempts never reached insertion; the cancelled session is the
    // only library session in this test's workspace.
    expect(Number(rows.rows[0]!.count)).toBe(1);
  } finally {
    await api.close();
  }
});
