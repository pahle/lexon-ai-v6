import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { RetentionPolicyService } from '../../src/modules/lifecycle/retention-policy.service.js';

test('owner can set and clear independent retention policies; member cannot; defaults unlimited and audited', async ({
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
    const service = new RetentionPolicyService(database);
    const ownerCtx = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner' as const,
    };
    expect(await service.read(ownerCtx)).toEqual({
      conversationsRetentionDays: null,
      documentsRetentionDays: null,
      aiResultsRetentionDays: null,
    });
    await service.update(ownerCtx, {
      conversationsRetentionDays: 365,
      documentsRetentionDays: null,
      aiResultsRetentionDays: 30,
    });
    expect((await service.read(ownerCtx)).conversationsRetentionDays).toBe(365);
    await expect(
      service.update(
        {
          orgId: scenario.orgId,
          userId: scenario.users.member,
          role: 'member',
        },
        {
          conversationsRetentionDays: 30,
          documentsRetentionDays: null,
          aiResultsRetentionDays: null,
        },
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN' });
    await service.update(ownerCtx, {
      conversationsRetentionDays: null,
      documentsRetentionDays: null,
      aiResultsRetentionDays: 30,
    });
    const audit = await pools.migrator.query(
      `SELECT metadata FROM ops.audit_events WHERE type='retention.policy_changed.v1' ORDER BY occurred_at`,
    );
    expect(audit.rows.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(audit.rows)).not.toContain('held.pdf');
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
