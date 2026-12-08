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
import {
  projectDeny,
  withAppTenant,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import type { FileServices } from '../setup/provided-context.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';

// F7.2 task 4 — move backend. Documents and folders re-parent inside one
// container through bulk endpoints that account for every input id exactly
// once; the definers re-check container access, container equality, cycles
// and depth at execution time. The wire carries ids and closed refusal
// reasons only — never names, object keys or audit subjects.
const password = 'Move-api-42!';

type Container =
  | { projectId: string }
  | {
      libraryScope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      libraryOwnerUserId: string | null;
    };

function containerColumns(container: Container) {
  if ('projectId' in container)
    return {
      projectId: container.projectId,
      libraryScope: null,
      libraryKind: null,
      libraryOwnerUserId: null,
    };
  return {
    projectId: null,
    libraryScope: container.libraryScope,
    libraryKind: container.libraryKind,
    libraryOwnerUserId: container.libraryOwnerUserId,
  };
}

async function seedFolder(
  services: FileServices,
  input: {
    orgId: string;
    container: Container;
    parentId: string | null;
    name: string;
    createdByUserId: string;
  },
): Promise<string> {
  const id = randomUUID();
  const columns = containerColumns(input.container);
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        input.orgId,
        id,
        columns.projectId,
        columns.libraryScope,
        columns.libraryKind,
        columns.libraryOwnerUserId,
        input.parentId,
        input.name,
        input.createdByUserId,
      ],
    );
  } finally {
    await pools.close();
  }
  return id;
}

async function seedDocument(
  services: FileServices,
  input: {
    orgId: string;
    container: Container;
    folderId: string | null;
    uploaderUserId: string;
    displayName: string;
  },
): Promise<string> {
  const id = randomUUID();
  const columns = containerColumns(input.container);
  const pools = createPlatformPools(services);
  try {
    await pools.migrator.query(
      `INSERT INTO app.documents
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          folder_id,uploaded_by_user_id,display_name,version_count,created_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,clock_timestamp(),clock_timestamp())`,
      [
        input.orgId,
        id,
        columns.projectId,
        columns.libraryScope,
        columns.libraryKind,
        columns.libraryOwnerUserId,
        input.folderId,
        input.uploaderUserId,
        input.displayName,
      ],
    );
  } finally {
    await pools.close();
  }
  return id;
}

async function readDocumentFolder(
  services: FileServices,
  orgId: string,
  documentId: string,
): Promise<string | null | undefined> {
  const pools = createPlatformPools(services);
  try {
    const result = await pools.migrator.query<{ folder_id: string | null }>(
      'SELECT folder_id FROM app.documents WHERE org_id=$1 AND id=$2',
      [orgId, documentId],
    );
    if (!result.rows[0]) return undefined;
    return result.rows[0].folder_id;
  } finally {
    await pools.close();
  }
}

async function readFolderParent(
  services: FileServices,
  orgId: string,
  folderId: string,
): Promise<string | null | undefined> {
  const pools = createPlatformPools(services);
  try {
    const result = await pools.migrator.query<{ parent_id: string | null }>(
      'SELECT parent_id FROM app.folders WHERE org_id=$1 AND id=$2',
      [orgId, folderId],
    );
    if (!result.rows[0]) return undefined;
    return result.rows[0].parent_id;
  } finally {
    await pools.close();
  }
}

async function moveAuditRows(
  services: FileServices,
  type: 'document.moved.v1' | 'folder.moved.v1',
  orgId: string,
) {
  const pools = createPlatformPools(services);
  try {
    return (
      await pools.migrator.query<{
        type: string;
        outcome: string;
        actor_user_id: string;
        metadata: Record<string, unknown>;
      }>(
        `SELECT type,outcome,actor_user_id,metadata FROM ops.audit_events
         WHERE type=$1 AND org_id=$2 ORDER BY occurred_at,event_id`,
        [type, orgId],
      )
    ).rows;
  } finally {
    await pools.close();
  }
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-moveapi-${randomUUID()}.json`,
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
  /** A team with org owner/admin plus member-role editor/viewer/member, one
   * matter with explicit editor/viewer project roles, and an outsider who
   * belongs to no organization. */
  async function scenario() {
    const owner = await signIn('Move owner');
    const admin = await signIn('Move admin');
    const editor = await signIn('Move editor');
    const viewer = await signIn('Move viewer');
    const member = await signIn('Move member');
    const outsider = await signIn('Move outsider');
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
      body: JSON.stringify({ name: 'Move matter' }),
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
  async function move(
    headers: Headers,
    basePath: string,
    input: unknown,
  ): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${origin}${basePath}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text.length > 0 ? JSON.parse(text) : null,
    };
  }
  return { app, origin, scenario, jsonHeaders, signIn, move };
}

test(
  'migration 0076 rewinds and replays the move definers and audit validator newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lb76_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
        journal.entries.some((entry) => entry.tag === '0076_library_move'),
        '0076 journal entry must exist',
      ).toBe(true);
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertLibraryMove0076ForUpgradeTest?: (url: string) => Promise<void>;
        };
      expect(typeof provision.revertLibraryMove0076ForUpgradeTest).toBe(
        'function',
      );
      const event = {
        version: 1,
        eventId: randomUUID(),
        type: 'document.moved.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'success',
        orgId: randomUUID(),
        actorUserId: randomUUID(),
        metadata: {
          projectId: randomUUID(),
          documentId: randomUUID(),
          targetFolderId: randomUUID(),
        },
      };
      await provision.revertLibraryMove0076ForUpgradeTest!(migratorUrl);
      const reverted = await openBackendClient(migratorUrl);
      try {
        const gone = (
          await reverted.query<{ document_move: number; folder_move: number }>(
            `SELECT
               (SELECT count(*)::int FROM pg_proc p
                  JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='ops' AND p.proname='document_move') AS document_move,
               (SELECT count(*)::int FROM pg_proc p
                  JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='ops' AND p.proname='folder_move') AS folder_move`,
          )
        ).rows[0]!;
        expect(gone).toMatchObject({ document_move: 0, folder_move: 0 });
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
        const restored = (
          await replayed.query<{ document_move: number; folder_move: number }>(
            `SELECT
               (SELECT count(*)::int FROM pg_proc p
                  JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='ops' AND p.proname='document_move') AS document_move,
               (SELECT count(*)::int FROM pg_proc p
                  JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='ops' AND p.proname='folder_move') AS folder_move`,
          )
        ).rows[0]!;
        expect(restored).toMatchObject({ document_move: 1, folder_move: 1 });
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
  },
);

test('matter document bulk move reparents, audits ids-only, and accounts every item exactly once', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    const alpha = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Alpha',
      createdByUserId: s.owner.userId,
    });
    const beta = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Beta',
      createdByUserId: s.owner.userId,
    });
    const first = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: alpha,
      uploaderUserId: s.owner.userId,
      displayName: 'first.pdf',
    });
    const second = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'second.pdf',
    });
    const missing = randomUUID();
    // A document foreign to the matter container — visible to the owner in
    // their personal library — does not exist inside the matter namespace.
    const foreign = await seedDocument(services, {
      orgId: s.team.id,
      container: {
        libraryScope: 'personal',
        libraryKind: 'files',
        libraryOwnerUserId: s.owner.userId,
      },
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'foreign.pdf',
    });

    const result = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/documents/move`,
      { ids: [first, missing, second, foreign], targetFolderId: beta },
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      succeeded: [first, second],
      refused: [
        { id: missing, reason: 'not_found' },
        { id: foreign, reason: 'not_found' },
      ],
    });
    expect(await readDocumentFolder(services, s.team.id, first)).toBe(beta);
    expect(await readDocumentFolder(services, s.team.id, second)).toBe(beta);
    expect(await readDocumentFolder(services, s.team.id, foreign)).toBeNull();

    const audit = await moveAuditRows(services, 'document.moved.v1', s.team.id);
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({
      outcome: 'success',
      actor_user_id: s.owner.userId,
    });
    const metadata = audit.map((row) => row.metadata);
    expect(metadata).toContainEqual({
      projectId: s.projectId,
      documentId: first,
      targetFolderId: beta,
    });
    expect(metadata).toContainEqual({
      projectId: s.projectId,
      documentId: second,
      targetFolderId: beta,
    });
    for (const row of audit)
      expect(Object.keys(row.metadata).sort()).toEqual([
        'documentId',
        'projectId',
        'targetFolderId',
      ]);
  } finally {
    await h.app.close();
  }
});

test('document move with null target removes documents from their folder and is a no-op at root', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    const folder = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Holder',
      createdByUserId: s.owner.userId,
    });
    const inside = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: folder,
      uploaderUserId: s.owner.userId,
      displayName: 'inside.pdf',
    });
    const atRoot = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'root.pdf',
    });
    const result = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/documents/move`,
      { ids: [inside, atRoot], targetFolderId: null },
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      succeeded: [inside, atRoot],
      refused: [],
    });
    expect(await readDocumentFolder(services, s.team.id, inside)).toBeNull();
    expect(await readDocumentFolder(services, s.team.id, atRoot)).toBeNull();
  } finally {
    await h.app.close();
  }
});

test('document move classifies cross-container, invisible and missing targets with closed reasons', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    const document = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'matter.pdf',
    });
    // Visible but foreign: the owner's own personal library folder.
    const ownLibraryFolder = await seedFolder(services, {
      orgId: s.team.id,
      container: {
        libraryScope: 'personal',
        libraryKind: 'files',
        libraryOwnerUserId: s.owner.userId,
      },
      parentId: null,
      name: 'Own library',
      createdByUserId: s.owner.userId,
    });
    // Invisible: another member's personal library folder.
    const alienLibraryFolder = await seedFolder(services, {
      orgId: s.team.id,
      container: {
        libraryScope: 'personal',
        libraryKind: 'files',
        libraryOwnerUserId: s.member.userId,
      },
      parentId: null,
      name: 'Alien library',
      createdByUserId: s.member.userId,
    });
    const missingFolder = randomUUID();

    for (const [targetFolderId, reason] of [
      [ownLibraryFolder, 'move_cross_container'],
      [alienLibraryFolder, 'target_not_accessible'],
      [missingFolder, 'target_not_accessible'],
    ] as const) {
      const result = await h.move(
        ownerHeaders,
        `/api/projects/${s.projectId}/documents/move`,
        { ids: [document], targetFolderId },
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        succeeded: [],
        refused: [{ id: document, reason }],
      });
      expect(
        await readDocumentFolder(services, s.team.id, document),
      ).toBeNull();
    }
    const audit = await moveAuditRows(services, 'document.moved.v1', s.team.id);
    expect(audit).toHaveLength(0);
  } finally {
    await h.app.close();
  }
});

test('matter move access follows matter roles and re-checks the deny state at execution time', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container: Container = { projectId: s.projectId };
    const folder = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Roles',
      createdByUserId: s.owner.userId,
    });
    const document = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'roles.pdf',
    });
    const path = `/api/projects/${s.projectId}/documents/move`;

    // The editor role moves documents they did not upload — re-parenting is
    // metadata-only inside a container they can already write.
    const editorMove = await h.move(
      h.jsonHeaders(s.editor.cookieHeaders),
      path,
      {
        ids: [document],
        targetFolderId: folder,
      },
    );
    expect(editorMove.status).toBe(200);
    expect(editorMove.body).toEqual({ succeeded: [document], refused: [] });

    const viewerMove = await h.move(
      h.jsonHeaders(s.viewer.cookieHeaders),
      path,
      {
        ids: [document],
        targetFolderId: null,
      },
    );
    expect(viewerMove.status).toBe(403);

    const outsiderMove = await h.move(
      h.jsonHeaders(s.outsider.cookieHeaders),
      path,
      { ids: [document], targetFolderId: null },
    );
    expect(outsiderMove.status).toBe(404);

    // Ethical wall: a deny row placed after membership collapses the editor's
    // access to none — indistinguishable from a missing matter.
    const pools = createPlatformPools(services);
    try {
      await projectDeny(pools.migrator, {
        orgId: s.team.id,
        projectId: s.projectId,
        userId: s.editor.userId,
        setByUserId: s.owner.userId,
      });
    } finally {
      await pools.close();
    }
    const deniedMove = await h.move(
      h.jsonHeaders(s.editor.cookieHeaders),
      path,
      {
        ids: [document],
        targetFolderId: null,
      },
    );
    expect(deniedMove.status).toBe(404);
  } finally {
    await h.app.close();
  }
});

test('library document move works in personal and firm collections with role discipline', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const personal: Container = {
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: s.owner.userId,
    };
    const folder = await seedFolder(services, {
      orgId: s.team.id,
      container: personal,
      parentId: null,
      name: 'Personal',
      createdByUserId: s.owner.userId,
    });
    const document = await seedDocument(services, {
      orgId: s.team.id,
      container: personal,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'personal.pdf',
    });

    const personalMove = await h.move(
      ownerHeaders,
      '/api/library/personal/files/documents/move',
      { ids: [document], targetFolderId: folder },
    );
    expect(personalMove.status).toBe(200);
    expect(personalMove.body).toEqual({ succeeded: [document], refused: [] });
    expect(await readDocumentFolder(services, s.team.id, document)).toBe(
      folder,
    );

    const audit = await moveAuditRows(services, 'document.moved.v1', s.team.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toEqual({
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: s.owner.userId,
      documentId: document,
      targetFolderId: folder,
    });

    // Firm library: org owners/admins manage; plain members read only.
    const firm: Container = {
      libraryScope: 'firm',
      libraryKind: 'templates',
      libraryOwnerUserId: null,
    };
    const firmFolder = await seedFolder(services, {
      orgId: s.team.id,
      container: firm,
      parentId: null,
      name: 'Firm',
      createdByUserId: s.owner.userId,
    });
    const firmDocument = await seedDocument(services, {
      orgId: s.team.id,
      container: firm,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'firm.pdf',
    });
    const firmPath = '/api/library/firm/templates/documents/move';

    const memberMove = await h.move(
      h.jsonHeaders(s.member.cookieHeaders),
      firmPath,
      { ids: [firmDocument], targetFolderId: firmFolder },
    );
    expect(memberMove.status).toBe(403);

    const adminMove = await h.move(
      h.jsonHeaders(s.admin.cookieHeaders),
      firmPath,
      { ids: [firmDocument], targetFolderId: firmFolder },
    );
    expect(adminMove.status).toBe(200);
    expect(adminMove.body).toEqual({ succeeded: [firmDocument], refused: [] });
    expect(await readDocumentFolder(services, s.team.id, firmDocument)).toBe(
      firmFolder,
    );
  } finally {
    await h.app.close();
  }
});

test('folder move reparents the whole subtree, carries document placement along, and audits', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    const parent = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Parent',
      createdByUserId: s.owner.userId,
    });
    const child = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: parent,
      name: 'Child',
      createdByUserId: s.owner.userId,
    });
    const elsewhere = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Elsewhere',
      createdByUserId: s.owner.userId,
    });
    const document = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: child,
      uploaderUserId: s.owner.userId,
      displayName: 'nested.pdf',
    });

    const result = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/folders/move`,
      { ids: [parent], targetFolderId: elsewhere },
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ succeeded: [parent], refused: [] });
    expect(await readFolderParent(services, s.team.id, parent)).toBe(elsewhere);
    // The subtree follows its root: the child keeps its parent and the
    // document keeps its folder — re-parenting moves placement, not rows.
    expect(await readFolderParent(services, s.team.id, child)).toBe(parent);
    expect(await readDocumentFolder(services, s.team.id, document)).toBe(child);

    const audit = await moveAuditRows(services, 'folder.moved.v1', s.team.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      outcome: 'success',
      actor_user_id: s.owner.userId,
    });
    expect(audit[0]!.metadata).toEqual({
      projectId: s.projectId,
      folderId: parent,
      targetFolderId: elsewhere,
    });

    // Moving back to the container root clears the parent.
    const reroot = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/folders/move`,
      { ids: [parent], targetFolderId: null },
    );
    expect(reroot.status).toBe(200);
    expect(reroot.body).toEqual({ succeeded: [parent], refused: [] });
    expect(await readFolderParent(services, s.team.id, parent)).toBeNull();
  } finally {
    await h.app.close();
  }
});

test('folder move refuses cycles into itself and into descendants', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    const top = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Top',
      createdByUserId: s.owner.userId,
    });
    const middle = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: top,
      name: 'Middle',
      createdByUserId: s.owner.userId,
    });
    const bottom = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: middle,
      name: 'Bottom',
      createdByUserId: s.owner.userId,
    });

    for (const [folderId, targetFolderId] of [
      [top, top],
      [top, bottom],
      [middle, bottom],
    ] as const) {
      const result = await h.move(
        ownerHeaders,
        `/api/projects/${s.projectId}/folders/move`,
        { ids: [folderId], targetFolderId },
      );
      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        succeeded: [],
        refused: [{ id: folderId, reason: 'move_cycle' }],
      });
    }
    expect(await readFolderParent(services, s.team.id, top)).toBeNull();
    expect(await readFolderParent(services, s.team.id, middle)).toBe(top);
    expect(await readFolderParent(services, s.team.id, bottom)).toBe(middle);
    const audit = await moveAuditRows(services, 'folder.moved.v1', s.team.id);
    expect(audit).toHaveLength(0);
  } finally {
    await h.app.close();
  }
});

test('folder move enforces the depth cap exactly at the boundary', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const container: Container = { projectId: s.projectId };
    // A chain f1..f9 at depths 1..9 inside the matter.
    let parentId: string | null = null;
    const chain: string[] = [];
    for (let depth = 1; depth <= 9; depth += 1) {
      parentId = await seedFolder(services, {
        orgId: s.team.id,
        container,
        parentId,
        name: `chain-${depth}`,
        createdByUserId: s.owner.userId,
      });
      chain.push(parentId);
    }
    // A height-2 subtree: root plus one child.
    const subtreeRoot = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'subtree',
      createdByUserId: s.owner.userId,
    });
    await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: subtreeRoot,
      name: 'subtree-child',
      createdByUserId: s.owner.userId,
    });

    // Under f8 (depth 8) the subtree root lands at depth 9 and its child at
    // depth 10 — exactly the cap, so the move succeeds.
    const atCap = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/folders/move`,
      { ids: [subtreeRoot], targetFolderId: chain[7] },
    );
    expect(atCap.status).toBe(200);
    expect(atCap.body).toEqual({ succeeded: [subtreeRoot], refused: [] });
    expect(await readFolderParent(services, s.team.id, subtreeRoot)).toBe(
      chain[7],
    );

    // Moving the same subtree under f9 (depth 9) would push the child to
    // depth 11 — refused with the closed depth reason.
    const overCap = await h.move(
      ownerHeaders,
      `/api/projects/${s.projectId}/folders/move`,
      { ids: [subtreeRoot], targetFolderId: chain[8] },
    );
    expect(overCap.status).toBe(200);
    expect(overCap.body).toEqual({
      succeeded: [],
      refused: [{ id: subtreeRoot, reason: 'folder_depth_exceeded' }],
    });
    expect(await readFolderParent(services, s.team.id, subtreeRoot)).toBe(
      chain[7],
    );
  } finally {
    await h.app.close();
  }
});

test('move input validation rejects malformed bodies before any work', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const ownerHeaders = h.jsonHeaders(s.owner.cookieHeaders);
    const path = `/api/projects/${s.projectId}/documents/move`;
    const valid = randomUUID();
    for (const body of [
      {},
      { ids: [] },
      { ids: [], targetFolderId: null },
      { ids: [valid] },
      { ids: [valid], targetFolderId: 'not-a-uuid' },
      { ids: ['not-a-uuid'], targetFolderId: null },
      { ids: [valid, valid], targetFolderId: null },
      { ids: [valid], targetFolderId: null, extra: 1 },
      {
        ids: Array.from({ length: 101 }, () => randomUUID()),
        targetFolderId: null,
      },
    ]) {
      const result = await h.move(ownerHeaders, path, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
    }
    const audit = await moveAuditRows(services, 'document.moved.v1', s.team.id);
    expect(audit).toHaveLength(0);
  } finally {
    await h.app.close();
  }
});

test('move definers bind the transaction claims and never probe another principal', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container: Container = { projectId: s.projectId };
    const folder = await seedFolder(services, {
      orgId: s.team.id,
      container,
      parentId: null,
      name: 'Claims',
      createdByUserId: s.owner.userId,
    });
    const document = await seedDocument(services, {
      orgId: s.team.id,
      container,
      folderId: null,
      uploaderUserId: s.owner.userId,
      displayName: 'claims.pdf',
    });
    const pools = createPlatformPools(services);
    try {
      await withAppTenant(
        pools.app,
        { orgId: s.team.id, userId: s.owner.userId },
        async (client) => {
          // Forged user input: the definer must refuse to act for anyone but
          // the transaction-bound principal.
          const forged = await client.query<{ outcome: string }>(
            'SELECT ops.document_move($1,$2,$3,$4,$5,$6,$7,$8) AS outcome',
            [
              s.team.id,
              s.editor.userId,
              s.projectId,
              null,
              null,
              null,
              document,
              folder,
            ],
          );
          expect(forged.rows[0]!.outcome).toBe('not_found');
          const honest = await client.query<{ outcome: string }>(
            'SELECT ops.document_move($1,$2,$3,$4,$5,$6,$7,$8) AS outcome',
            [
              s.team.id,
              s.owner.userId,
              s.projectId,
              null,
              null,
              null,
              document,
              folder,
            ],
          );
          expect(honest.rows[0]!.outcome).toBe('moved');
          // library containers reject malformed quadruples outright
          const malformed = await client.query<{ outcome: string }>(
            'SELECT ops.folder_move($1,$2,$3,$4,$5,$6,$7,$8) AS outcome',
            [
              s.team.id,
              s.owner.userId,
              s.projectId,
              'personal',
              'files',
              s.owner.userId,
              folder,
              null,
            ],
          );
          expect(malformed.rows[0]!.outcome).toBe('not_found');
        },
      );
    } finally {
      await pools.close();
    }
    expect(await readDocumentFolder(services, s.team.id, document)).toBe(
      folder,
    );
  } finally {
    await h.app.close();
  }
});
