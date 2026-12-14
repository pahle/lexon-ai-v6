import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AccountDeletionService } from '../../src/modules/lifecycle/account-deletion.service.js';
import { openBackendClient } from '../../src/infrastructure/db/testing/provision.js';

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
    const requested = await service.delete(
      { orgId: randomUUID(), userId, role: 'member' },
      { confirmIrreversible: true },
    );
    expect(requested.status).toBe('queued');
    const immediate = await pools.migrator.query<{
      users: number;
      sessions: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM auth.session WHERE user_id=$1) AS sessions`,
      [userId],
    );
    expect(immediate.rows[0]).toEqual({ users: 1, sessions: 0 });
    await expect(
      service.status({ orgId: randomUUID(), userId, role: 'member' }),
    ).resolves.toEqual({
      job: expect.objectContaining({ id: requested.id, status: 'queued' }),
    });
    await expect(
      service.processNext(new Date('2026-12-20T12:00:00.000Z')),
    ).resolves.toBe(true);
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

test('sole team owner account deletion refuses before touching identity or organization work', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const { createProjectScenario } =
      await import('../../src/infrastructure/db/testing/project-fixture.js');
    const scenario = await createProjectScenario(pools);
    const service = new AccountDeletionService(database, services.queuePrefix);
    await expect(
      service.delete(
        {
          orgId: scenario.orgId,
          userId: scenario.users.owner,
          role: 'owner',
        },
        { confirmIrreversible: true },
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_SOLE_TEAM_OWNER', status: 409 });
    const state = await pools.migrator.query<{
      users: number;
      chats: number;
      members: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM app.chats WHERE org_id=$2) AS chats,
        (SELECT count(*)::int FROM auth.member WHERE organization_id=$2 AND user_id=$1) AS members`,
      [scenario.users.owner, scenario.orgId],
    );
    expect(state.rows[0]).toEqual({ users: 1, chats: 4, members: 1 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('account deletion converges personal standalone chats and preserves project work through survivor reassignment', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  try {
    const { createProjectScenario } =
      await import('../../src/infrastructure/db/testing/project-fixture.js');
    const scenario = await createProjectScenario(pools);
    await pools.migrator.query(
      `UPDATE auth.member SET role='owner'
       WHERE organization_id=$1 AND user_id=$2`,
      [scenario.orgId, scenario.users.admin],
    );
    const standaloneRunId = randomUUID();
    const childRunId = randomUUID();
    const stepId = randomUUID();
    const operationId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at)
       VALUES ($1,$2,$3,'test-profile',1,$4,'synthetic/test','standalone input','completed',
         1000,1000,'done',clock_timestamp())`,
      [
        standaloneRunId,
        scenario.orgId,
        scenario.users.owner,
        JSON.stringify({ resourceIds: [scenario.standaloneChatId] }),
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.chat_runs(org_id,chat_id,run_id,kind)
       VALUES($1,$2,$3,'answer')`,
      [scenario.orgId, scenario.standaloneChatId, standaloneRunId],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at,parent_run_id,root_run_id,depth)
       VALUES($1,$2,$3,'subagent',1,'{}','synthetic/test','child input','completed',
         1000,1000,'child brief',clock_timestamp(),$4,$4,1)`,
      [childRunId, scenario.orgId, scenario.users.owner, standaloneRunId],
    );
    const seeded = await openBackendClient(services.appUrl);
    try {
      await seeded.query(
        `SELECT set_config('app.org_id','${scenario.orgId}',false),set_config('app.user_id','${scenario.users.owner}',false)`,
      );
      await seeded.query(
        `INSERT INTO app.ai_steps(id,org_id,run_id,sequence,expected_version,state,fence)
         VALUES($1,$2,$3,1,1,'committed',1)`,
        [stepId, scenario.orgId, standaloneRunId],
      );
      await seeded.query(
        `INSERT INTO app.ai_operations(id,org_id,run_id,step_id,call_occurrence,tool_name,
           tool_version,idempotency_mode,args,args_hash,snapshot_hash,approval_required,
           status,result,completed_at)
         VALUES($1,$2,$3,$4,0,'delegate_subagent',1,'read','{}',
           'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
           'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
           false,'succeeded','{}',clock_timestamp())`,
        [operationId, scenario.orgId, standaloneRunId, stepId],
      );
    } finally {
      await seeded.end().catch(() => undefined);
    }
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,duration_ms,started_at,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','completed','{}',2,10,
         clock_timestamp(),clock_timestamp())`,
      [scenario.orgId, delegationId, standaloneRunId, operationId, childRunId],
    );
    const service = new AccountDeletionService(database, services.queuePrefix);
    const requested = await service.delete(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      { confirmIrreversible: true },
    );
    expect(requested.status).toBe('queued');
    const at = new Date('2026-12-20T12:00:00.000Z');
    await expect(service.processNext(at)).resolves.toBe(true);

    const running = await pools.migrator.query<{
      users: number;
      standalone_deleted: boolean;
      project_deleted: boolean;
      status: string;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT deleted_at IS NOT NULL FROM app.chats WHERE org_id=$2 AND id=$3) AS standalone_deleted,
        (SELECT deleted_at IS NOT NULL FROM app.chats WHERE org_id=$2 AND id=$4) AS project_deleted,
        (SELECT status FROM app.account_deletion_jobs WHERE id=$5) AS status`,
      [
        scenario.users.owner,
        scenario.orgId,
        scenario.standaloneChatId,
        scenario.projectChatId,
        requested.id,
      ],
    );
    expect(running.rows[0]).toEqual({
      users: 1,
      standalone_deleted: true,
      project_deleted: false,
      status: 'running',
    });

    const subagentInventory = await pools.migrator.query<{
      run_ids: string[];
      stream_keys: string[];
      cache_keys: string[];
    }>(
      `SELECT w.run_ids,l.stream_keys,l.cache_keys
       FROM app.chat_deletion_work w
       JOIN ops.deletion_ledger l
         ON l.org_id=w.org_id AND l.resource_type='chat' AND l.resource_id=w.chat_id
       WHERE w.org_id=$1 AND w.chat_id=$2`,
      [scenario.orgId, scenario.standaloneChatId],
    );
    expect(subagentInventory.rows[0]?.run_ids).toEqual(
      expect.arrayContaining([standaloneRunId, childRunId]),
    );
    expect(subagentInventory.rows[0]?.stream_keys).toEqual(
      expect.arrayContaining([
        `${services.queuePrefix}:{run-streams}:${standaloneRunId}:events`,
        `${services.queuePrefix}:{run-streams}:${childRunId}:events`,
      ]),
    );
    expect(subagentInventory.rows[0]?.cache_keys).toEqual(
      expect.arrayContaining([
        `${services.queuePrefix}:subagent-web:${standaloneRunId}:search`,
        `${services.queuePrefix}:subagent-web:${standaloneRunId}:read`,
      ]),
    );

    // Converge the standalone chat exactly as the cleanup worker's database
    // phase does, then mark the Valkey/permit phase complete (there are no
    // runs and therefore no physical keys in this fixture).
    await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const { requireSession } =
          await import('../../src/infrastructure/db/index.js');
        const { client } = requireSession(tx);
        await client.query(
          `UPDATE app.chat_deletion_work SET phase='purge_db'
           WHERE org_id=$1 AND chat_id=$2`,
          [scenario.orgId, scenario.standaloneChatId],
        );
        await client.query('SELECT ops.ai_purge_deleted_chat($1,$2,$3)', [
          scenario.orgId,
          scenario.users.owner,
          scenario.standaloneChatId,
        ]);
        await client.query(
          `UPDATE app.chat_deletion_work
           SET phase='complete',completed_at=clock_timestamp()
           WHERE org_id=$1 AND chat_id=$2`,
          [scenario.orgId, scenario.standaloneChatId],
        );
      },
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:01:00.000Z')),
    ).resolves.toBe(true);

    const final = await pools.migrator.query<{
      users: number;
      personal_orgs: number;
      team_memberships: number;
      standalone_chats: number;
      project_chats: number;
      project_chat_owner: string;
      run_initiator: string;
      projects: number;
      status: string;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM auth.organization WHERE personal_owner_id=$1) AS personal_orgs,
        (SELECT count(*)::int FROM auth.member WHERE organization_id=$2 AND user_id=$1) AS team_memberships,
        (SELECT count(*)::int FROM app.chats WHERE org_id=$2 AND id=$3) AS standalone_chats,
        (SELECT count(*)::int FROM app.chats WHERE org_id=$2 AND id=$4) AS project_chats,
        (SELECT owner_user_id FROM app.chats WHERE org_id=$2 AND id=$4) AS project_chat_owner,
        (SELECT initiating_user_id FROM app.ai_runs WHERE org_id=$2 AND id=$5) AS run_initiator,
        (SELECT count(*)::int FROM app.projects WHERE org_id=$2 AND id=$6) AS projects,
        (SELECT status FROM app.account_deletion_jobs WHERE id=$7) AS status`,
      [
        scenario.users.owner,
        scenario.orgId,
        scenario.standaloneChatId,
        scenario.projectChatId,
        scenario.runId,
        scenario.projectId,
        requested.id,
      ],
    );
    expect(final.rows[0]).toEqual({
      users: 0,
      personal_orgs: 0,
      team_memberships: 0,
      standalone_chats: 0,
      project_chats: 1,
      project_chat_owner: scenario.users.admin,
      run_initiator: scenario.users.admin,
      projects: 1,
      status: 'completed',
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('account deletion physically deletes personal export ciphertext and rows before identity removal', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const deleted: string[] = [];
  const storage = {
    delete: async (key: string) => {
      deleted.push(key);
    },
  };
  try {
    const userId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES($1,'Delete Exports',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
      [userId, `account-export-${userId}@example.test`],
    );
    const org = await pools.migrator.query<{ id: string }>(
      'SELECT id FROM auth.organization WHERE personal_owner_id=$1',
      [userId],
    );
    const personalOrg = org.rows[0]?.id;
    expect(personalOrg).toMatch(/^[0-9a-f-]{36}$/i);
    const personalExportId = randomUUID();
    const auditExportId = randomUUID();
    const orgAuditExportId = randomUUID();
    const personalKey = `personal-exports/${userId}/${personalExportId}.zip`;
    const auditKey = `audit-exports/${personalOrg}/${auditExportId}.csv`;
    const orgAuditKey = `audit-exports/${personalOrg}/${orgAuditExportId}.csv`;
    await pools.migrator.query(
      `INSERT INTO app.personal_export_jobs
        (id,user_id,storage_org_id,status,object_key,file_count,byte_count,completed_at,expires_at)
       VALUES($1,$2,$3,'completed',$4,1,10,clock_timestamp(),clock_timestamp()+interval '15 minutes')`,
      [personalExportId, userId, personalOrg, personalKey],
    );
    await pools.migrator.query(
      `INSERT INTO app.audit_export_jobs
        (export_id,scope,org_id,requester_user_id,requester_org_id,status,filter_snapshot,object_key,row_count,byte_count,completed_at,expires_at)
       VALUES
        ($1,'personal',NULL,$2,$3,'completed','{}'::jsonb,$4,1,10,clock_timestamp(),clock_timestamp()+interval '15 minutes'),
        ($5,'organization',$3,$2,$3,'completed','{}'::jsonb,$6,1,10,clock_timestamp(),clock_timestamp()+interval '15 minutes')`,
      [
        auditExportId,
        userId,
        personalOrg,
        auditKey,
        orgAuditExportId,
        orgAuditKey,
      ],
    );
    const service = new AccountDeletionService(
      database,
      services.queuePrefix,
      storage,
    );
    await service.delete(
      { orgId: personalOrg!, userId, role: 'member' },
      { confirmIrreversible: true },
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:00:00.000Z')),
    ).resolves.toBe(true);
    expect(deleted).toEqual(
      expect.arrayContaining([personalKey, auditKey, orgAuditKey]),
    );
    const state = await pools.migrator.query<{
      personal_exports: number;
      audit_exports: number;
      users: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM app.personal_export_jobs WHERE user_id=$1) AS personal_exports,
        (SELECT count(*)::int FROM app.audit_export_jobs WHERE export_id IN ($2,$3)) AS audit_exports,
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users`,
      [userId, auditExportId, orgAuditExportId],
    );
    expect(state.rows[0]).toEqual({
      personal_exports: 0,
      audit_exports: 0,
      users: 0,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('account deletion waits for active personal exports before deleting their ciphertext', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 2,
    statementTimeoutMs: 10000,
  });
  const deleted: string[] = [];
  const storage = {
    delete: async (key: string) => {
      deleted.push(key);
    },
  };
  try {
    const userId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES($1,'Delete Active Export',$2,true,clock_timestamp(),clock_timestamp(),true,false)`,
      [userId, `account-active-export-${userId}@example.test`],
    );
    const org = await pools.migrator.query<{ id: string }>(
      'SELECT id FROM auth.organization WHERE personal_owner_id=$1',
      [userId],
    );
    const personalOrg = org.rows[0]?.id;
    const exportId = randomUUID();
    const objectKey = `personal-exports/${userId}/${exportId}.zip`;
    await pools.migrator.query(
      `INSERT INTO app.personal_export_jobs(id,user_id,storage_org_id,status)
       VALUES($1,$2,$3,'running')`,
      [exportId, userId, personalOrg],
    );
    const service = new AccountDeletionService(
      database,
      services.queuePrefix,
      storage,
    );
    const requested = await service.delete(
      { orgId: personalOrg!, userId, role: 'member' },
      { confirmIrreversible: true },
    );
    const at = new Date('2026-12-20T12:00:00.000Z');
    await expect(service.processNext(at)).resolves.toBe(true);
    const waiting = await pools.migrator.query<{
      users: number;
      export_status: string;
      job_status: string;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT status FROM app.personal_export_jobs WHERE id=$2) AS export_status,
        (SELECT status FROM app.account_deletion_jobs WHERE id=$3) AS job_status`,
      [userId, exportId, requested.id],
    );
    expect(waiting.rows[0]).toEqual({
      users: 1,
      export_status: 'running',
      job_status: 'running',
    });
    expect(deleted).toEqual([]);

    await pools.migrator.query(
      `UPDATE app.personal_export_jobs
       SET status='completed',object_key=$2,file_count=1,byte_count=10,
         completed_at=clock_timestamp(),expires_at=clock_timestamp()+interval '15 minutes'
       WHERE id=$1`,
      [exportId, objectKey],
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:01:00.000Z')),
    ).resolves.toBe(true);
    expect(deleted).toEqual([objectKey]);
    const final = await pools.migrator.query<{
      users: number;
      exports: number;
    }>(
      `SELECT
        (SELECT count(*)::int FROM auth."user" WHERE id=$1) AS users,
        (SELECT count(*)::int FROM app.personal_export_jobs WHERE id=$2) AS exports`,
      [userId, exportId],
    );
    expect(final.rows[0]).toEqual({ users: 0, exports: 0 });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
