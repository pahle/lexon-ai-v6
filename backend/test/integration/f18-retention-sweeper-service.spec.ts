import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { RetentionSweepService } from '../../src/modules/lifecycle/retention-sweep.service.js';

test('service-lane retention sweep discovers policy organizations and is bounded/idempotent', async ({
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
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies(org_id,conversations_retention_days) VALUES($1,30)`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chats SET last_activity_at=$3 WHERE org_id=$1 AND id=$2`,
      [
        scenario.orgId,
        scenario.projectChatId,
        new Date('2026-11-01T00:00:00Z'),
      ],
    );
    const service = new RetentionSweepService(database, 'test-prefix');
    const at = new Date('2026-12-19T12:00:00.000Z');
    const first = await service.sweep(at, 100);
    const second = await service.sweep(at, 100);
    expect(first).toMatchObject({ organizations: 1, warningItemsCreated: 1 });
    expect(second).toMatchObject({ organizations: 1, warningItemsCreated: 0 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
