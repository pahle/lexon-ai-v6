import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { OrganizationDeletionService } from '../../src/modules/lifecycle/organization-deletion.service.js';
import { createOrganizationKeyProvider } from '../../src/infrastructure/storage/index.js';

test('organization deletion completes only after cleanup convergence and crypto-shredding', async ({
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
    const at = new Date('2026-12-20T12:00:00.000Z');
    await service.processNext(at);

    // Converge the delegated cleanup lanes in the same shape their workers do:
    // document rows finish only after their object purge, and chat rows reach
    // the terminal complete phase after database/Valkey cleanup.
    await pools.migrator.query(
      `SELECT ops.document_cleanup_finish(org_id,document_id)
       FROM app.document_deletion_work WHERE org_id=$1`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chat_deletion_work SET phase='complete',completed_at=clock_timestamp()
       WHERE org_id=$1`,
      [scenario.orgId],
    );

    await expect(service.processNext(at)).resolves.toBe(true);
    const state = await pools.migrator.query<{
      job_status: string;
      org_state: string;
      members: number;
      chats: number;
      documents: number;
      projects: number;
      destroyed: boolean;
      audit_rows: number;
    }>(
      `SELECT
        (SELECT status FROM app.organization_deletion_jobs WHERE id=$1) AS job_status,
        (SELECT state FROM auth.organization WHERE id=$2) AS org_state,
        (SELECT count(*)::int FROM auth.member WHERE organization_id=$2) AS members,
        (SELECT count(*)::int FROM app.chats WHERE org_id=$2) AS chats,
        (SELECT count(*)::int FROM app.documents WHERE org_id=$2) AS documents,
        (SELECT count(*)::int FROM app.projects WHERE org_id=$2) AS projects,
        (SELECT destroyed_at IS NOT NULL FROM app.organization_keys WHERE org_id=$2) AS destroyed,
        (SELECT count(*)::int FROM ops.audit_events WHERE org_id=$2 AND type='organization.deletion_completed.v1') AS audit_rows`,
      [requested.id, scenario.orgId],
    );
    expect(state.rows[0]).toEqual({
      job_status: 'completed',
      org_state: 'deleted',
      members: 0,
      chats: 0,
      documents: 0,
      projects: 0,
      destroyed: true,
      audit_rows: 1,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});

test('organization deletion physically deletes export ciphertext before row cleanup and key destruction', async ({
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
    const auditExportId = crypto.randomUUID();
    const personalExportId = crypto.randomUUID();
    const auditKey = `audit-exports/${scenario.orgId}/${auditExportId}.csv`;
    const personalKey = `personal-exports/${scenario.users.owner}/${personalExportId}.zip`;
    const exportCompletedAt = new Date();
    const exportExpiresAt = new Date(
      exportCompletedAt.getTime() + 15 * 60 * 1000,
    );
    await pools.migrator.query(
      `INSERT INTO app.audit_export_jobs
        (export_id,scope,org_id,requester_user_id,requester_org_id,status,filter_snapshot,object_key,row_count,byte_count,completed_at,expires_at)
       VALUES($1,'organization',$2,$3,$2,'completed','{}'::jsonb,$4,1,10,$5,$6)`,
      [
        auditExportId,
        scenario.orgId,
        scenario.users.owner,
        auditKey,
        exportCompletedAt,
        exportExpiresAt,
      ],
    );
    await pools.migrator.query(
      `INSERT INTO app.personal_export_jobs
        (id,user_id,storage_org_id,status,object_key,file_count,byte_count,completed_at,expires_at)
       VALUES($1,$2,$3,'completed',$4,1,10,$5,$6)`,
      [
        personalExportId,
        scenario.users.owner,
        scenario.orgId,
        personalKey,
        exportCompletedAt,
        exportExpiresAt,
      ],
    );
    const service = new OrganizationDeletionService(
      database,
      keys,
      services.queuePrefix,
      storage,
    );
    const requested = await service.request(
      {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        role: 'owner',
      },
      { organizationName: 'F6 access team', confirmIrreversible: true },
    );
    const at = new Date('2026-12-20T12:00:00.000Z');
    await service.processNext(at);
    await pools.migrator.query(
      `SELECT ops.document_cleanup_finish(org_id,document_id)
       FROM app.document_deletion_work WHERE org_id=$1`,
      [scenario.orgId],
    );
    await pools.migrator.query(
      `UPDATE app.chat_deletion_work SET phase='complete',completed_at=clock_timestamp()
       WHERE org_id=$1`,
      [scenario.orgId],
    );
    await expect(service.processNext(at)).resolves.toBe(true);
    expect(deleted).toEqual(expect.arrayContaining([auditKey, personalKey]));
    const rows = await pools.migrator.query<{
      audit_exports: number;
      personal_exports: number;
      status: string;
      error_code: string | null;
    }>(
      `SELECT
        (SELECT count(*)::int FROM app.audit_export_jobs WHERE export_id=$1) AS audit_exports,
        (SELECT count(*)::int FROM app.personal_export_jobs WHERE id=$2) AS personal_exports,
        (SELECT status FROM app.organization_deletion_jobs WHERE id=$3) AS status,
        (SELECT error_code FROM app.organization_deletion_jobs WHERE id=$3) AS error_code`,
      [auditExportId, personalExportId, requested.id],
    );
    expect(rows.rows[0]).toEqual({
      audit_exports: 0,
      personal_exports: 0,
      status: 'completed',
      error_code: null,
    });
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
