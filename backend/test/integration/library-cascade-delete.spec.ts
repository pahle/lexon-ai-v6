// F7.2 task 6 — cascade delete backend. The folder cascade is a recursive
// enumeration problem over the existing F7 deletion machinery, never a new
// deletion mechanism: every document in the subtree is tombstoned through the
// same ops.document_mark_deleted path so ledger rows, deletion work rows and
// per-document audit events fire exactly as they do for single deletes, and
// the whole cascade is one transaction — partial cascades are impossible.
// Lock order is load-bearing (spec §3 Q4): the root folder first, then
// descendants ancestors-before-descendants ordered by depth then id, then
// document rows; an overlapping concurrent cascade can never deadlock because
// a blocked cascade holds nothing inside the other's subtree.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';
import type { Queryable } from '../../src/infrastructure/db/testing/project-fixture.js';
import { documentCleanupJobId } from '../../src/infrastructure/db/index.js';
import { validateAuditEvent } from '../../src/modules/audit/audit-event.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createOrganizationInspector } from '../../src/infrastructure/db/testing/organization-fixture.js';
import { createTestApi } from '../setup/test-api.js';
import { loadRuntimeConfig } from '../../src/config/runtime-config.js';
import { createAuthEnvironment } from '../setup/auth-environment.js';
import { securityHarness } from '../setup/security-harness.js';
import { IdentitySessionService } from '../../src/modules/identity-access/identity-session.service.js';
import { OrganizationSwitchService } from '../../src/modules/organizations/organization-switch.service.js';
import { createHash } from 'node:crypto';

// Migration rewind/replay stays first in file order: CREATE DATABASE TEMPLATE
// cannot run once the pool-heavy behavioral tests below hold connections.
test(
  'migration 0078 rewinds and replays the cascade-delete migration newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lc75_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      await migrateDatabase(migratorUrl);
      const journal = JSON.parse(
        await readFile(
          new URL('../../drizzle/meta/_journal.json', import.meta.url),
          'utf8',
        ),
      ) as { entries: Array<{ tag: string; when: number }> };
      expect(
        journal.entries.some(
          (entry) => entry.tag === '0078_folder_cascade_delete',
        ),
        '0078 journal entry must exist',
      ).toBe(true);
      const folderAuditProbe = {
        version: 1,
        eventId: randomUUID(),
        type: 'folder.deleted.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'success',
        orgId: randomUUID(),
        actorUserId: randomUUID(),
        metadata: {
          projectId: randomUUID(),
          folderId: randomUUID(),
          folderCount: 2,
          documentCount: 5,
        },
      };
      const provision =
        (await import('../../src/infrastructure/db/testing/provision.js')) as typeof import('../../src/infrastructure/db/testing/provision.js') & {
          revertFolderCascade0078ForUpgradeTest?: (
            url: string,
          ) => Promise<void>;
        };
      expect(typeof provision.revertFolderCascade0078ForUpgradeTest).toBe(
        'function',
      );
      await provision.revertFolderCascade0078ForUpgradeTest!(migratorUrl);
      const reverted = await openBackendClient(migratorUrl);
      try {
        const count = (
          await reverted.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='ops' AND p.proname='folder_delete_cascade'`,
          )
        ).rows[0]?.n;
        expect(count).toBe(0);
        // The upload-session folder reference is a hard foreign key again
        // once the cascade migration is rewound.
        const fk = (
          await reverted.query(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conname='upload_sessions_folder_fk'`,
          )
        ).rows[0]?.n;
        expect(fk).toBe(1);
        await expect(
          reverted.query('SELECT auth.lexon_validate_audit($1)', [
            JSON.stringify(folderAuditProbe),
          ]),
        ).rejects.toThrow('Invalid audit event');
      } finally {
        await reverted.end();
      }
      await migrateDatabase(migratorUrl);
      const replayed = await openBackendClient(migratorUrl);
      try {
        const count = (
          await replayed.query(
            `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='ops' AND p.proname='folder_delete_cascade'`,
          )
        ).rows[0]?.n;
        expect(count).toBe(1);
        const fk = (
          await replayed.query(
            `SELECT count(*)::int AS n FROM pg_constraint
             WHERE conname='upload_sessions_folder_fk'`,
          )
        ).rows[0]?.n;
        expect(fk).toBe(0);
        await expect(
          replayed.query('SELECT auth.lexon_validate_audit($1)', [
            JSON.stringify(folderAuditProbe),
          ]),
        ).resolves.toBeTruthy();
      } finally {
        await replayed.end();
      }
    } finally {
      await dropDatabase(adminConnection, cloneName).catch(() => undefined);
    }
  },
);

// ---------------------------------------------------------------------------
// Seed helpers. Everything is written as lexon_migrator so RLS never
// interferes with seeding; behavioral calls run as lexon_app inside tenant
// transactions with the GUCs bound, exactly like the production lane.
// ---------------------------------------------------------------------------

interface OrgSeed {
  orgId: string;
  users: {
    owner: string;
    admin: string;
    editor: string;
    viewer: string;
    member: string;
    outsider: string;
  };
  projectId: string;
}

async function seedOrg(pools: ReturnType<typeof createPlatformPools>) {
  const seed: OrgSeed = {
    orgId: randomUUID(),
    users: {
      owner: randomUUID(),
      admin: randomUUID(),
      editor: randomUUID(),
      viewer: randomUUID(),
      member: randomUUID(),
      outsider: randomUUID(),
    },
    projectId: randomUUID(),
  };
  const { orgId, users, projectId } = seed;
  const people = Object.values(users)
    .map(
      (id) =>
        `('${id}','F7.2 user','${id}@example.test',true,clock_timestamp(),clock_timestamp(),true,false)`,
    )
    .join(',');
  await pools.migrator.query(
    `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
     VALUES ${people}`,
  );
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ('${orgId}','F7.2 cascade team','f72-${randomUUID()}',clock_timestamp(),'team','active')`,
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at) VALUES
       ('${orgId}','${users.owner}','owner',clock_timestamp()),
       ('${orgId}','${users.admin}','admin',clock_timestamp()),
       ('${orgId}','${users.editor}','member',clock_timestamp()),
       ('${orgId}','${users.viewer}','member',clock_timestamp()),
       ('${orgId}','${users.member}','member',clock_timestamp())`,
    );
    await client.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ('${projectId}','${orgId}','${users.owner}','F7.2 matter','F72-001','litigation')`,
    );
    await client.query(
      `INSERT INTO app.project_members(org_id,project_id,user_id,role) VALUES
       ('${orgId}','${projectId}','${users.editor}','editor'),
       ('${orgId}','${projectId}','${users.viewer}','viewer')`,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return seed;
}

type Container =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind?: 'files' | 'templates';
      ownerUserId: string;
    };

function containerColumns(container: Container) {
  if (container.kind === 'project')
    return {
      projectId: container.projectId,
      scope: null,
      libraryKind: null,
      libraryOwner: null,
    };
  return {
    projectId: null,
    scope: container.scope,
    libraryKind: container.libraryKind ?? 'files',
    libraryOwner: container.scope === 'personal' ? container.ownerUserId : null,
  };
}

async function seedFolder(
  migrator: Queryable,
  input: {
    orgId: string;
    id: string;
    container: Container;
    parentId: string | null;
    name: string;
    createdBy: string;
  },
) {
  const columns = containerColumns(input.container);
  await migrator.query(
    `INSERT INTO app.folders
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        parent_id,name,created_by_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      input.orgId,
      input.id,
      columns.projectId,
      columns.scope,
      columns.libraryKind,
      columns.libraryOwner,
      input.parentId,
      input.name,
      input.createdBy,
    ],
  );
}

async function seedDocument(
  migrator: Queryable,
  input: {
    orgId: string;
    id: string;
    container: Container;
    folderId: string | null;
    uploadedBy: string;
    name?: string;
    versionCount?: number;
    tombstoned?: boolean;
  },
) {
  const columns = containerColumns(input.container);
  const versionCount = input.versionCount ?? 1;
  await migrator.query(
    `INSERT INTO app.documents
       (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
        folder_id,uploaded_by_user_id,display_name,version_count,deleted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      input.orgId,
      input.id,
      columns.projectId,
      columns.scope,
      columns.libraryKind,
      columns.libraryOwner,
      input.folderId,
      input.uploadedBy,
      input.name ?? 'seed.pdf',
      versionCount,
      input.tombstoned ? new Date() : null,
    ],
  );
  for (let version = 1; version <= versionCount; version++) {
    await migrator.query(
      `INSERT INTO app.document_versions
         (org_id,id,document_id,version_number,original_file_name,media_type,
          size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES ($1,$2,$3,$4,'seed.pdf','application/pdf',128,
         decode(repeat('ab',32),'hex'),$5,'ready',$6)`,
      [
        input.orgId,
        randomUUID(),
        input.id,
        version,
        `active/${input.orgId}/${input.id}/v${version}`,
        input.uploadedBy,
      ],
    );
  }
}

interface TreeSeed {
  root: string;
  child: string;
  grandchild: string;
  sibling: string;
  documents: {
    inRoot: string;
    inChild: string;
    inGrandchild: string;
    tombstonedInChild: string;
    inSibling: string;
  };
}

/** Three-level subtree (root → child → grandchild) plus a sibling folder
 * outside the subtree. Live documents at every level, one already-tombstoned
 * document in the child (invisible — never counted, but its folder reference
 * must still be cleared so the hard delete can proceed), one document in the
 * sibling (never part of the cascade). */
async function seedTree(
  migrator: Queryable,
  input: {
    orgId: string;
    container: Container;
    uploadedBy: string;
    foreignDocumentInGrandchild?: { uploadedBy: string };
  },
): Promise<TreeSeed> {
  const tree: TreeSeed = {
    root: randomUUID(),
    child: randomUUID(),
    grandchild: randomUUID(),
    sibling: randomUUID(),
    documents: {
      inRoot: randomUUID(),
      inChild: randomUUID(),
      inGrandchild: randomUUID(),
      tombstonedInChild: randomUUID(),
      inSibling: randomUUID(),
    },
  };
  const base = { orgId: input.orgId, container: input.container };
  // Sibling names are unique per container, so a test seeding several trees
  // into one container needs distinct names per tree. The 'Root' substring
  // stays part of the root name on purpose: the audit metadata leak probe
  // asserts it never appears in the wire shape.
  const tag = randomUUID().slice(0, 8);
  await seedFolder(migrator, {
    ...base,
    id: tree.root,
    parentId: null,
    name: `Root-${tag}`,
    createdBy: input.uploadedBy,
  });
  await seedFolder(migrator, {
    ...base,
    id: tree.child,
    parentId: tree.root,
    name: `Child-${tag}`,
    createdBy: input.uploadedBy,
  });
  await seedFolder(migrator, {
    ...base,
    id: tree.grandchild,
    parentId: tree.child,
    name: `Grandchild-${tag}`,
    createdBy: input.uploadedBy,
  });
  await seedFolder(migrator, {
    ...base,
    id: tree.sibling,
    parentId: null,
    name: `Sibling-${tag}`,
    createdBy: input.uploadedBy,
  });
  await seedDocument(migrator, {
    ...base,
    id: tree.documents.inRoot,
    folderId: tree.root,
    uploadedBy: input.uploadedBy,
    name: 'root.pdf',
    versionCount: 2,
  });
  await seedDocument(migrator, {
    ...base,
    id: tree.documents.inChild,
    folderId: tree.child,
    uploadedBy: input.uploadedBy,
    name: 'child.pdf',
  });
  await seedDocument(migrator, {
    ...base,
    id: tree.documents.inGrandchild,
    folderId: tree.grandchild,
    uploadedBy:
      input.foreignDocumentInGrandchild?.uploadedBy ?? input.uploadedBy,
    name: 'grandchild.pdf',
  });
  await seedDocument(migrator, {
    ...base,
    id: tree.documents.tombstonedInChild,
    folderId: tree.child,
    uploadedBy: input.uploadedBy,
    name: 'gone.pdf',
    tombstoned: true,
  });
  await seedDocument(migrator, {
    ...base,
    id: tree.documents.inSibling,
    folderId: tree.sibling,
    uploadedBy: input.uploadedBy,
    name: 'sibling.pdf',
  });
  return tree;
}

async function callCascade(
  appUrl: string,
  tenant: { orgId: string; userId: string },
  input: { folderId: string; folderCount: number; documentCount: number },
): Promise<Record<string, unknown>> {
  const lane = await openBackendClient(appUrl);
  try {
    await lane.query('BEGIN');
    await lane.query(`SELECT set_config('app.org_id',$1,true)`, [tenant.orgId]);
    await lane.query(`SELECT set_config('app.user_id',$1,true)`, [
      tenant.userId,
    ]);
    const result = await lane.query<{ r: Record<string, unknown> }>(
      'SELECT ops.folder_delete_cascade($1,$2,$3,$4,$5) AS r',
      [
        tenant.orgId,
        tenant.userId,
        input.folderId,
        input.folderCount,
        input.documentCount,
      ],
    );
    await lane.query('COMMIT');
    return result.rows[0]!.r;
  } catch (error) {
    await lane.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await lane.end().catch(() => undefined);
  }
}

async function treeState(
  pools: ReturnType<typeof createPlatformPools>,
  ids: {
    folders: string[];
    documents: string[];
  },
) {
  const row = (
    await pools.migrator.query<{
      folders_live: number;
      documents_live: number;
      documents_tombstoned: number;
      documents_in_folders: number;
      ledger_rows: number;
      work_rows: number;
    }>(
      `SELECT
         (SELECT count(*)::int FROM app.folders WHERE id=ANY($1::uuid[])) AS folders_live,
         (SELECT count(*)::int FROM app.documents WHERE id=ANY($2::uuid[]) AND deleted_at IS NULL) AS documents_live,
         (SELECT count(*)::int FROM app.documents WHERE id=ANY($2::uuid[]) AND deleted_at IS NOT NULL) AS documents_tombstoned,
         (SELECT count(*)::int FROM app.documents WHERE id=ANY($2::uuid[]) AND folder_id IS NOT NULL) AS documents_in_folders,
         (SELECT count(*)::int FROM ops.deletion_ledger WHERE document_id=ANY($2::uuid[])) AS ledger_rows,
         (SELECT count(*)::int FROM app.document_deletion_work WHERE document_id=ANY($2::uuid[])) AS work_rows`,
      [ids.folders, ids.documents],
    )
  ).rows[0]!;
  return row;
}

const MATTER_COUNTS = { folderCount: 3, documentCount: 3 };

// ---------------------------------------------------------------------------
// Definer-level behavior (direct SQL as lexon_app — the production lane).
// ---------------------------------------------------------------------------

test('cascade definer: matter owner deletes the whole subtree through the single-document path', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.owner,
    });
    const result = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(result.result).toBe('deleted');
    expect(result.folderCount).toBe(3);
    expect(result.documentCount).toBe(3);
    const documents = result.documents as Array<Record<string, unknown>>;
    expect(documents).toHaveLength(3);
    const byId = new Map(documents.map((row) => [row.documentId, row]));
    // Every document carries its pre-delete version count and container for
    // the service's per-document audit fanout.
    expect(byId.get(tree.documents.inRoot)).toMatchObject({
      versionCount: 2,
      projectId: org.projectId,
    });
    expect(byId.get(tree.documents.inChild)).toMatchObject({ versionCount: 1 });
    expect(byId.get(tree.documents.inGrandchild)).toMatchObject({
      versionCount: 1,
    });
    const state = await treeState(pools, {
      folders: [tree.root, tree.child, tree.grandchild, tree.sibling],
      documents: [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
        tree.documents.tombstonedInChild,
        tree.documents.inSibling,
      ],
    });
    // The subtree folders are hard-deleted; the sibling survives untouched.
    expect(state.folders_live).toBe(1);
    // Three live documents tombstoned; the previously-tombstoned one stays
    // tombstoned; the sibling document is untouched.
    expect(state.documents_tombstoned).toBe(4);
    expect(state.documents_live).toBe(1);
    // Every document's folder reference is cleared — including the
    // already-tombstoned row — so the hard delete never violates the FK.
    expect(state.documents_in_folders).toBe(1);
    // Ledger and work rows fire per document — the same capture the
    // single-document path produces, three live documents each.
    expect(state.ledger_rows).toBe(3);
    expect(state.work_rows).toBe(3);
    const ledger = await pools.migrator.query<{
      document_id: string;
      cause: string;
      actor_user_id: string;
      document_version_ids: string[];
    }>(
      `SELECT document_id, cause, actor_user_id, document_version_ids
       FROM ops.deletion_ledger WHERE org_id=$1 ORDER BY document_id`,
      [org.orgId],
    );
    expect(ledger.rows).toHaveLength(3);
    for (const row of ledger.rows) {
      expect(row.cause).toBe('document_delete');
      expect(row.actor_user_id).toBe(org.users.owner);
      expect(row.document_version_ids.length).toBeGreaterThanOrEqual(1);
    }
  } finally {
    await pools.close();
  }
});

test('cascade definer: counts recomputed under lock refuse a stale confirmation and touch nothing', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.owner,
    });
    for (const stale of [
      { folderCount: 2, documentCount: 3 },
      { folderCount: 3, documentCount: 2 },
      { folderCount: 3, documentCount: 4 },
    ]) {
      const result = await callCascade(
        services.appUrl,
        { orgId: org.orgId, userId: org.users.owner },
        { folderId: tree.root, ...stale },
      );
      expect(result.result).toBe('counts_changed');
      // The refusal carries the fresh counts so the caller can re-confirm
      // without a second round trip.
      expect(result.folderCount).toBe(3);
      expect(result.documentCount).toBe(3);
    }
    const state = await treeState(pools, {
      folders: [tree.root, tree.child, tree.grandchild],
      documents: [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
        tree.documents.tombstonedInChild,
      ],
    });
    expect(state.folders_live).toBe(3);
    expect(state.documents_live).toBe(3);
    expect(state.ledger_rows).toBe(0);
    expect(state.work_rows).toBe(0);
  } finally {
    await pools.close();
  }
});

test('cascade definer: matter editor deletes only subtrees whose documents are all their own uploads', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    // Editor-owned subtree: every document uploaded by the editor.
    const own = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.editor,
    });
    const allowed = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.editor },
      { folderId: own.root, ...MATTER_COUNTS },
    );
    expect(allowed.result).toBe('deleted');
    // A subtree containing even one document uploaded by someone else blocks
    // the editor entirely — and touches nothing.
    const foreign = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.editor,
      foreignDocumentInGrandchild: { uploadedBy: org.users.owner },
    });
    const blocked = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.editor },
      { folderId: foreign.root, ...MATTER_COUNTS },
    );
    expect(blocked.result).toBe('forbidden');
    const state = await treeState(pools, {
      folders: [foreign.root, foreign.child, foreign.grandchild],
      documents: [
        foreign.documents.inRoot,
        foreign.documents.inChild,
        foreign.documents.inGrandchild,
      ],
    });
    expect(state.folders_live).toBe(3);
    expect(state.documents_live).toBe(3);
    expect(state.ledger_rows).toBe(0);
    // The matter owner is exempt from the per-item constraint.
    const byOwner = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: foreign.root, ...MATTER_COUNTS },
    );
    expect(byOwner.result).toBe('deleted');
  } finally {
    await pools.close();
  }
});

test('cascade definer: viewer is forbidden, non-member and cross-org collapse to not_found', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const other = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.owner,
    });
    const viewer = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.viewer },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(viewer.result).toBe('forbidden');
    // A plain org member without a project role cannot see the matter at all.
    const member = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.member },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(member.result).toBe('not_found');
    const outsider = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.outsider },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(outsider.result).toBe('not_found');
    // Cross-org: the other organization's owner addressing this folder under
    // their own tenant context can never resolve it. Probed through the
    // original org lens with a foreign user — claim binding refuses first.
    const foreign = await callCascade(
      services.appUrl,
      { orgId: other.orgId, userId: other.users.owner },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(foreign.result).toBe('not_found');
    // A missing folder id is the same not_found.
    const missing = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: randomUUID(), ...MATTER_COUNTS },
    );
    expect(missing.result).toBe('not_found');
    const state = await treeState(pools, {
      folders: [tree.root, tree.child, tree.grandchild],
      documents: [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
      ],
    });
    expect(state.folders_live).toBe(3);
    expect(state.documents_live).toBe(3);
  } finally {
    await pools.close();
  }
});

test('cascade definer: personal library is owner-only — even org admins get not_found', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = {
      kind: 'library',
      scope: 'personal',
      ownerUserId: org.users.member,
    };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.member,
    });
    // Org owner and admin have no personal-library arm at all: invisible.
    for (const actor of [org.users.owner, org.users.admin, org.users.editor]) {
      const result = await callCascade(
        services.appUrl,
        { orgId: org.orgId, userId: actor },
        { folderId: tree.root, ...MATTER_COUNTS },
      );
      expect(result.result).toBe('not_found');
    }
    const own = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.member },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    expect(own.result).toBe('deleted');
    expect(own.libraryScope).toBe('personal');
    expect(own.libraryKind).toBe('files');
    const state = await treeState(pools, {
      folders: [tree.root, tree.child, tree.grandchild],
      documents: [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
      ],
    });
    expect(state.folders_live).toBe(0);
    expect(state.ledger_rows).toBe(3);
  } finally {
    await pools.close();
  }
});

test('cascade definer: firm library delete is owner/admin only, plain member is forbidden', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = {
      kind: 'library',
      scope: 'firm',
      ownerUserId: '',
    };
    const seedFirmTree = () =>
      seedTree(pools.migrator, {
        orgId: org.orgId,
        container,
        uploadedBy: org.users.admin,
      });
    const memberTree = await seedFirmTree();
    const member = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.member },
      { folderId: memberTree.root, ...MATTER_COUNTS },
    );
    expect(member.result).toBe('forbidden');
    const memberState = await treeState(pools, {
      folders: [memberTree.root, memberTree.child, memberTree.grandchild],
      documents: [
        memberTree.documents.inRoot,
        memberTree.documents.inChild,
        memberTree.documents.inGrandchild,
      ],
    });
    expect(memberState.folders_live).toBe(3);
    const adminTree = await seedFirmTree();
    const admin = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.admin },
      { folderId: adminTree.root, ...MATTER_COUNTS },
    );
    expect(admin.result).toBe('deleted');
    expect(admin.libraryScope).toBe('firm');
    const ownerTree = await seedFirmTree();
    const owner = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: ownerTree.root, ...MATTER_COUNTS },
    );
    expect(owner.result).toBe('deleted');
  } finally {
    await pools.close();
  }
});

test('cascade definer: in-flight upload sessions survive with their folder reference dangling', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.owner,
    });
    const sessionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.document_upload_sessions
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          folder_id,owner_user_id)
       VALUES ($1,$2,$3,NULL,NULL,NULL,$4,$5)`,
      [org.orgId, sessionId, org.projectId, tree.child, org.users.owner],
    );
    const result = await callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    // The session row must not block the cascade: it survives the folder
    // hard-delete with its folder reference dangling so completion can
    // revalidate liveness and refuse (spec §3 Q4 must-fix-2).
    expect(result.result).toBe('deleted');
    const session = await pools.migrator.query<{
      folder_id: string | null;
    }>(
      'SELECT folder_id FROM app.document_upload_sessions WHERE org_id=$1 AND id=$2',
      [org.orgId, sessionId],
    );
    expect(session.rows[0]?.folder_id).toBe(tree.child);
  } finally {
    await pools.close();
  }
});

test('cascade definer: overlapping concurrent cascades never deadlock and exactly one deletes', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const org = await seedOrg(pools);
    const container: Container = { kind: 'project', projectId: org.projectId };
    const tree = await seedTree(pools.migrator, {
      orgId: org.orgId,
      container,
      uploadedBy: org.users.owner,
    });
    // One cascade targets the root, the other the child inside it. Lock order
    // makes deadlock impossible: whichever blocks waits on a row outside its
    // own subtree while holding nothing inside the winner's.
    const rootRun = callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      { folderId: tree.root, ...MATTER_COUNTS },
    );
    const childRun = callCascade(
      services.appUrl,
      { orgId: org.orgId, userId: org.users.owner },
      {
        folderId: tree.child,
        folderCount: 2,
        documentCount: 2,
      },
    );
    const outcomes = await Promise.all(
      [rootRun, childRun].map(async (promise) => {
        try {
          return (await promise).result as string;
        } catch (error) {
          // A deadlock would surface here as a database error — it must never.
          return `error:${(error as Error).message}`;
        }
      }),
    );
    for (const outcome of outcomes) expect(outcome).not.toMatch(/^error:/);
    expect(outcomes.filter((outcome) => outcome === 'deleted')).toHaveLength(1);
    expect(
      outcomes.filter((outcome) =>
        ['not_found', 'counts_changed'].includes(outcome),
      ),
    ).toHaveLength(1);
    // No partial remnants: the child and grandchild share one fate.
    const folders = await pools.migrator.query<{ id: string }>(
      'SELECT id FROM app.folders WHERE org_id=$1 AND id=ANY($2::uuid[])',
      [org.orgId, [tree.root, tree.child, tree.grandchild]],
    );
    const surviving = new Set(folders.rows.map((row) => row.id));
    expect(surviving.has(tree.child)).toBe(surviving.has(tree.grandchild));
  } finally {
    await pools.close();
  }
});

// ---------------------------------------------------------------------------
// Audit contract lockstep: the zod union and the SQL admission validator must
// accept and reject exactly the same shapes.
// ---------------------------------------------------------------------------

test('audit lockstep: folder.deleted.v1 and the container-extended document.deleted.v1', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const base = {
      version: 1,
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      orgId: randomUUID(),
      actorUserId: randomUUID(),
    };
    const matterFolder = {
      ...base,
      eventId: randomUUID(),
      type: 'folder.deleted.v1',
      metadata: {
        projectId: randomUUID(),
        folderId: randomUUID(),
        folderCount: 2,
        documentCount: 5,
      },
    };
    const libraryFolder = {
      ...base,
      eventId: randomUUID(),
      type: 'folder.deleted.v1',
      metadata: {
        libraryScope: 'firm',
        libraryKind: 'templates',
        folderId: randomUUID(),
        folderCount: 1,
        documentCount: 0,
      },
    };
    const libraryDocument = {
      ...base,
      eventId: randomUUID(),
      type: 'document.deleted.v1',
      metadata: {
        libraryScope: 'personal',
        libraryKind: 'files',
        documentId: randomUUID(),
        versionCount: 2,
      },
    };
    const matterDocument = {
      ...base,
      eventId: randomUUID(),
      type: 'document.deleted.v1',
      metadata: {
        projectId: randomUUID(),
        documentId: randomUUID(),
        versionCount: 1,
      },
    };
    const invalidBothContainers = {
      ...base,
      eventId: randomUUID(),
      type: 'document.deleted.v1',
      metadata: {
        projectId: randomUUID(),
        libraryScope: 'firm',
        libraryKind: 'files',
        documentId: randomUUID(),
        versionCount: 1,
      },
    };
    const invalidEmptyFolderCounts = {
      ...base,
      eventId: randomUUID(),
      type: 'folder.deleted.v1',
      metadata: {
        projectId: randomUUID(),
        folderId: randomUUID(),
        folderCount: 0,
        documentCount: 0,
      },
    };
    const invalidExtraKey = {
      ...base,
      eventId: randomUUID(),
      type: 'folder.deleted.v1',
      metadata: {
        projectId: randomUUID(),
        folderId: randomUUID(),
        folderCount: 1,
        documentCount: 1,
        folderName: 'K1 leak',
      },
    };
    for (const valid of [
      matterFolder,
      libraryFolder,
      libraryDocument,
      matterDocument,
    ]) {
      expect(() => validateAuditEvent(valid), valid.type).not.toThrow();
      await expect(
        pools.migrator.query('SELECT auth.lexon_validate_audit($1)', [
          JSON.stringify(valid),
        ]),
      ).resolves.toBeTruthy();
    }
    for (const invalid of [
      invalidBothContainers,
      invalidEmptyFolderCounts,
      invalidExtraKey,
    ]) {
      expect(() => validateAuditEvent(invalid), invalid.type).toThrow();
      await expect(
        pools.migrator.query('SELECT auth.lexon_validate_audit($1)', [
          JSON.stringify(invalid),
        ]),
      ).rejects.toThrow('Invalid audit event');
    }
  } finally {
    await pools.close();
  }
});

// ---------------------------------------------------------------------------
// HTTP API behavior: enumeration, confirmed-count cascade delete, bulk
// document delete, upload-completion revalidation. Real boot, real auth.
// ---------------------------------------------------------------------------

const password = 'Library-cascade-42!';
const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.7 cascade probe body\n'));

function sha256hex(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

async function boot(services: Parameters<typeof createAuthEnvironment>[0]) {
  const env = createAuthEnvironment(
    services,
    `/tmp/lexon-cascade-${randomUUID()}.json`,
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
  const pools = createPlatformPools(services);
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
  /** Team workspace with distinct org roles: the first user owns the org,
   * the second is admin, the rest plain members. Project membership is
   * assigned per test through the members API. */
  async function scenario() {
    const owner = await signIn('Cascade owner');
    const admin = await signIn('Cascade admin');
    const editor = await signIn('Cascade editor');
    const viewer = await signIn('Cascade viewer');
    const member = await signIn('Cascade member');
    const outsider = await signIn('Cascade outsider');
    const team = await organizations.seedTeam([owner.userId]);
    for (const user of [admin, editor, viewer, member])
      await pools.migrator.query(
        `INSERT INTO auth.member(id,organization_id,user_id,role,created_at)
         VALUES ($1,$2,$3,$4,now())`,
        [
          randomUUID(),
          team.id,
          user.userId,
          user === admin ? 'admin' : 'member',
        ],
      );
    for (const user of [owner, admin, editor, viewer, member, outsider])
      if (user !== outsider) await activate(user, team.id);
    const created = await fetch(`${origin}/api/projects`, {
      method: 'POST',
      headers: jsonHeaders(owner.cookieHeaders),
      body: JSON.stringify({ name: 'Cascade matter' }),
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
  return {
    app,
    origin,
    env,
    scenario,
    jsonHeaders,
    pools,
    activate,
  };
}

function matterContainer(projectId: string): Container {
  return { kind: 'project', projectId };
}

test('api: enumeration computes exact fresh counts and the confirmed delete cascades with full audit and outbox fanout', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container = matterContainer(s.projectId);
    const tree = await seedTree(h.pools.migrator, {
      orgId: s.team.id,
      container,
      uploadedBy: s.owner.userId,
    });
    const countsUrl = `${h.origin}/api/projects/${s.projectId}/folders/${tree.root}/delete-counts`;
    const counts = await fetch(countsUrl, {
      headers: h.jsonHeaders(s.owner.cookieHeaders),
    });
    expect(counts.status).toBe(200);
    const body = (await counts.json()) as {
      folderCount: number;
      documentCount: number;
    };
    // Three subtree folders; three live documents (the tombstoned row and
    // the sibling subtree never count).
    expect(body).toEqual({ folderCount: 3, documentCount: 3 });

    // Stale confirmation is a clear conflict — nothing is deleted.
    const stale = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders/${tree.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 2 }),
      },
    );
    expect(stale.status).toBe(409);
    const afterStale = await fetch(countsUrl, {
      headers: h.jsonHeaders(s.owner.cookieHeaders),
    });
    expect(afterStale.status).toBe(200);

    const confirmed = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders/${tree.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 3 }),
      },
    );
    expect(confirmed.status).toBe(204);
    // The folder is gone for everyone afterwards — the identical 404.
    const gone = await fetch(countsUrl, {
      headers: h.jsonHeaders(s.owner.cookieHeaders),
    });
    expect(gone.status).toBe(404);

    // Audit fanout: one document.deleted.v1 per document plus exactly one
    // folder.deleted.v1 summary carrying counts metadata.
    const audits = await h.pools.migrator.query<{
      type: string;
      metadata: Record<string, unknown>;
      actor_user_id: string;
    }>(
      `SELECT type, metadata, actor_user_id FROM ops.audit_events
       WHERE org_id=$1 AND type IN ('document.deleted.v1','folder.deleted.v1')
       ORDER BY type`,
      [s.team.id],
    );
    const perDocument = audits.rows.filter(
      (row) => row.type === 'document.deleted.v1',
    );
    expect(perDocument).toHaveLength(3);
    const auditedIds = perDocument.map(
      (row) => row.metadata.documentId as string,
    );
    expect(auditedIds.sort()).toEqual(
      [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
      ].sort(),
    );
    for (const row of perDocument) {
      expect(row.metadata.projectId).toBe(s.projectId);
      expect(typeof row.metadata.versionCount).toBe('number');
      expect(row.actor_user_id).toBe(s.owner.userId);
    }
    const summaries = audits.rows.filter(
      (row) => row.type === 'folder.deleted.v1',
    );
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.metadata).toMatchObject({
      projectId: s.projectId,
      folderId: tree.root,
      folderCount: 3,
      documentCount: 3,
    });
    expect(JSON.stringify(summaries[0]!.metadata)).not.toContain('Root');

    // Outbox fanout: one deterministic cleanup job per document.
    const outbox = await h.pools.migrator.query<{
      id: string;
      type: string;
    }>(
      `SELECT id, type FROM ops.outbox
       WHERE org_id=$1 AND type='document.cleanup.v1'`,
      [s.team.id],
    );
    const cleanupIds = outbox.rows.map((row) => row.id).sort();
    expect(cleanupIds).toEqual(
      [
        documentCleanupJobId(tree.documents.inRoot),
        documentCleanupJobId(tree.documents.inChild),
        documentCleanupJobId(tree.documents.inGrandchild),
      ].sort(),
    );
    // Tombstones plus ledger/work capture are in place per document.
    const state = await treeState(h.pools, {
      folders: [tree.root, tree.child, tree.grandchild, tree.sibling],
      documents: [
        tree.documents.inRoot,
        tree.documents.inChild,
        tree.documents.inGrandchild,
        tree.documents.inSibling,
      ],
    });
    expect(state.folders_live).toBe(1);
    expect(state.ledger_rows).toBe(3);
    expect(state.work_rows).toBe(3);
  } finally {
    await h.pools.close();
    await h.app.close();
  }
});

test('api: enumeration and delete hide existence across containers and callers', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container = matterContainer(s.projectId);
    const tree = await seedTree(h.pools.migrator, {
      orgId: s.team.id,
      container,
      uploadedBy: s.owner.userId,
    });
    // A library folder addressed through the matter route is not_found, and
    // vice versa: containers are separate universes.
    const libraryContainer: Container = {
      kind: 'library',
      scope: 'personal',
      ownerUserId: s.owner.userId,
    };
    const libraryTree = await seedTree(h.pools.migrator, {
      orgId: s.team.id,
      container: libraryContainer,
      uploadedBy: s.owner.userId,
    });
    const crossMatter = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders/${libraryTree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(crossMatter.status).toBe(404);
    const crossLibrary = await fetch(
      `${h.origin}/api/library/personal/files/folders/${tree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(crossLibrary.status).toBe(404);
    // The owner's own personal library enumerates fine.
    const own = await fetch(
      `${h.origin}/api/library/personal/files/folders/${libraryTree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect(own.status).toBe(200);
    // Another member's view of the owner's personal library: nothing.
    const foreign = await fetch(
      `${h.origin}/api/library/personal/files/folders/${libraryTree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.editor.cookieHeaders) },
    );
    expect(foreign.status).toBe(404);
    // Outsider without org membership: no route resolves either container.
    const outsider = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders/${tree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.outsider.cookieHeaders) },
    );
    expect(outsider.status).toBe(404);
    // Delete attempts on the same invisible shapes collapse identically.
    const crossDelete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/folders/${libraryTree.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 3 }),
      },
    );
    expect(crossDelete.status).toBe(404);
    // Malformed inputs are client errors, never server errors.
    const invalidScope = await fetch(
      `${h.origin}/api/library/neither/files/folders/${libraryTree.root}/delete-counts`,
      { headers: h.jsonHeaders(s.owner.cookieHeaders) },
    );
    expect([400, 404]).toContain(invalidScope.status);
  } finally {
    await h.pools.close();
    await h.app.close();
  }
});

test('api: library cascade delete — personal owner and firm admin succeed, firm member refused', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    // Personal library of the plain member: only they can delete.
    const personal = await seedTree(h.pools.migrator, {
      orgId: s.team.id,
      container: {
        kind: 'library',
        scope: 'personal',
        ownerUserId: s.member.userId,
      },
      uploadedBy: s.member.userId,
    });
    const memberDelete = await fetch(
      `${h.origin}/api/library/personal/files/folders/${personal.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.member.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 3 }),
      },
    );
    expect(memberDelete.status).toBe(204);
    const personalAudits = await h.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='folder.deleted.v1'`,
      [s.team.id],
    );
    expect(personalAudits.rows).toHaveLength(1);
    expect(personalAudits.rows[0]!.metadata).toMatchObject({
      libraryScope: 'personal',
      libraryKind: 'files',
      folderCount: 3,
      documentCount: 3,
    });
    expect(personalAudits.rows[0]!.metadata.projectId).toBeUndefined();

    // Firm library: plain members are forbidden; admins delete.
    const firm = await seedTree(h.pools.migrator, {
      orgId: s.team.id,
      container: { kind: 'library', scope: 'firm', ownerUserId: '' },
      uploadedBy: s.admin.userId,
    });
    const memberAttempt = await fetch(
      `${h.origin}/api/library/firm/files/folders/${firm.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.member.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 3 }),
      },
    );
    expect(memberAttempt.status).toBe(403);
    const adminDelete = await fetch(
      `${h.origin}/api/library/firm/files/folders/${firm.root}`,
      {
        method: 'DELETE',
        headers: h.jsonHeaders(s.admin.cookieHeaders),
        body: JSON.stringify({ folderCount: 3, documentCount: 3 }),
      },
    );
    expect(adminDelete.status).toBe(204);
    // Per-document events for the library cascade carry the library
    // container, never a project id.
    const documentAudits = await h.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='document.deleted.v1'
         AND metadata->>'libraryScope'='firm'`,
      [s.team.id],
    );
    expect(documentAudits.rows).toHaveLength(3);
    for (const row of documentAudits.rows) {
      expect(row.metadata.projectId).toBeUndefined();
      expect(row.metadata.libraryKind).toBe('files');
    }
  } finally {
    await h.pools.close();
    await h.app.close();
  }
});

test('api: bulk document delete collects per-item outcomes through the same tombstone path', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container = matterContainer(s.projectId);
    // Editor-owned document, owner-owned document, and a document in the
    // owner's personal library — only the first may delete for the editor.
    const ownDoc = randomUUID();
    await seedDocument(h.pools.migrator, {
      orgId: s.team.id,
      id: ownDoc,
      container,
      folderId: null,
      uploadedBy: s.editor.userId,
      name: 'editor-own.pdf',
      versionCount: 2,
    });
    const ownerDoc = randomUUID();
    await seedDocument(h.pools.migrator, {
      orgId: s.team.id,
      id: ownerDoc,
      container,
      folderId: null,
      uploadedBy: s.owner.userId,
      name: 'owner.pdf',
    });
    const libraryDoc = randomUUID();
    await seedDocument(h.pools.migrator, {
      orgId: s.team.id,
      id: libraryDoc,
      container: {
        kind: 'library',
        scope: 'personal',
        ownerUserId: s.editor.userId,
      },
      folderId: null,
      uploadedBy: s.editor.userId,
      name: 'library.pdf',
    });
    const missing = randomUUID();
    const response = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/delete`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.editor.cookieHeaders),
        body: JSON.stringify({
          ids: [ownDoc, ownerDoc, missing, libraryDoc],
        }),
      },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      succeeded: string[];
      refused: Array<{ id: string; reason: string }>;
    };
    expect(body.succeeded).toEqual([ownDoc]);
    const refusals = new Map(body.refused.map((row) => [row.id, row.reason]));
    expect(refusals.get(ownerDoc)).toBe('forbidden');
    expect(refusals.get(missing)).toBe('not_found');
    // Container scoping: the library document exists and is visible to the
    // editor in their library — but it is not in this matter, so the bulk
    // path refuses it exactly like an absent id.
    expect(refusals.get(libraryDoc)).toBe('not_found');
    // Tombstone path artifacts exist for the succeeded item only.
    const state = await treeState(h.pools, {
      folders: [],
      documents: [ownDoc, ownerDoc, libraryDoc],
    });
    expect(state.ledger_rows).toBe(1);
    expect(state.work_rows).toBe(1);
    expect(state.documents_live).toBe(2);
    const audits = await h.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='document.deleted.v1'`,
      [s.team.id],
    );
    expect(audits.rows).toHaveLength(1);
    expect(audits.rows[0]!.metadata).toMatchObject({
      projectId: s.projectId,
      documentId: ownDoc,
      versionCount: 2,
    });
    const outbox = await h.pools.migrator.query<{ id: string }>(
      `SELECT id FROM ops.outbox WHERE org_id=$1 AND type='document.cleanup.v1'`,
      [s.team.id],
    );
    expect(outbox.rows.map((row) => row.id)).toEqual([
      documentCleanupJobId(ownDoc),
    ]);

    // The owner lane deletes the remaining matter document.
    const ownerDelete = await fetch(
      `${h.origin}/api/projects/${s.projectId}/documents/delete`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.owner.cookieHeaders),
        body: JSON.stringify({ ids: [ownerDoc] }),
      },
    );
    expect(ownerDelete.status).toBe(200);
    const ownerBody = (await ownerDelete.json()) as { succeeded: string[] };
    expect(ownerBody.succeeded).toEqual([ownerDoc]);

    // Library-side bulk delete: the editor's personal library document.
    const libraryDelete = await fetch(
      `${h.origin}/api/library/personal/files/documents/delete`,
      {
        method: 'POST',
        headers: h.jsonHeaders(s.editor.cookieHeaders),
        body: JSON.stringify({ ids: [libraryDoc] }),
      },
    );
    expect(libraryDelete.status).toBe(200);
    const libraryBody = (await libraryDelete.json()) as {
      succeeded: string[];
    };
    expect(libraryBody.succeeded).toEqual([libraryDoc]);
    const libraryAudit = await h.pools.migrator.query<{
      metadata: Record<string, unknown>;
    }>(
      `SELECT metadata FROM ops.audit_events
       WHERE org_id=$1 AND type='document.deleted.v1'
         AND metadata->>'documentId'=$2`,
      [s.team.id, libraryDoc],
    );
    expect(libraryAudit.rows).toHaveLength(1);
    expect(libraryAudit.rows[0]!.metadata).toMatchObject({
      libraryScope: 'personal',
      libraryKind: 'files',
    });

    // Validation discipline: empty input, duplicate ids, and over-cap input
    // are client errors — never partial server state.
    for (const invalid of [
      { ids: [] },
      { ids: [ownerDoc, ownerDoc] },
      { ids: Array.from({ length: 101 }, () => randomUUID()) },
      { ids: ['not-a-uuid'] },
    ]) {
      const bad = await fetch(
        `${h.origin}/api/projects/${s.projectId}/documents/delete`,
        {
          method: 'POST',
          headers: h.jsonHeaders(s.owner.cookieHeaders),
          body: JSON.stringify(invalid),
        },
      );
      expect(bad.status, JSON.stringify(invalid)).toBe(400);
    }
  } finally {
    await h.pools.close();
    await h.app.close();
  }
});

test('api: upload completion into a deleted folder refuses and materializes nothing', async ({
  services,
}) => {
  const h = await boot(services);
  try {
    const s = await h.scenario();
    const container = matterContainer(s.projectId);
    async function seedBoundSession(folderId: string | null) {
      const sessionId = randomUUID();
      const fileId = randomUUID();
      const quarantineKey = `quarantine/${s.team.id}/${sessionId}/${fileId}/${randomUUID()}`;
      await h.pools.migrator.query(
        `INSERT INTO app.document_upload_sessions
           (org_id,id,project_id,folder_id,owner_user_id)
         VALUES ($1,$2,$3,$4,$5)`,
        [s.team.id, sessionId, s.projectId, folderId, s.owner.userId],
      );
      await h.pools.migrator.query(
        `INSERT INTO app.document_upload_session_files
           (org_id,session_id,id,declared_name,media_type,size_bytes,sha256,
            state,quarantine_object_key)
         VALUES ($1,$2,$3,'bound.pdf','application/pdf',$4,decode($5,'hex'),
           'pending',$6)`,
        [
          s.team.id,
          sessionId,
          fileId,
          pdfBytes.byteLength,
          sha256hex(pdfBytes),
          quarantineKey,
        ],
      );
      const { S3Storage } =
        await import('../../src/infrastructure/storage/index.js');
      const storage = new S3Storage({
        endpoint: services.s3.endpoint,
        bucket: services.s3.bucket,
        region: 'us-east-1',
        credentials: services.s3.credentials,
        healthTimeoutMs: 2000,
      });
      await storage.put(quarantineKey, pdfBytes);
      return { sessionId, fileId };
    }
    async function complete(sessionId: string, fileId: string) {
      return fetch(
        `${h.origin}/api/projects/${s.projectId}/upload-sessions/${sessionId}/files/${fileId}/complete`,
        { method: 'POST', headers: h.jsonHeaders(s.owner.cookieHeaders) },
      );
    }
    // Live folder control: completion succeeds.
    const liveFolder = randomUUID();
    await seedFolder(h.pools.migrator, {
      orgId: s.team.id,
      id: liveFolder,
      container,
      parentId: null,
      name: 'Live',
      createdBy: s.owner.userId,
    });
    const control = await seedBoundSession(liveFolder);
    const controlled = await complete(control.sessionId, control.fileId);
    expect(controlled.status).toBe(200);

    // Deleted folder: the completion transaction revalidates folder liveness
    // and the file is terminally refused (folder_not_found) — the wire
    // refusal machine, not a retryable conflict; no document materializes.
    const doomedFolder = randomUUID();
    await seedFolder(h.pools.migrator, {
      orgId: s.team.id,
      id: doomedFolder,
      container,
      parentId: null,
      name: 'Doomed',
      createdBy: s.owner.userId,
    });
    const bound = await seedBoundSession(doomedFolder);
    await h.pools.migrator.query(
      'DELETE FROM app.folders WHERE org_id=$1 AND id=$2',
      [s.team.id, doomedFolder],
    );
    const refused = await complete(bound.sessionId, bound.fileId);
    expect(refused.status).toBe(200);
    const refusedBody = (await refused.json()) as {
      state: string;
      refusalReason: string | null;
    };
    expect(refusedBody.state).toBe('refused');
    expect(refusedBody.refusalReason).toBe('folder_not_found');
    const documents = await h.pools.migrator.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM app.documents d
       JOIN app.document_upload_session_files f
         ON f.org_id=d.org_id AND f.resulting_document_id=d.id
       WHERE f.org_id=$1 AND f.session_id=$2`,
      [s.team.id, bound.sessionId],
    );
    expect(documents.rows[0]!.n).toBe(0);
  } finally {
    await h.pools.close();
    await h.app.close();
  }
});
