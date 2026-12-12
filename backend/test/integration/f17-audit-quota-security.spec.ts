import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';
import {
  requireSession,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';
import {
  assertRunAdmission,
  OrgQuotaExceededError,
} from '../../src/modules/usage/index.js';
import { AuditExportService } from '../../src/modules/audit/audit-export.service.js';
import { createAppendGrantInspector } from '../../src/infrastructure/db/testing/audit-fixture.js';

function signInEvent(actorUserId: string, orgId?: string) {
  return {
    eventId: randomUUID(),
    version: 1,
    type: 'identity.sign_in_failed.v1',
    occurredAt: new Date().toISOString(),
    outcome: 'failure',
    actorUserId,
    ...(orgId ? { orgId } : {}),
    metadata: {
      subjectHmac: 'a'.repeat(64),
      keyId: 'test-v1',
      reason: 'invalid_credentials',
    },
  };
}
type BackendClient = Awaited<ReturnType<typeof openBackendClient>>;
async function setTenant(client: BackendClient, orgId: string, userId: string) {
  await client.query('SELECT set_config($1,$2,false),set_config($3,$4,false)', [
    'app.org_id',
    orgId,
    'app.user_id',
    userId,
  ]);
}
async function orgRoleSeed(
  migrator: BackendClient,
  orgId: string,
  userId: string,
  role: string,
) {
  await migrator.query('BEGIN');
  try {
    await migrator.query(
      `INSERT INTO auth.organization(id,name,slug,created_at) VALUES($1,$2,$3,now())
       ON CONFLICT (id) DO NOTHING`,
      [orgId, `Org ${orgId.slice(0, 8)}`, `org-${orgId.slice(0, 8)}`],
    );
    await migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at)
       VALUES($1,$2,$3,true,now(),now()) ON CONFLICT (id) DO NOTHING`,
      [userId, `User ${userId.slice(0, 8)}`, `user-${userId}@example.test`],
    );
    await migrator.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES($1,$2,$3,now()) ON CONFLICT DO NOTHING`,
      [orgId, userId, role],
    );
    await migrator.query('COMMIT');
  } catch (error) {
    await migrator.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

test('F17 audit RLS gives actor/subject cross-org personal visibility only', async ({
  services,
}) => {
  const inspector = createAppendGrantInspector(services);
  const app = await openBackendClient(services.appUrl);
  try {
    const actor = randomUUID();
    const other = randomUUID();
    const orgA = randomUUID();
    const orgB = randomUUID();
    const first = signInEvent(actor, orgA);
    const second = signInEvent(actor, orgB);
    await inspector.authAppend(first);
    await inspector.authAppend(second);
    await setTenant(app, orgA, actor);
    const visible = await app.query<{ event_id: string }>(
      'SELECT event_id FROM ops.audit_events ORDER BY event_id',
    );
    expect(visible.rows.map((row) => row.event_id).sort()).toEqual(
      [first.eventId, second.eventId].sort(),
    );
    await setTenant(app, orgA, other);
    const denied = await app.query('SELECT event_id FROM ops.audit_events');
    expect(denied.rows).toEqual([]);
  } finally {
    await app.end().catch(() => undefined);
    await inspector.close();
  }
});

test('F17 audit RLS limits organization visibility to owner/admin in the active org', async ({
  services,
}) => {
  const inspector = createAppendGrantInspector(services);
  const app = await openBackendClient(services.appUrl);
  const migrator = await openBackendClient(services.migratorUrl);
  try {
    const org = randomUUID();
    const owner = randomUUID();
    const admin = randomUUID();
    const member = randomUUID();
    const author = randomUUID();
    await orgRoleSeed(migrator, org, owner, 'owner');
    await orgRoleSeed(migrator, org, admin, 'admin');
    await orgRoleSeed(migrator, org, member, 'member');
    const event = signInEvent(author, org);
    await inspector.authAppend(event);
    await setTenant(app, org, admin);
    expect(
      (
        await app.query(
          'SELECT event_id FROM ops.audit_events WHERE event_id=$1',
          [event.eventId],
        )
      ).rows.map((row) => row.event_id),
    ).toEqual([event.eventId]);
    await setTenant(app, org, member);
    expect(
      (
        await app.query(
          'SELECT event_id FROM ops.audit_events WHERE event_id=$1',
          [event.eventId],
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await app.end().catch(() => undefined);
    await migrator.end().catch(() => undefined);
    await inspector.close();
  }
});

test('F17 audit events remain immutable to the application role', async ({
  services,
}) => {
  const app = await openBackendClient(services.appUrl);
  try {
    await expect(
      app.query("UPDATE ops.audit_events SET outcome='failure'"),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      app.query('DELETE FROM ops.audit_events'),
    ).rejects.toMatchObject({ code: '42501' });
  } finally {
    await app.end().catch(() => undefined);
  }
});

test('F17 organization quotas are tenant-bound and immutable to delete', async ({
  services,
}) => {
  const app = await openBackendClient(services.appUrl);
  try {
    const org = randomUUID();
    const user = randomUUID();
    await setTenant(app, org, user);
    await app.query(
      `INSERT INTO app.organization_usage_quotas(org_id,monthly_credit_limit,updated_by_user_id)
       VALUES($1,$2,$3)`,
      [org, '10.00', user],
    );
    expect(
      (
        await app.query<{ monthly_credit_limit: string }>(
          'SELECT monthly_credit_limit::text FROM app.organization_usage_quotas',
        )
      ).rows[0]?.monthly_credit_limit,
    ).toBe('10.00');
    await setTenant(app, randomUUID(), user);
    expect(
      (await app.query('SELECT * FROM app.organization_usage_quotas')).rows,
    ).toEqual([]);
    await expect(
      app.query('DELETE FROM app.organization_usage_quotas'),
    ).rejects.toMatchObject({ code: '42501' });
  } finally {
    await app.end().catch(() => undefined);
  }
});

test('F17 audit taxonomy accepts exact metadata-only event shapes and rejects content keys', async ({
  services,
}) => {
  const inspector = createAppendGrantInspector(services);
  try {
    const org = randomUUID();
    const actor = randomUUID();
    const exportId = randomUUID();
    const base = {
      version: 1,
      occurredAt: new Date().toISOString(),
      orgId: org,
      actorUserId: actor,
    };
    const events = [
      {
        ...base,
        eventId: randomUUID(),
        type: 'organization.quota_changed.v1',
        outcome: 'success',
        metadata: {
          action: 'set',
          previousMonthlyCreditLimit: null,
          monthlyCreditLimit: '10.00',
        },
      },
      {
        ...base,
        eventId: randomUUID(),
        type: 'organization.quota_admission.v1',
        outcome: 'success',
        metadata: {
          outcome: 'warning',
          usageCredits: '8.00',
          monthlyCreditLimit: '10.00',
          ratioBasisPoints: 8000,
          thresholdBasisPoints: 8000,
        },
      },
      {
        ...base,
        eventId: randomUUID(),
        type: 'usage.reconciliation_completed.v1',
        outcome: 'success',
        metadata: {
          sweepId: randomUUID(),
          scanned: 1,
          backfilled: 1,
          failed: 0,
          skipped: 0,
        },
      },
      {
        ...base,
        eventId: randomUUID(),
        type: 'audit.export_requested.v1',
        outcome: 'success',
        metadata: {
          exportId,
          scope: 'organization',
          filterKinds: ['type', 'actor'],
          actorFilter: true,
          rowLimitVersion: 1,
        },
      },
      {
        ...base,
        eventId: randomUUID(),
        type: 'audit.export_finished.v1',
        outcome: 'success',
        metadata: {
          exportId,
          scope: 'organization',
          status: 'completed',
          rowCount: 1,
          byteCount: 100,
        },
      },
    ];
    for (const event of events) await inspector.authAppend(event);
    await expect(
      inspector.authAppend({
        ...base,
        eventId: randomUUID(),
        type: 'audit.export_requested.v1',
        outcome: 'success',
        metadata: {
          exportId,
          scope: 'organization',
          filterKinds: [],
          actorFilter: false,
          rowLimitVersion: 1,
          prompt: 'forbidden content',
        },
      }),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await inspector.close();
  }
});

async function seedUsageCost(
  database: TenantDatabase,
  orgId: string,
  userId: string,
  cost: string,
) {
  await database.withTenant({ orgId, userId }, async (tx) => {
    const { client } = requireSession(tx);
    await client.query(
      `INSERT INTO app.usage_events(
        attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
        profile_id,estimated_input_tokens,reserved_input_tokens,reserved_output_tokens,
        estimator_version,cost_usd,outcome,settled_at)
       VALUES($1,$2,$3,$4,$5,'openai/test','openai','chat',1,1,1,'test-v1',$6::numeric,'succeeded',now())`,
      [randomUUID(), orgId, userId, randomUUID(), randomUUID(), cost],
    );
  });
}

test('F17 quota admission boundary matrix 79/80/100/101 is exact on the real database', async ({
  services,
}) => {
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 4,
    statementTimeoutMs: 5000,
  });
  try {
    for (const [percent, expected] of [
      [79, 'normal'],
      [80, 'warning'],
      [100, 'blocked'],
      [101, 'blocked'],
    ] as const) {
      const orgId = randomUUID();
      const userId = randomUUID();
      await database.withTenant({ orgId, userId }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query(
          `INSERT INTO app.organization_usage_quotas(org_id,monthly_credit_limit,updated_by_user_id)
           VALUES($1,'1.00',$2)`,
          [orgId, userId],
        );
      });
      await seedUsageCost(database, orgId, userId, (percent / 100).toFixed(2));
      const admission = database.withTenant({ orgId, userId }, async (tx) =>
        assertRunAdmission(tx, database, { orgId, userId }),
      );
      if (expected === 'blocked') {
        await expect(admission).rejects.toBeInstanceOf(OrgQuotaExceededError);
      } else {
        await expect(admission).resolves.toMatchObject({
          state: expected,
          ratioBasisPoints: percent * 100,
        });
      }
    }
  } finally {
    await database.close();
  }
});

test('F17 unlimited quota admits and an immediate raise changes the next admission', async ({
  services,
}) => {
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 4,
    statementTimeoutMs: 5000,
  });
  try {
    const orgId = randomUUID();
    const userId = randomUUID();
    await expect(
      database.withTenant({ orgId, userId }, async (tx) =>
        assertRunAdmission(tx, database, { orgId, userId }),
      ),
    ).resolves.toBeNull();
    await database.withTenant({ orgId, userId }, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.organization_usage_quotas(org_id,monthly_credit_limit,updated_by_user_id)
         VALUES($1,'1.00',$2)`,
        [orgId, userId],
      );
    });
    await seedUsageCost(database, orgId, userId, '1.01');
    await expect(
      database.withTenant({ orgId, userId }, async (tx) =>
        assertRunAdmission(tx, database, { orgId, userId }),
      ),
    ).rejects.toBeInstanceOf(OrgQuotaExceededError);
    await database.withTenant({ orgId, userId }, async (tx) => {
      const { client } = requireSession(tx);
      await client.query(
        `UPDATE app.organization_usage_quotas SET monthly_credit_limit='2.00' WHERE org_id=$1`,
        [orgId],
      );
    });
    await expect(
      database.withTenant({ orgId, userId }, async (tx) =>
        assertRunAdmission(tx, database, { orgId, userId }),
      ),
    ).resolves.toMatchObject({ state: 'normal', ratioBasisPoints: 5050 });
  } finally {
    await database.close();
  }
});

test('F17 reconciliation and export service lanes execute through trusted definers', async ({
  services,
}) => {
  const app = await openBackendClient(services.appUrl);
  const migrator = await openBackendClient(services.migratorUrl);
  try {
    const org = randomUUID();
    const actor = randomUUID();
    const attemptId = randomUUID();
    await migrator.query(
      `INSERT INTO app.usage_events(
        attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
        profile_id,estimated_input_tokens,reserved_input_tokens,reserved_output_tokens,
        estimator_version,generation_id,outcome,settled_at)
       VALUES($1,$2,$3,$4,$5,'openai/test','openai','chat',1,1,1,'test-v1','gen-test','unknown',now())`,
      [attemptId, org, actor, randomUUID(), randomUUID()],
    );
    const candidates = await app.query(
      `SELECT * FROM ops.usage_reconciliation_candidates(now() + interval '1 minute', 10)`,
    );
    expect(candidates.rows.map((row) => row.attempt_id)).toContain(attemptId);
    const exportId = randomUUID();
    await migrator.query(
      `INSERT INTO app.audit_export_jobs(
        export_id,scope,org_id,requester_user_id,requester_org_id,status,filter_snapshot)
       VALUES($1,'organization',$2,$3,$2,'queued','{}'::jsonb)`,
      [exportId, org, actor],
    );
    const claimed = await app.query(
      'SELECT export_id FROM ops.audit_export_claim_next(now())',
    );
    expect(claimed.rows.map((row) => row.export_id)).toContain(exportId);
  } finally {
    await app.end().catch(() => undefined);
    await migrator.end().catch(() => undefined);
  }
});

test('F17 completed audit exports expire ciphertext and job access after fifteen minutes', async ({
  services,
}) => {
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  const migrator = await openBackendClient(services.migratorUrl);
  const deleted: string[] = [];
  try {
    const orgId = randomUUID();
    const userId = randomUUID();
    const exportId = randomUUID();
    const objectKey = `audit-exports/${orgId}/${exportId}.csv`;
    await migrator.query(
      `INSERT INTO app.audit_export_jobs(
        export_id,scope,org_id,requester_user_id,requester_org_id,status,filter_snapshot,
        object_key,row_count,byte_count,completed_at,expires_at)
       VALUES($1,'personal',NULL,$2,$3,'completed','{}'::jsonb,$4,1,10,now() - interval '20 minutes',now() - interval '5 minutes')`,
      [exportId, userId, orgId, objectKey],
    );
    const service = new AuditExportService(
      database,
      {} as never,
      {} as never,
      {
        delete: async (key: string) => {
          deleted.push(key);
        },
      } as never,
    );
    await expect(service.expireDue()).resolves.toBe(1);
    expect(deleted).toEqual([objectKey]);
    const row = await migrator.query<{
      status: string;
      object_key: string | null;
    }>(
      'SELECT status,object_key FROM app.audit_export_jobs WHERE export_id=$1',
      [exportId],
    );
    expect(row.rows[0]).toEqual({ status: 'expired', object_key: null });
  } finally {
    await database.close();
    await migrator.end().catch(() => undefined);
  }
});
