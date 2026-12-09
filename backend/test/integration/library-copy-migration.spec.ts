// F7.2 task 5 — migration 0077 rewind/replay. The audit validator dispatcher
// must disappear cleanly at rewind and return through the real migrator, with
// ids-only copy metadata enforced after replay.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertLibraryCopyAudit0077ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';

const orgId = randomUUID();
const actorId = randomUUID();
const sourceId = randomUUID();
const documentId = randomUUID();
const projectId = randomUUID();

function copyAudit(extraMetadata: Record<string, unknown> = {}) {
  return {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type: 'document.copied.v1',
    outcome: 'success',
    orgId,
    actorUserId: actorId,
    metadata: {
      sourceDocumentId: sourceId,
      documentId,
      targetProjectId: projectId,
      ...extraMetadata,
    },
  };
}

test(
  'migration 0077 rewinds and replays the copy audit validator newest-first',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lb77_rewind_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, cloneName);
    try {
      const migratorUrl = roleUrl(
        adminConnection,
        'lexon_migrator',
        password,
        cloneName,
      );
      await revertLibraryCopyAudit0077ForUpgradeTest(migratorUrl);
      let client = await openBackendClient(migratorUrl);
      try {
        const reverted = (
          await client.query<{ canonical: number; pre: number }>(
            `SELECT
               (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='auth' AND p.proname='lexon_validate_audit') AS canonical,
               (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='auth' AND p.proname='lexon_validate_audit_pre_0077') AS pre`,
          )
        ).rows[0]!;
        expect(reverted).toEqual({ canonical: 1, pre: 0 });
      } finally {
        await client.end();
      }

      await migrateDatabase(migratorUrl);
      client = await openBackendClient(migratorUrl);
      try {
        const replayed = (
          await client.query<{ canonical: number; pre: number }>(
            `SELECT
               (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='auth' AND p.proname='lexon_validate_audit') AS canonical,
               (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                 WHERE n.nspname='auth' AND p.proname='lexon_validate_audit_pre_0077') AS pre`,
          )
        ).rows[0]!;
        expect(replayed).toEqual({ canonical: 1, pre: 1 });
        await expect(
          client.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
            JSON.stringify(copyAudit()),
          ]),
        ).resolves.toBeDefined();
        await expect(
          client.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
            JSON.stringify(copyAudit({ displayName: 'never names' })),
          ]),
        ).rejects.toMatchObject({ code: '23514' });
        const topLevelExtra = { ...copyAudit(), unexpected: true };
        await expect(
          client.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
            JSON.stringify(topLevelExtra),
          ]),
        ).rejects.toMatchObject({ code: '23514' });
        const badActor = { ...copyAudit(), actorUserId: 'not-a-uuid' };
        await expect(
          client.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
            JSON.stringify(badActor),
          ]),
        ).rejects.toMatchObject({ code: '23514' });
        const wrongOutcome = { ...copyAudit(), outcome: 'failure' };
        await expect(
          client.query('SELECT auth.lexon_validate_audit($1::jsonb)', [
            JSON.stringify(wrongOutcome),
          ]),
        ).rejects.toMatchObject({ code: '23514' });
      } finally {
        await client.end();
      }
    } finally {
      await dropDatabase(adminConnection, cloneName).catch(() => undefined);
    }
  },
);
