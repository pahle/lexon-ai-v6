import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/index.js';

test('organization deletion requires owner, exact typed name, and explicit irreversible confirmation', async ({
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
    const service = new OrganizationDeletionService(database, keys);
    const org = await pools.migrator.query<{ name: string }>(
      'SELECT name FROM auth.organization WHERE id=$1',
      [scenario.orgId],
    );
    const owner = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner' as const,
    };
    await expect(
      service.request(owner, {
        organizationName: 'wrong name',
        confirmIrreversible: true,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      service.request(owner, {
        organizationName: org.rows[0]!.name,
        confirmIrreversible: false,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      service.request(
        { ...owner, userId: scenario.users.member, role: 'member' },
        {
          organizationName: org.rows[0]!.name,
          confirmIrreversible: true,
        },
      ),
    ).rejects.toMatchObject({ code: 'ORG_FORBIDDEN' });
    const requested = await service.request(owner, {
      organizationName: org.rows[0]!.name,
      confirmIrreversible: true,
    });
    expect(requested.status).toBe('queued');
    await expect(service.status(owner)).resolves.toEqual({
      job: expect.objectContaining({ id: requested.id, status: 'queued' }),
    });
    const rows = await pools.migrator.query(
      'SELECT id,org_id,requested_by_user_id,status FROM app.organization_deletion_jobs',
    );
    expect(rows.rows).toEqual([
      {
        id: requested.id,
        org_id: scenario.orgId,
        requested_by_user_id: scenario.users.owner,
        status: 'queued',
      },
    ]);
    expect(randomUUID()).toMatch(/^[0-9a-f-]{36}$/);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
