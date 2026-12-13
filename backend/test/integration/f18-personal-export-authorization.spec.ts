import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { PersonalExportService } from '../../src/modules/lifecycle/personal-export.service.js';

function service(database: TenantDatabase, writes: Uint8Array[]) {
  return new PersonalExportService(
    database,
    {
      writeActive: async (input: { plaintext: Uint8Array }) => {
        if (input.plaintext instanceof Uint8Array) writes.push(input.plaintext);
      },
      readActive: async () => new Uint8Array([1, 2, 3]),
    } as never,
    {
      getOrCreateDek: async () => ({
        dekId: randomUUID(),
        dek: new Uint8Array(32),
      }),
    } as never,
    { delete: async () => undefined } as never,
  );
}

test('membership revocation before processing blocks export generation and before download blocks delivery', async ({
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
    const writes: Uint8Array[] = [];
    const exports = service(database, writes);
    const memberCtx = {
      orgId: scenario.orgId,
      userId: scenario.users.member,
      role: 'member' as const,
    };
    const revokedBeforeRun = await exports.request(memberCtx);
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [scenario.orgId, scenario.users.member],
    );
    await expect(
      exports.processNext(new Date('2026-12-19T12:00:00.000Z')),
    ).resolves.toBe(true);
    expect(writes).toHaveLength(0);
    const failed = await pools.migrator.query(
      'SELECT status,error_code FROM app.personal_export_jobs WHERE id=$1',
      [revokedBeforeRun.id],
    );
    expect(failed.rows[0]).toEqual({
      status: 'failed',
      error_code: 'authorization_revoked',
    });

    await pools.migrator.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES($1,$2,'member',clock_timestamp())`,
      [scenario.orgId, scenario.users.member],
    );
    const completed = await exports.request(memberCtx);
    await expect(
      exports.processNext(new Date('2026-12-19T13:00:00.000Z')),
    ).resolves.toBe(true);
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [scenario.orgId, scenario.users.member],
    );
    await expect(
      exports.download(memberCtx, completed.id),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
