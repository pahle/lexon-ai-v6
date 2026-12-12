import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AccountDeletionService } from '../../src/modules/lifecycle/account-deletion.service.js';

test('account deletion revokes sessions, removes personal organization, and completes audited', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const userId = randomUUID();
    const email = `account-delete-${userId}@example.test`;
    await pools.migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES($1,'Delete Me',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
      [userId, email],
    );
    await pools.migrator.query(
      `INSERT INTO auth.session(id,token,expires_at,created_at,updated_at,user_id)
       VALUES($1,$2,clock_timestamp()+interval '1 hour',clock_timestamp(),clock_timestamp(),$3)`,
      [randomUUID(), randomUUID(), userId],
    );
    const service = new AccountDeletionService(database, services.queuePrefix);
    await expect(
      service.delete(
        { orgId: randomUUID(), userId, role: 'member' },
        { confirmIrreversible: true },
      ),
    ).resolves.toEqual({ status: 'completed' });
    const state = await pools.migrator.query<{
      users: number;
      sessions: number;
      personal_orgs: number;
      memberships: number;
      audit_rows: number;
      ledger_rows: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM auth.session WHERE user_id=$1) AS sessions,
        (SELECT count(*)::int FROM auth.organization WHERE personal_owner_id=$1) AS personal_orgs,
        (SELECT count(*)::int FROM auth.member WHERE user_id=$1) AS memberships,
        (SELECT count(*)::int FROM ops.audit_events WHERE type='account.deletion_completed.v1') AS audit_rows,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE resource_type='account' AND resource_id=$1) AS ledger_rows`,
      [userId],
    );
    expect(state.rows[0]).toEqual({
      users: 0,
      sessions: 0,
      personal_orgs: 0,
      memberships: 0,
      audit_rows: 1,
      ledger_rows: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
