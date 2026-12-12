import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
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
function chatEvent(actorUserId: string, orgId: string) {
  return {
    eventId: randomUUID(),
    version: 1,
    type: 'chat.created.v1',
    occurredAt: new Date().toISOString(),
    outcome: 'success',
    actorUserId,
    orgId,
    metadata: { chatId: randomUUID() },
  };
}
async function setTenant(client: Client, orgId: string, userId: string) {
  await client.query('SELECT set_config($1,$2,false),set_config($3,$4,false)', [
    'app.org_id',
    orgId,
    'app.user_id',
    userId,
  ]);
}
async function orgRoleSeed(
  migrator: Client,
  orgId: string,
  userId: string,
  role: string,
) {
  await migrator.query(
    `INSERT INTO auth.organization(id,name,slug,created_at) VALUES($1,$2,$3,now())
     ON CONFLICT (id) DO NOTHING`,
    [orgId, `Org ${orgId.slice(0, 8)}`, `org-${orgId.slice(0, 8)}`],
  );
  await migrator.query(
    `INSERT INTO auth.member(organization_id,user_id,role,created_at)
     VALUES($1,$2,$3,now()) ON CONFLICT DO NOTHING`,
    [orgId, userId, role],
  );
}

test('F17 audit RLS gives actor/subject cross-org personal visibility only', async ({
  services,
}) => {
  const inspector = createAppendGrantInspector(services);
  const app = new Client({ connectionString: services.appUrl });
  try {
    await app.connect();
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
  const app = new Client({ connectionString: services.appUrl });
  const migrator = new Client({ connectionString: services.migratorUrl });
  try {
    await Promise.all([app.connect(), migrator.connect()]);
    const org = randomUUID();
    const admin = randomUUID();
    const member = randomUUID();
    const author = randomUUID();
    await orgRoleSeed(migrator, org, admin, 'admin');
    await orgRoleSeed(migrator, org, member, 'member');
    const event = chatEvent(author, org);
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
  const app = new Client({ connectionString: services.appUrl });
  try {
    await app.connect();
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
  const app = new Client({ connectionString: services.appUrl });
  try {
    await app.connect();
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

test('F17 reconciliation and export service lanes execute through trusted definers', async ({
  services,
}) => {
  const app = new Client({ connectionString: services.appUrl });
  const migrator = new Client({ connectionString: services.migratorUrl });
  try {
    await Promise.all([app.connect(), migrator.connect()]);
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
      `SELECT * FROM ops.usage_reconciliation_candidates(now() - interval '1 minute', now() + interval '1 minute', 10)`,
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
