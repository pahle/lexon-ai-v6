import { randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';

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
