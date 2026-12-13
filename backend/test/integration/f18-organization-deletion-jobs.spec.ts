import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';

test('organization deletion jobs allow one active job per organization', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const first = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.organization_deletion_jobs(id,org_id,requested_by_user_id)
       VALUES($1,$2,$3)`,
      [first, scenario.orgId, scenario.users.owner],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.organization_deletion_jobs(id,org_id,requested_by_user_id)
         VALUES($1,$2,$3)`,
        [randomUUID(), scenario.orgId, scenario.users.owner],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await pools.migrator.query(
      `UPDATE app.organization_deletion_jobs SET status='completed',completed_at=clock_timestamp() WHERE id=$1`,
      [first],
    );
    await pools.migrator.query(
      `INSERT INTO app.organization_deletion_jobs(id,org_id,requested_by_user_id)
       VALUES($1,$2,$3)`,
      [randomUUID(), scenario.orgId, scenario.users.owner],
    );
  } finally {
    await pools.close();
  }
});
