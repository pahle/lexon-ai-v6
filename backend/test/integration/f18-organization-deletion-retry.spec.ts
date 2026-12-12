import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';

test('legal hold blocks organization deletion fail-closed with retryable operator state', async ({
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
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test',
      resolveKek: () => new Uint8Array(32).fill(7),
    });
    const service = new OrganizationDeletionService(
      database,
      keys,
      services.queuePrefix,
    );
    const requested = await service.request(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      { organizationName: 'F6 access team', confirmIrreversible: true },
    );
    const holdId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.legal_holds(org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES($1,$2,'project',$3,$4)`,
      [scenario.orgId, holdId, scenario.projectId, scenario.users.owner],
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:00:00.000Z')),
    ).resolves.toBe(true);
    const blocked = await pools.migrator.query<{
      status: string;
      error_code: string | null;
      chats_deleted: number;
    }>(
      `SELECT j.status,j.error_code,
        (SELECT count(*)::int FROM app.chats WHERE org_id=j.org_id AND deleted_at IS NOT NULL) AS chats_deleted
       FROM app.organization_deletion_jobs j WHERE id=$1`,
      [requested.id],
    );
    expect(blocked.rows[0]).toEqual({
      status: 'running',
      error_code: 'legal_hold_active',
      chats_deleted: 0,
    });
    await pools.migrator.query(
      `UPDATE app.legal_holds SET lifted_at=clock_timestamp(),lifted_by_user_id=$3
       WHERE org_id=$1 AND id=$2`,
      [scenario.orgId, holdId, scenario.users.owner],
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:01:00.000Z')),
    ).resolves.toBe(true);
    const retried = await pools.migrator.query<{
      chats_deleted: number;
    }>(
      `SELECT count(*)::int AS chats_deleted FROM app.chats
       WHERE org_id=$1 AND deleted_at IS NOT NULL`,
      [scenario.orgId],
    );
    expect(retried.rows[0]!.chats_deleted).toBeGreaterThan(0);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
