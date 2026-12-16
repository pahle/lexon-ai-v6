import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  requireSession,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/index.js';

test('organization deletion fanout tombstones resources, records ledger/work, and stays running while cleanup is pending', async ({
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
    const documentId = randomUUID();
    const versionId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count)
       VALUES($1,$2,$3,$4,'org evidence.pdf',1)`,
      [scenario.orgId, documentId, scenario.projectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.document_versions
       (org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,object_key,status,created_by_user_id)
       VALUES($1,$2,$3,1,'org evidence.pdf','application/pdf',10,decode($4,'hex'),$5,'ready',$6)`,
      [
        scenario.orgId,
        versionId,
        documentId,
        createHash('sha256').update('1234567890').digest('hex'),
        'objects/org-evidence.pdf',
        scenario.users.owner,
      ],
    );
    const childRunId = randomUUID();
    const delegationId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,
         resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens,
         final_output,completed_at,parent_run_id,root_run_id,depth)
       VALUES ($1,$2,$3,'subagent',1,'{}','synthetic/test','child input','completed',
         1000,1000,'child brief',clock_timestamp(),$4,$4,1)`,
      [childRunId, scenario.orgId, scenario.users.owner, scenario.runId],
    );
    await pools.migrator.query(
      `INSERT INTO app.ai_delegations(
         org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,child_run_id,
         depth,title,effort,status,budget_snapshot,step_count,duration_ms,started_at,completed_at)
       VALUES($1,$2,$3,$3,$4,$5,1,'Compare clauses','quick','completed','{}',2,10,
         clock_timestamp(),clock_timestamp())`,
      [
        scenario.orgId,
        delegationId,
        scenario.runId,
        scenario.operationId,
        childRunId,
      ],
    );
    const keys = createOrganizationKeyProvider({
      activeKekKid: 'test',
      resolveKek: () => new Uint8Array(32).fill(7),
    });
    const service = new OrganizationDeletionService(
      database,
      keys,
      services.queuePrefix,
    );
    const requested = await service.request(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      { organizationName: 'F6 access team', confirmIrreversible: true },
    );
    await expect(
      service.processNext(new Date('2026-12-20T12:00:00.000Z')),
    ).resolves.toBe(true);
    const state = await pools.migrator.query<{
      job_status: string;
      org_state: string;
      chat_deleted: boolean;
      document_deleted: boolean;
      chat_work: number;
      document_work: number;
      lifecycle_rows: number;
      ledger_rows: number;
    }>(
      `SELECT
        (SELECT status FROM app.organization_deletion_jobs WHERE id=$1) AS job_status,
        (SELECT state FROM auth.organization WHERE id=$2) AS org_state,
        (SELECT deleted_at IS NOT NULL FROM app.chats WHERE org_id=$2 AND id=$3) AS chat_deleted,
        (SELECT deleted_at IS NOT NULL FROM app.documents WHERE org_id=$2 AND id=$4) AS document_deleted,
        (SELECT count(*)::int FROM app.chat_deletion_work WHERE org_id=$2) AS chat_work,
        (SELECT count(*)::int FROM app.document_deletion_work WHERE org_id=$2) AS document_work,
        (SELECT count(*)::int FROM app.lifecycle_deletion_work WHERE org_id=$2) AS lifecycle_rows,
        (SELECT count(*)::int FROM ops.deletion_ledger WHERE org_id=$2) AS ledger_rows`,
      [requested.id, scenario.orgId, scenario.projectChatId, documentId],
    );
    expect(state.rows[0]).toMatchObject({
      job_status: 'running',
      org_state: 'deleting',
      chat_deleted: true,
      document_deleted: true,
    });
    expect(state.rows[0]!.chat_work).toBeGreaterThanOrEqual(4);
    expect(state.rows[0]!.document_work).toBe(1);
    expect(state.rows[0]!.lifecycle_rows).toBeGreaterThanOrEqual(5);
    expect(state.rows[0]!.ledger_rows).toBeGreaterThanOrEqual(5);
    const access = await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query<{ member: boolean }>(
          'SELECT ops.lexon_org_member($1,$2) AS member',
          [scenario.orgId, scenario.users.owner],
        );
        return result.rows[0]?.member;
      },
    );
    expect(access).toBe(false);
    const outbox = await pools.migrator.query<{ type: string }>(
      `SELECT DISTINCT type FROM ops.outbox WHERE org_id=$1
       AND type IN ('chat.cleanup.v1','document.cleanup.v1')`,
      [scenario.orgId],
    );
    expect(outbox.rows.map((row) => row.type).sort()).toEqual([
      'chat.cleanup.v1',
      'document.cleanup.v1',
    ]);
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
      [scenario.orgId, scenario.projectChatId],
    );
    expect(subagentInventory.rows[0]?.run_ids).toEqual(
      expect.arrayContaining([scenario.runId, childRunId]),
    );
    expect(subagentInventory.rows[0]?.stream_keys).toEqual(
      expect.arrayContaining([
        `${services.queuePrefix}:{run-streams}:${scenario.runId}:events`,
        `${services.queuePrefix}:{run-streams}:${childRunId}:events`,
      ]),
    );
    expect(subagentInventory.rows[0]?.cache_keys).toEqual(
      expect.arrayContaining([
        `${services.queuePrefix}:{run-streams}:${childRunId}:guard`,
        `${services.queuePrefix}:{run-streams}:${childRunId}:generation`,
        `${services.queuePrefix}:subagent-web:${scenario.runId}:search`,
        `${services.queuePrefix}:subagent-web:${scenario.runId}:read`,
      ]),
    );
    expect(requested.id).toMatch(/^[0-9a-f-]{36}$/);
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
