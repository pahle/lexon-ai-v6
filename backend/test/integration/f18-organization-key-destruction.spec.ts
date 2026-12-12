import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';

test('organization DEK destruction is ops-only, readback-verified, and fails closed', async ({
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
    await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        await keys.getOrCreateDek(tx, scenario.orgId);
      },
    );
    const deletion = new OrganizationDeletionService(database, keys, {
      query: (text, values) => pools.migrator.query(text, values),
    });
    await expect(deletion.destroyAndVerifyDek(scenario.orgId)).resolves.toBe(
      true,
    );
    await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        await expect(keys.getOrCreateDek(tx, scenario.orgId)).rejects.toThrow(
          'Organization key material unavailable',
        );
      },
    );
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
