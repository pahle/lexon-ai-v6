import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { createAppendGrantInspector } from '../../src/infrastructure/db/testing/audit-fixture.js';
import { LifecycleDeletionService } from '../../src/modules/lifecycle/index.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { LegalHoldService } from '../../src/modules/lifecycle/legal-hold.service.js';
import { FolderDeleteService } from '../../src/modules/documents/folder-delete.service.js';

async function seedDocument(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
) {
  const documentId = randomUUID();
  const versionId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.documents (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
     VALUES ($1,$2,$3,$4,'held.pdf',1)`,
    [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
  );
  await pools.migrator.query(
    `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
     VALUES ($1,$2,$3,1,'held.pdf','application/pdf',128,decode($4,'hex'),'org/held/v1.pdf','ready',$5)`,
    [
      scenario.orgId,
      versionId,
      documentId,
      createHash('sha256').update('x').digest('hex'),
      scenario.users.owner,
    ],
  );
  return { documentId, versionId };
}

test('active document and project legal holds fail closed inside document deletion admission', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const holdId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id,basis_note)
       VALUES ($1,$2,'document',$3,$4,'basis note secret')`,
      [scenario.orgId, holdId, documentId, scenario.users.owner],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query(`SELECT set_config('app.org_id',$1,false)`, [
        scenario.orgId,
      ]);
      await client.query(`SELECT set_config('app.user_id',$1,false)`, [
        scenario.users.owner,
      ]);
      await expect(
        client.query('SELECT ops.document_mark_deleted($1,$2,$3)', [
          scenario.orgId,
          scenario.users.owner,
          documentId,
        ]),
      ).rejects.toMatchObject({ code: 'LGLH1' });
    } finally {
      await client.end().catch(() => undefined);
    }
    expect(
      (
        await pools.migrator.query(
          'SELECT count(*)::int n FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2',
          [scenario.orgId, documentId],
        )
      ).rows[0]?.n,
    ).toBe(0);
    expect(
      (
        await pools.migrator.query(
          'SELECT count(*)::int n FROM app.document_deletion_work WHERE org_id=$1 AND document_id=$2',
          [scenario.orgId, documentId],
        )
      ).rows[0]?.n,
    ).toBe(0);
    await pools.migrator.query(
      'UPDATE app.legal_holds SET lifted_at=clock_timestamp(),lifted_by_user_id=$1 WHERE org_id=$2 AND id=$3',
      [scenario.users.owner, scenario.orgId, holdId],
    );
    await pools.migrator.query(
      `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES ($1,$2,'project',$3,$4)`,
      [scenario.orgId, randomUUID(), scenario.projectId, scenario.users.owner],
    );
    const client2 = await openBackendClient(services.appUrl);
    try {
      await client2.query(`SELECT set_config('app.org_id',$1,false)`, [
        scenario.orgId,
      ]);
      await client2.query(`SELECT set_config('app.user_id',$1,false)`, [
        scenario.users.owner,
      ]);
      await expect(
        client2.query('SELECT ops.document_mark_deleted($1,$2,$3)', [
          scenario.orgId,
          scenario.users.owner,
          documentId,
        ]),
      ).rejects.toMatchObject({ code: 'LGLH1' });
    } finally {
      await client2.end().catch(() => undefined);
    }
  } finally {
    await pools.close();
  }
});

test('unheld document deletion still writes a schemaVersion-1 ledger row with resource identity', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId, versionId } = await seedDocument(pools, scenario);
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query(`SELECT set_config('app.org_id',$1,false)`, [
        scenario.orgId,
      ]);
      await client.query(`SELECT set_config('app.user_id',$1,false)`, [
        scenario.users.owner,
      ]);
      const result = await client.query(
        'SELECT ops.document_mark_deleted($1,$2,$3) AS result',
        [scenario.orgId, scenario.users.owner, documentId],
      );
      expect(result.rows[0]?.result).toBe('deleted');
    } finally {
      await client.end().catch(() => undefined);
    }
    const row = await pools.migrator.query(
      'SELECT schema_version,resource_type,resource_id,document_id,document_version_ids FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2',
      [scenario.orgId, documentId],
    );
    expect(row.rows[0]).toMatchObject({
      schema_version: 1,
      resource_type: 'document',
      resource_id: documentId,
      document_id: documentId,
    });
    expect(JSON.stringify(row.rows[0]?.document_version_ids)).toContain(
      versionId,
    );
  } finally {
    await pools.close();
  }
});

test('legal-hold write functions enforce matter-owner/org-admin permission and override lifting', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const callAs = async (
      userId: string,
      sql: string,
      values: readonly unknown[],
    ) => {
      const client = await openBackendClient(services.appUrl);
      try {
        await client.query(`SELECT set_config('app.org_id',$1,false)`, [
          scenario.orgId,
        ]);
        await client.query(`SELECT set_config('app.user_id',$1,false)`, [
          userId,
        ]);
        return await client.query<{
          id?: string | null;
          action?: string | null;
        }>(sql, [...values]);
      } finally {
        await client.end().catch(() => undefined);
      }
    };
    const memberSet = await callAs(
      scenario.users.member,
      'SELECT ops.legal_hold_set($1,$2,$3,$4,$5) AS id',
      [
        scenario.orgId,
        scenario.users.member,
        'document',
        documentId,
        'member attempt',
      ],
    );
    expect(memberSet.rows[0]?.id).toBeNull();
    const ownerSet = await callAs(
      scenario.users.owner,
      'SELECT ops.legal_hold_set($1,$2,$3,$4,$5) AS id',
      [
        scenario.orgId,
        scenario.users.owner,
        'document',
        documentId,
        'court preservation request',
      ],
    );
    expect(ownerSet.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
    const holdId = ownerSet.rows[0]?.id as string;
    const memberLift = await callAs(
      scenario.users.member,
      'SELECT ops.legal_hold_lift($1,$2,$3) AS action',
      [scenario.orgId, scenario.users.member, holdId],
    );
    expect(memberLift.rows[0]?.action).toBeNull();
    const adminLift = await callAs(
      scenario.users.admin,
      'SELECT ops.legal_hold_lift($1,$2,$3) AS action',
      [scenario.orgId, scenario.users.admin, holdId],
    );
    expect(adminLift.rows[0]?.action).toBe('override');
    // A plain org member must not be able to bypass the definer through the RLS write path.
    await expect(
      callAs(
        scenario.users.member,
        `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES ($1,$2,'document',$3,$4)`,
        [scenario.orgId, randomUUID(), documentId, scenario.users.member],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  } finally {
    await pools.close();
  }
});

test('F18 legal-hold audit taxonomy is enforced in SQL without note text', async ({
  services,
}) => {
  const inspector = createAppendGrantInspector(services);
  try {
    const event = {
      version: 1,
      eventId: randomUUID(),
      type: 'legal_hold.set.v1',
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      orgId: randomUUID(),
      actorUserId: randomUUID(),
      metadata: {
        legalHoldId: randomUUID(),
        resourceType: 'document',
        resourceId: randomUUID(),
        action: 'set',
        basisNotePresent: true,
        basisNoteLength: 42,
      },
    };
    await inspector.authAppend(event);
    await expect(
      inspector.authAppend({
        ...event,
        eventId: randomUUID(),
        metadata: { ...event.metadata, basisNote: 'secret note text' },
      }),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      inspector.authAppend({
        ...event,
        eventId: randomUUID(),
        metadata: { ...event.metadata, noteLengthText: 'secret' },
      }),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await inspector.close();
  }
});

test('LifecycleDeletionService admits document deletion once under a duplicate idempotency key', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const service = new LifecycleDeletionService(database);
    const ctx = { orgId: scenario.orgId, userId: scenario.users.owner };
    const first = await service.deleteDocument(ctx, {
      documentId,
      basis: 'document_delete',
    });
    const second = await service.deleteDocument(ctx, {
      documentId,
      basis: 'document_delete',
    });
    expect(first.status).toBe('admitted');
    expect(second.status).toBe('duplicate');
    expect(second.workId).toBe(first.workId);
    const client = await openBackendClient(services.migratorUrl);
    try {
      const rows = await client.query(
        'SELECT count(*)::int AS count FROM ops.deletion_ledger WHERE resource_id=$1',
        [documentId],
      );
      const work = await client.query(
        'SELECT count(*)::int AS count, max(status::text) AS status FROM app.lifecycle_deletion_work WHERE resource_id=$1',
        [documentId],
      );
      expect(rows.rows[0]?.count).toBe(1);
      expect(work.rows[0]).toMatchObject({ count: 1, status: 'running' });
    } finally {
      await client.end().catch(() => undefined);
    }
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('LegalHoldService writes permission-scoped holds and note-safe audit events', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const service = new LegalHoldService(database);
    const ownerCtx = { orgId: scenario.orgId, userId: scenario.users.owner };
    const hold = await service.set(ownerCtx, {
      resourceType: 'document',
      resourceId: documentId,
      basisNote: 'confidential preservation note',
    });
    expect(hold.resourceId).toBe(documentId);
    await expect(
      service.set(
        { orgId: scenario.orgId, userId: scenario.users.member },
        { resourceType: 'document', resourceId: documentId },
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN' });
    const lifted = await service.lift(
      { orgId: scenario.orgId, userId: scenario.users.admin },
      hold.id,
    );
    expect(lifted.action).toBe('override');
    const audit = await pools.migrator.query(
      `SELECT type,metadata FROM ops.audit_events
       WHERE metadata->>'legalHoldId'=$1 ORDER BY occurred_at`,
      [hold.id],
    );
    expect(audit.rows.map((row) => row.type)).toEqual([
      'legal_hold.set.v1',
      'legal_hold.override_lifted.v1',
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain(
      'confidential preservation note',
    );
    expect(audit.rows[0]?.metadata).toMatchObject({
      basisNotePresent: true,
      basisNoteLength: 30,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('a concurrently committed legal hold wins over document deletion admission', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const holder = await openBackendClient(services.appUrl);
    const deleter = await openBackendClient(services.appUrl);
    try {
      await holder.query('BEGIN');
      await holder.query(
        'SELECT set_config($1,$2,true),set_config($3,$4,true)',
        ['app.org_id', scenario.orgId, 'app.user_id', scenario.users.owner],
      );
      const hold = await holder.query<{ id: string }>(
        'SELECT ops.legal_hold_set($1,$2,$3,$4,$5) AS id',
        [scenario.orgId, scenario.users.owner, 'document', documentId, 'race'],
      );
      expect(hold.rows[0]?.id).toMatch(/^[0-9a-f-]{36}$/);
      await deleter.query('BEGIN');
      await deleter.query(
        'SELECT set_config($1,$2,true),set_config($3,$4,true)',
        ['app.org_id', scenario.orgId, 'app.user_id', scenario.users.owner],
      );
      const deletion = deleter.query(
        'SELECT ops.document_mark_deleted($1,$2,$3)',
        [scenario.orgId, scenario.users.owner, documentId],
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      await holder.query('COMMIT');
      await expect(deletion).rejects.toMatchObject({ code: 'LGLH1' });
      await deleter.query('ROLLBACK').catch(() => undefined);
      const survivors = await pools.migrator.query(
        `SELECT
           (SELECT count(*)::int FROM ops.deletion_ledger WHERE resource_id=$1) AS ledger_count,
           (SELECT count(*)::int FROM app.document_deletion_work WHERE document_id=$1) AS work_count,
           (SELECT deleted_at IS NOT NULL FROM app.documents WHERE id=$1) AS deleted`,
        [documentId],
      );
      expect(survivors.rows[0]).toMatchObject({
        ledger_count: 0,
        work_count: 0,
        deleted: false,
      });
    } finally {
      await holder.end().catch(() => undefined);
      await deleter.end().catch(() => undefined);
    }
  } finally {
    await pools.close();
  }
});

test('active legal holds list is owner/admin visible and member forbidden', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    const service = new LegalHoldService(database);
    const created = await service.set(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      {
        resourceType: 'document',
        resourceId: documentId,
        basisNote: 'visible in product',
      },
    );
    const listed = await service.list({
      orgId: scenario.orgId,
      userId: scenario.users.admin,
      role: 'admin',
    });
    expect(listed.items).toEqual([
      expect.objectContaining({
        id: created.id,
        resourceType: 'document',
        resourceId: documentId,
        basisNote: 'visible in product',
      }),
    ]);
    await expect(
      service.list({
        orgId: scenario.orgId,
        userId: scenario.users.member,
        role: 'member',
      }),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN', status: 403 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('manual bulk document deletion refuses held items without deleting them', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const { documentId } = await seedDocument(pools, scenario);
    await pools.migrator.query(
      `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES ($1,$2,'document',$3,$4)`,
      [scenario.orgId, randomUUID(), documentId, scenario.users.owner],
    );
    const service = new FolderDeleteService(database);
    const result = await service.deleteDocuments(
      { orgId: scenario.orgId, userId: scenario.users.owner, role: 'owner' },
      { kind: 'project', projectId: scenario.projectId },
      [documentId],
    );
    expect(result).toEqual({
      succeeded: [],
      refused: [{ id: documentId, reason: 'legal_hold' }],
    });
    const state = await pools.migrator.query<{
      deleted: boolean;
      work: number;
      ledger: number;
    }>(
      `SELECT
        (SELECT deleted_at IS NOT NULL FROM app.documents WHERE org_id=$1 AND id=$2) AS deleted,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE org_id=$1 AND resource_id=$2) AS work,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$1 AND resource_id=$2) AS ledger`,
      [scenario.orgId, documentId],
    );
    expect(state.rows[0]).toEqual({ deleted: false, work: 0, ledger: 0 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('resource-scoped legal holds list allows the owning matter owner and refuses other members', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const editorProjectId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Editor matter','F6-002','litigation')`,
      [editorProjectId, scenario.orgId, scenario.users.editor],
    );
    const { documentId } = await seedDocument(pools, {
      ...scenario,
      projectId: editorProjectId,
    });
    const service = new LegalHoldService(database);
    const created = await service.set(
      { orgId: scenario.orgId, userId: scenario.users.editor },
      { resourceType: 'document', resourceId: documentId },
    );
    const scoped = service;
    const listed = await scoped.list(
      {
        orgId: scenario.orgId,
        userId: scenario.users.editor,
        role: 'member',
      },
      { resourceType: 'document', resourceId: documentId },
    );
    expect(listed.items).toEqual([
      expect.objectContaining({ id: created.id, resourceId: documentId }),
    ]);
    await expect(
      scoped.list(
        {
          orgId: scenario.orgId,
          userId: scenario.users.member,
          role: 'member',
        },
        { resourceType: 'document', resourceId: documentId },
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN', status: 403 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('project-scoped legal holds list returns project and document holds to the matter owner', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const editorProjectId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name,matter_number,practice_area)
       VALUES ($1,$2,$3,'Editor matter','F6-003','litigation')`,
      [editorProjectId, scenario.orgId, scenario.users.editor],
    );
    const { documentId } = await seedDocument(pools, {
      ...scenario,
      projectId: editorProjectId,
    });
    const service = new LegalHoldService(database);
    const projectHold = await service.set(
      { orgId: scenario.orgId, userId: scenario.users.editor },
      { resourceType: 'project', resourceId: editorProjectId },
    );
    const documentHold = await service.set(
      { orgId: scenario.orgId, userId: scenario.users.editor },
      { resourceType: 'document', resourceId: documentId },
    );
    const scoped = service;
    const listed = await scoped.list(
      {
        orgId: scenario.orgId,
        userId: scenario.users.editor,
        role: 'member',
      },
      { projectId: editorProjectId },
    );
    expect(listed.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: projectHold.id,
          resourceType: 'project',
          resourceId: editorProjectId,
        }),
        expect.objectContaining({
          id: documentHold.id,
          resourceType: 'document',
          resourceId: documentId,
        }),
      ]),
    );
    expect(listed.items).toHaveLength(2);
    await expect(
      scoped.list(
        {
          orgId: scenario.orgId,
          userId: scenario.users.member,
          role: 'member',
        },
        { projectId: editorProjectId },
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN', status: 403 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
