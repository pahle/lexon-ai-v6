import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import type { FileServices } from '../setup/provided-context.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

// F7.2 task 3 — folder CRUD and tree-level listing. These specs drive both
// container shapes through the real API on the compose-backed database. The
// wire must carry ids, names, counts and pagination only: never object keys,
// quarantine keys, or audit names.
const password = 'Folder-api-42!';

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-folderapi-${randomUUID()}.json`,
  );
  const app = await createTestApi(loadRuntimeConfig('api', env));
  await app.listen(0, '127.0.0.1');
  const origin = await app.getUrl();
  const proof = await createAuthFixture(services, { secret: env.AUTH_SECRET });
  const organizations = createOrganizationInspector(services);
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
  function jsonHeaders(cookieHeaders: Headers) {
    const headers = new Headers(cookieHeaders);
    headers.set('content-type', 'application/json');
    headers.set('origin', 'http://localhost:3000');
    return headers;
  }
  /** A team with org owner/admin/member roles plus one matter with explicit
   * editor/viewer project roles. The outsider is not an organization member. */
  async function scenario() {
    const owner = await signIn('Folder owner');
    const admin = await signIn('Folder admin');
    const editor = await signIn('Folder editor');
    const viewer = await signIn('Folder viewer');
    const member = await signIn('Folder member');
    const outsider = await signIn('Folder outsider');
    const team = await organizations.seedTeam([
      owner.userId,
      admin.userId,
      editor.userId,
      viewer.userId,
      member.userId,
    ]);
    const pools = createPlatformPools(services);
    try {
      await pools.migrator.query(
        `UPDATE auth.member SET role='admin'
         WHERE organization_id=$1 AND user_id=$2`,
        [team.id, admin.userId],
      );
      await pools.migrator.query(
        `UPDATE auth.member SET role='member'
         WHERE organization_id=$1 AND user_id = ANY($2::uuid[])`,
        [team.id, [editor.userId, viewer.userId, member.userId]],
      );
    } finally {
      await pools.close();
    }
    for (const user of [owner, admin, editor, viewer, member])
      await activate(user, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Folder matter' }),
    });
    if (created.status !== 201)
      throw new Error(`Project fixture failed: HTTP ${created.status}`);
    const project = (await created.json()) as { id: string };
    for (const [user, role] of [
      [editor, 'editor'],
      [viewer, 'viewer'],
    ] as const) {
      const add = await fetch(`${origin}/api/projects/${project.id}/members`, {
        method: 'POST',
        headers: jsonHeaders(owner.cookieHeaders),
        body: JSON.stringify({ userId: user.userId, role }),
      });
      if (add.status !== 201)
        throw new Error(`Member fixture failed: HTTP ${add.status}`);
    }
    return {
      owner,
      admin,
      editor,
      viewer,
      member,
      outsider,
      team,
      projectId: project.id,
    };
  }
  return { app, origin, scenario, jsonHeaders, signIn };
}

type FolderContainer =
  | { projectId: string }
  | {
      libraryScope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      libraryOwnerUserId: string | null;
    };

async function seedDocument(
  services: FileServices,
  input: {
    orgId: string;
    container: FolderContainer;
    folderId: string | null;
    uploaderUserId: string;
    displayName: string;
    createdAt: string;
    status?: string;
    activateCurrentVersion?: boolean;
  },
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const projectId =
    'projectId' in input.container ? input.container.projectId : null;
  const libraryScope =
    'libraryScope' in input.container ? input.container.libraryScope : null;
  const libraryKind =
    'libraryKind' in input.container ? input.container.libraryKind : null;
  const libraryOwnerUserId =
    'libraryOwnerUserId' in input.container
      ? input.container.libraryOwnerUserId
      : null;
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$10)`,
      [
        input.orgId,
        documentId,
        projectId,
        libraryScope,
        libraryKind,
        libraryOwnerUserId,
        input.folderId,
        input.uploaderUserId,
        input.displayName,
        input.createdAt,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id,created_at)
       VALUES ($1,$2,$3,1,$4,'application/pdf',128,
         decode(repeat('ab',32),'hex'),$5,$8,$6,$7)`,
      [
        input.orgId,
        versionId,
        documentId,
        input.displayName,
        `active/seed/${versionId}`,
        input.uploaderUserId,
        input.createdAt,
        input.status ?? 'ready',
      ],
    );
    if (input.activateCurrentVersion !== false)
      await pools.migrator.query(
        'UPDATE app.documents SET current_version_id=$3 WHERE org_id=$1 AND id=$2',
        [input.orgId, documentId, versionId],
      );
  } finally {
    await pools.close();
  }
  return { documentId, versionId };
}

async function folderAuditRows(
  services: FileServices,
  type: 'folder.created.v1' | 'folder.renamed.v1',
  folderId: string,
) {
  const pools = createPlatformPools(services);
  try {
    return (
      await pools.migrator.query<{
        type: string;
        outcome: string;
        metadata: Record<string, unknown>;
      }>(
        `SELECT type,outcome,metadata FROM ops.audit_events
         WHERE type=$1 AND metadata->>'folderId'=$2
         ORDER BY occurred_at,event_id`,
        [type, folderId],
      )
    ).rows;
  } finally {
    await pools.close();
  }
}

async function createFolder(
  origin: string,
  headers: Headers,
  basePath: string,
  input: { name: string; parentId?: string },
) {
  const response = await fetch(`${origin}${basePath}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return response;
}

test('migration 0075 rewinds and replays the folder audit validator newest-first', async ({
  services,
}) => {
  const cloneName = `fb75_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const adminUrl = new URL(services.migratorUrl);
  adminUrl.username = 'postgres';
  adminUrl.pathname = '/postgres';
  const adminConnection = adminUrl.toString();
  const password = decodeURIComponent(adminUrl.password);
  await cloneDatabase(adminConnection, services.dbName, cloneName);
  try {
    const migratorUrl = roleUrl(
      adminConnection,
      'lexon_migrator',
      password,
      cloneName,
    );
    const journal = JSON.parse(
      await readFile(
        new URL('../../drizzle/meta/_journal.json', import.meta.url),
        'utf8',
      ),
    ) as { entries: Array<{ tag: string; when: number }> };
    expect(
      journal.entries.some((entry) => entry.tag === '0075_folder_audit'),
      '0075 journal entry must exist',
    ).toBe(true);
    const provision =
      (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
        revertFolderAudit0075ForUpgradeTest?: (url: string) => Promise<void>;
      };
    expect(typeof provision.revertFolderAudit0075ForUpgradeTest).toBe(
      'function',
    );
    const event = {
      version: 1,
      eventId: randomUUID(),
      type: 'folder.created.v1',
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      orgId: randomUUID(),
      actorUserId: randomUUID(),
      metadata: {
        projectId: randomUUID(),
        folderId: randomUUID(),
        parentFolderId: null,
      },
    };
    await provision.revertFolderAudit0075ForUpgradeTest!(migratorUrl);
    const reverted = await openBackendClient(migratorUrl);
    try {
      await expect(
        reverted.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
          JSON.stringify(event),
        ]),
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await reverted.end();
    }
    await migrateDatabase(migratorUrl);
    const replayed = await openBackendClient(migratorUrl);
    try {
      await expect(
        replayed.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
          JSON.stringify(event),
        ]),
      ).resolves.toMatchObject({ rowCount: 1 });
    } finally {
      await replayed.end();
    }
  } finally {
    await dropDatabase(adminConnection, cloneName).catch(() => undefined);
  }
});

test('matter folders create, rename, list one tree level with breadcrumbs, counts, and audit rows', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const basePath = `/api/projects/${s.projectId}/folders`;
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const rootResponse = await createFolder(h.origin, ownerHeaders, basePath, {
      name: 'Pleadings',
    });
    expect(rootResponse.status).toBe(201);
    const root = (await rootResponse.json()) as {
      id: string;
      parentId: string | null;
      name: string;
      directDocumentCount: number;
    };
    expect(root).toMatchObject({
      parentId: null,
      name: 'Pleadings',
      directDocumentCount: 0,
    });

    const childResponse = await createFolder(h.origin, ownerHeaders, basePath, {
      name: 'Motions',
      parentId: root.id,
    });
    expect(childResponse.status).toBe(201);
    const child = (await childResponse.json()) as {
      id: string;
      parentId: string;
    };
    expect(child.parentId).toBe(root.id);

    const duplicateRoot = await createFolder(h.origin, ownerHeaders, basePath, {
      name: 'Pleadings',
    });
    expect(duplicateRoot.status).toBe(409);
    const duplicateChild = await createFolder(
      h.origin,
      ownerHeaders,
      basePath,
      {
        name: 'Motions',
        parentId: root.id,
      },
    );
    expect(duplicateChild.status).toBe(409);

    await seedDocument(services, {
      orgId: s.team.id,
      container: { projectId: s.projectId },
      folderId: root.id,
      uploaderUserId: s.owner.userId,
      displayName: 'root-new.pdf',
      createdAt: '2026-01-03T00:00:00.000Z',
    });
    await seedDocument(services, {
      orgId: s.team.id,
      container: { projectId: s.projectId },
      folderId: root.id,
      uploaderUserId: s.owner.userId,
      displayName: 'root-old.pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    await seedDocument(services, {
      orgId: s.team.id,
      container: { projectId: s.projectId },
      folderId: child.id,
      uploaderUserId: s.owner.userId,
      displayName: 'child.pdf',
      createdAt: '2026-01-02T00:00:00.000Z',
    });

    const levelResponse = await fetch(
      `${h.origin}${basePath}?folderId=${root.id}`,
      { headers: ownerHeaders },
    );
    expect(levelResponse.status).toBe(200);
    const level = (await levelResponse.json()) as {
      folder: { id: string; name: string; directDocumentCount: number } | null;
      breadcrumbs: Array<{ id: string; name: string }>;
      folders: Array<{
        id: string;
        parentId: string;
        name: string;
        directDocumentCount: number;
      }>;
      documents: {
        items: Array<{
          id: string;
          folderId: string;
          displayName: string;
          uploadedByName?: string;
          currentVersion: { status: string; uploadedByName?: string } | null;
        }>;
        pageInfo: { nextCursor: string | null };
      };
    };
    expect(level.folder).toMatchObject({
      id: root.id,
      name: 'Pleadings',
      directDocumentCount: 2,
    });
    expect(level.breadcrumbs).toEqual([{ id: root.id, name: 'Pleadings' }]);
    expect(level.folders).toEqual([
      expect.objectContaining({
        id: child.id,
        parentId: root.id,
        name: 'Motions',
        directDocumentCount: 1,
      }),
    ]);
    expect(
      level.documents.items.map((document) => document.displayName),
    ).toEqual(['root-new.pdf', 'root-old.pdf']);
    expect(
      level.documents.items.every((document) => document.folderId === root.id),
    ).toBe(true);
    expect(level.documents.items[0]?.uploadedByName).toBe('Folder owner');
    expect(level.documents.items[0]?.currentVersion?.status).toBe('ready');
    expect(level.documents.items[0]?.currentVersion?.uploadedByName).toBe(
      'Folder owner',
    );
    expect(JSON.stringify(level)).not.toContain('objectKey');
    expect(JSON.stringify(level)).not.toContain('quarantine');
    expect(JSON.stringify(level)).not.toContain('active/seed/');

    const childLevelResponse = await fetch(
      `${h.origin}${basePath}?folderId=${child.id}`,
      { headers: ownerHeaders },
    );
    expect(childLevelResponse.status).toBe(200);
    const childLevel = (await childLevelResponse.json()) as {
      breadcrumbs: Array<{ id: string; name: string }>;
    };
    expect(childLevel.breadcrumbs).toEqual([
      { id: root.id, name: 'Pleadings' },
      { id: child.id, name: 'Motions' },
    ]);

    const renamed = await fetch(`${h.origin}${basePath}/${child.id}`, {
      method: 'PATCH',
      headers: ownerHeaders,
      body: JSON.stringify({ name: 'Applications' }),
    });
    expect(renamed.status).toBe(200);
    const renamedBody = (await renamed.json()) as { name: string };
    expect(renamedBody.name).toBe('Applications');

    const createdRows = await folderAuditRows(
      services,
      'folder.created.v1',
      child.id,
    );
    expect(createdRows).toHaveLength(1);
    expect(createdRows[0]?.outcome).toBe('success');
    expect(createdRows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      folderId: child.id,
      parentFolderId: root.id,
    });
    const renamedRows = await folderAuditRows(
      services,
      'folder.renamed.v1',
      child.id,
    );
    expect(renamedRows).toHaveLength(1);
    expect(renamedRows[0]?.metadata).toMatchObject({
      projectId: s.projectId,
      folderId: child.id,
    });
    for (const row of [...createdRows, ...renamedRows]) {
      expect(JSON.stringify(row.metadata)).not.toContain('Motions');
      expect(JSON.stringify(row.metadata)).not.toContain('Applications');
    }
  } finally {
    await h.app.close();
  }
});

test('tree-level documents paginate with stable keyset cursors and name sorting', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const basePath = `/api/projects/${s.projectId}/folders`;
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const created = await createFolder(h.origin, headers, basePath, {
      name: 'Evidence',
    });
    expect(created.status).toBe(201);
    const folder = (await created.json()) as { id: string };
    for (const [displayName, createdAt] of [
      ['alpha.pdf', '2026-01-01T00:00:00.000Z'],
      ['bravo.pdf', '2026-01-03T00:00:00.000Z'],
      ['charlie.pdf', '2026-01-02T00:00:00.000Z'],
    ] as const) {
      await seedDocument(services, {
        orgId: s.team.id,
        container: { projectId: s.projectId },
        folderId: folder.id,
        uploaderUserId: s.owner.userId,
        displayName,
        createdAt,
      });
    }
    const first = await fetch(
      `${h.origin}${basePath}?folderId=${folder.id}&limit=2`,
      { headers },
    );
    expect(first.status).toBe(200);
    const page1 = (await first.json()) as {
      documents: {
        items: Array<{ displayName: string }>;
        pageInfo: { nextCursor: string | null };
      };
    };
    expect(
      page1.documents.items.map((document) => document.displayName),
    ).toEqual(['bravo.pdf', 'charlie.pdf']);
    expect(typeof page1.documents.pageInfo.nextCursor).toBe('string');
    const second = await fetch(
      `${h.origin}${basePath}?folderId=${folder.id}&limit=2&cursor=${encodeURIComponent(page1.documents.pageInfo.nextCursor!)}`,
      { headers },
    );
    expect(second.status).toBe(200);
    const page2 = (await second.json()) as {
      documents: {
        items: Array<{ displayName: string }>;
        pageInfo: { nextCursor: string | null };
      };
    };
    expect(
      page2.documents.items.map((document) => document.displayName),
    ).toEqual(['alpha.pdf']);
    expect(page2.documents.pageInfo.nextCursor).toBeNull();

    const byName = await fetch(
      `${h.origin}${basePath}?folderId=${folder.id}&sort=name`,
      { headers },
    );
    expect(byName.status).toBe(200);
    const namePage = (await byName.json()) as {
      documents: { items: Array<{ displayName: string }> };
    };
    expect(
      namePage.documents.items.map((document) => document.displayName),
    ).toEqual(['alpha.pdf', 'bravo.pdf', 'charlie.pdf']);
  } finally {
    await h.app.close();
  }
});

test('matter role gating keeps tree reads visible to viewers but refuses viewer writes with 403 after visibility', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const basePath = `/api/projects/${s.projectId}/folders`;
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const created = await createFolder(h.origin, ownerHeaders, basePath, {
      name: 'Role probe',
    });
    expect(created.status).toBe(201);
    const folder = (await created.json()) as { id: string };

    const viewerHeaders = h.jsonHeaders(s.viewer.cookieHeaders);
    const viewerRead = await fetch(
      `${h.origin}${basePath}?folderId=${folder.id}`,
      { headers: viewerHeaders },
    );
    expect(viewerRead.status).toBe(200);
    const viewerCreate = await createFolder(h.origin, viewerHeaders, basePath, {
      name: 'Viewer write',
      parentId: folder.id,
    });
    expect(viewerCreate.status).toBe(403);
    const viewerRename = await fetch(`${h.origin}${basePath}/${folder.id}`, {
      method: 'PATCH',
      headers: viewerHeaders,
      body: JSON.stringify({ name: 'Viewer rename' }),
    });
    expect(viewerRename.status).toBe(403);

    const editorHeaders = h.jsonHeaders(s.editor.cookieHeaders);
    const editorCreate = await createFolder(h.origin, editorHeaders, basePath, {
      name: 'Editor write',
      parentId: folder.id,
    });
    expect(editorCreate.status).toBe(201);
    const editorCreated = (await editorCreate.json()) as { id: string };
    const editorRename = await fetch(
      `${h.origin}${basePath}/${editorCreated.id}`,
      {
        method: 'PATCH',
        headers: editorHeaders,
        body: JSON.stringify({ name: 'Editor rename' }),
      },
    );
    expect(editorRename.status).toBe(200);

    for (const actor of [s.member, s.outsider]) {
      const headers = h.jsonHeaders(actor.cookieHeaders);
      const read = await fetch(`${h.origin}${basePath}?folderId=${folder.id}`, {
        headers,
      });
      const write = await createFolder(h.origin, headers, basePath, {
        name: 'Invisible write',
      });
      expect(read.status).toBe(404);
      expect(write.status).toBe(404);
    }
  } finally {
    await h.app.close();
  }
});

test('a missing deep-linked folder falls back to the root level with the closed notice', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const basePath = `/api/projects/${s.projectId}/folders`;
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    const created = await createFolder(h.origin, headers, basePath, {
      name: 'Root folder',
    });
    expect(created.status).toBe(201);
    const folder = (await created.json()) as { id: string };
    await seedDocument(services, {
      orgId: s.team.id,
      container: { projectId: s.projectId },
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'root-document.pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    const missing = await fetch(
      `${h.origin}${basePath}?folderId=${randomUUID()}`,
      { headers },
    );
    expect(missing.status).toBe(200);
    const body = (await missing.json()) as {
      folder: unknown;
      notice?: string;
      breadcrumbs: unknown[];
      folders: Array<{ id: string }>;
      documents: { items: Array<{ displayName: string; folderId: null }> };
    };
    expect(body.notice).toBe('folder_not_found');
    expect(body.folder).toBeNull();
    expect(body.breadcrumbs).toEqual([]);
    expect(body.folders.map((row) => row.id)).toEqual([folder.id]);
    expect(
      body.documents.items.map((document) => document.displayName),
    ).toEqual(['root-document.pdf']);
  } finally {
    await h.app.close();
  }
});

test('create-time depth cap surfaces the closed folder_depth_exceeded refusal', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const basePath = `/api/projects/${s.projectId}/folders`;
    const headers = h.jsonHeaders(s.owner.cookieHeaders);
    let parentId: string | undefined;
    for (let depth = 1; depth <= 10; depth += 1) {
      const response = await createFolder(h.origin, headers, basePath, {
        name: `depth-${depth}`,
        ...(parentId ? { parentId } : {}),
      });
      expect(response.status).toBe(201);
      parentId = ((await response.json()) as { id: string }).id;
    }
    const refused = await createFolder(h.origin, headers, basePath, {
      name: 'depth-11',
      parentId: parentId!,
    });
    expect(refused.status).toBe(422);
    const body = (await refused.json()) as {
      error: { code: string };
    };
    expect(body.error.code).toBe('folder_depth_exceeded');
  } finally {
    await h.app.close();
  }
});

test('personal libraries are per-user while firm library reads are member-wide and writes owner/admin-only', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const personalPath = '/api/library/personal/files/folders';
    const firmPath = '/api/library/firm/templates/folders';
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const memberHeaders = h.jsonHeaders(s.member.cookieHeaders);
    const adminHeaders = h.jsonHeaders(s.admin.cookieHeaders);

    const ownerPersonal = await createFolder(
      h.origin,
      ownerHeaders,
      personalPath,
      { name: 'Owner personal' },
    );
    expect(ownerPersonal.status).toBe(201);
    const ownerPersonalFolder = (await ownerPersonal.json()) as { id: string };

    const memberPersonalRead = await fetch(`${h.origin}${personalPath}`, {
      headers: memberHeaders,
    });
    expect(memberPersonalRead.status).toBe(200);
    const memberPersonalLevel = (await memberPersonalRead.json()) as {
      folders: Array<{ id: string }>;
    };
    expect(memberPersonalLevel.folders).toEqual([]);
    const memberPersonal = await createFolder(
      h.origin,
      memberHeaders,
      personalPath,
      { name: 'Member personal' },
    );
    expect(memberPersonal.status).toBe(201);
    const memberPersonalFolder = (await memberPersonal.json()) as {
      id: string;
    };
    expect(memberPersonalFolder.id).not.toBe(ownerPersonalFolder.id);

    const adminFirm = await createFolder(h.origin, adminHeaders, firmPath, {
      name: 'Firm templates',
    });
    expect(adminFirm.status).toBe(201);
    const firmFolder = (await adminFirm.json()) as { id: string };
    await seedDocument(services, {
      orgId: s.team.id,
      container: {
        libraryScope: 'firm',
        libraryKind: 'templates',
        libraryOwnerUserId: null,
      },
      folderId: firmFolder.id,
      uploaderUserId: s.admin.userId,
      displayName: 'firm-template.pdf',
      createdAt: '2026-01-01T00:00:00.000Z',
    });

    const memberFirmRead = await fetch(
      `${h.origin}${firmPath}?folderId=${firmFolder.id}`,
      { headers: memberHeaders },
    );
    expect(memberFirmRead.status).toBe(200);
    const memberFirmLevel = (await memberFirmRead.json()) as {
      folder: { directDocumentCount: number };
      documents: { items: Array<{ displayName: string; folderId: string }> };
    };
    expect(memberFirmLevel.folder.directDocumentCount).toBe(1);
    expect(
      memberFirmLevel.documents.items.map((document) => document.displayName),
    ).toEqual(['firm-template.pdf']);
    const memberFirmWrite = await createFolder(
      h.origin,
      memberHeaders,
      firmPath,
      { name: 'Member firm write', parentId: firmFolder.id },
    );
    expect(memberFirmWrite.status).toBe(403);
    const memberFirmRename = await fetch(
      `${h.origin}${firmPath}/${firmFolder.id}`,
      {
        method: 'PATCH',
        headers: memberHeaders,
        body: JSON.stringify({ name: 'Member rename' }),
      },
    );
    expect(memberFirmRename.status).toBe(403);

    const auditRows = await folderAuditRows(
      services,
      'folder.created.v1',
      firmFolder.id,
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.metadata).toMatchObject({ folderId: firmFolder.id });
    expect(JSON.stringify(auditRows[0]?.metadata)).not.toContain(
      'Firm templates',
    );
  } finally {
    await h.app.close();
  }
});

test('matter tree embeds the latest nonterminal version even before ready activation', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const seeded = await seedDocument(services, {
      orgId: s.team.id,
      container: { projectId: s.projectId },
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'processing.pdf',
      createdAt: '2026-01-04T00:00:00.000Z',
      status: 'scanning',
      activateCurrentVersion: false,
    });
    expect(seeded.documentId).toBeTruthy();
    const response = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(response.status).toBe(200);
    const level = (await response.json()) as {
      documents: {
        items: Array<{
          id: string;
          displayName: string;
          currentVersion: { status: string } | null;
        }>;
      };
    };
    const row = level.documents.items.find(
      (item) => item.id === seeded.documentId,
    );
    expect(row?.displayName).toBe('processing.pdf');
    expect(row?.currentVersion?.status).toBe('scanning');
  } finally {
    await h.app.close();
  }
});
