import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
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
      { query: (text, values) => pools.migrator.query(text, values) },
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
