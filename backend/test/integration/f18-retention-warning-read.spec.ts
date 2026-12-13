import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import { RetentionPolicyService } from '../../src/modules/lifecycle/retention-policy.service.js';

test('owners and admins read itemized warnings with entitled titles; members cannot', async ({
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
    const documentId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents (org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,'retention-warning.pdf',1)`,
      [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES ($1,$2,$3,1,'retention-warning.pdf','application/pdf',1,decode($4,'hex'),'org/warn.pdf','ready',$5)`,
      [
        scenario.orgId,
        randomUUID(),
        documentId,
        createHash('sha256').update('x').digest('hex'),
        scenario.users.owner,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,documents_retention_days) VALUES($1,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.documents SET created_at=$3 WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, documentId, new Date('2026-11-01T00:00:00Z')],
    );
    const client = await openBackendClient(services.appUrl);
    try {
      await client.query('SELECT set_config($1,$2,false)', [
        'app.org_id',
        scenario.orgId,
      ]);
      await client.query('SELECT ops.retention_sweep_org($1,$2,$3,$4)', [
        scenario.orgId,
        new Date('2026-12-19T12:00:00.000Z'),
        'test-prefix',
        100,
      ]);
    } finally {
      await client.end().catch(() => undefined);
    }
    const service = new RetentionPolicyService(database);
    const ownerCtx = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner' as const,
    };
    const warnings = await service.warnings(ownerCtx);
    expect(warnings.batches).toHaveLength(1);
    expect(warnings.batches[0]?.items).toHaveLength(1);
    expect(warnings.batches[0]?.items[0]).toMatchObject({
      resourceType: 'document',
      resourceId: documentId,
      status: 'pending',
      title: 'retention-warning.pdf',
      documentProjectId: scenario.projectId,
      documentVersionCount: 1,
    });
    await expect(
      service.warnings({
        orgId: scenario.orgId,
        userId: scenario.users.member,
        role: 'member',
      }),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN' });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
