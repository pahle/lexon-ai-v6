// F7.1 plan task 10 step 8 — the one-time backfill sweep. Pre-orchestration
// versions with low-text pages are queued oldest-first through a resumable
// sweep; the sweep is observable through the same states, idempotent across
// restarts, and permanently complete once the durable marker lands.
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { DocumentOcrBackfillService } from '../../src/modules/documents/ocr-backfill.service.js';
import { documentOcrJobId } from '../../src/infrastructure/db/index.js';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

async function seedBase(pools: ReturnType<typeof createPlatformPools>) {
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO auth."user"(id,name,email,email_verified,created_at,updated_at,onboarding_complete,pending_admin_activation)
       VALUES ($1,'Backfill',$2,true,clock_timestamp(),clock_timestamp(),true,false)
       ON CONFLICT (id) DO NOTHING`,
      [USER, `backfill-${randomUUID()}@example.test`],
    );
    await client.query(
      `INSERT INTO auth.organization(id,name,slug,created_at,kind,state)
       VALUES ($1,'Backfill team',$2,clock_timestamp(),'team','active')
       ON CONFLICT (id) DO NOTHING`,
      [ORG, 'backfill-' + randomUUID()],
    );
    await client.query(
      `INSERT INTO auth.member(organization_id,user_id,role,created_at)
       VALUES ($1,$2,'owner',clock_timestamp()) ON CONFLICT DO NOTHING`,
      [ORG, USER],
    );
    await client.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name,created_at,updated_at)
       VALUES ($1,$2,$3,'Backfill matter',clock_timestamp(),clock_timestamp())
       ON CONFLICT (org_id,id) DO NOTHING`,
      [ORG, PROJECT, USER],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Seeds a pre-orchestration version: ready, ocr_state still not_needed,
 * low_text_pages recorded — exactly the shape the backfill exists for. The
 * created_at is controlled so oldest-first ordering is provable. */
async function seedLegacyVersion(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    lowTextPages: number[];
    createdAt: string;
    deletedDocument?: boolean;
    ocrState?: string;
    status?: string;
  },
): Promise<{ documentId: string; versionId: string }> {
  const documentId = randomUUID();
  const versionId = randomUUID();
  const bytes = new Uint8Array(64).fill(3);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO app.documents(org_id,id,project_id,uploaded_by_user_id,display_name,version_count,deleted_at)
       VALUES ($1,$2,$3,$4,'legacy.pdf',1,$5)`,
      [
        ORG,
        documentId,
        PROJECT,
        USER,
        input.deletedDocument ? new Date() : null,
      ],
    );
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,size_bytes,sha256,
         status,created_by_user_id,object_key,page_count,low_text_pages,ocr_state,created_at,updated_at)
       VALUES ($1,$2,$3,1,'legacy.pdf','application/pdf',64,decode($4,'hex'),$5,$6,$7,$8,$9,$10,$11,$11)`,
      [
        ORG,
        versionId,
        documentId,
        sha,
        input.status ?? 'ready',
        USER,
        `active/${ORG}/${documentId}/${versionId}/original/${versionId}`,
        input.lowTextPages.length + 1,
        JSON.stringify(input.lowTextPages),
        input.ocrState ?? 'not_needed',
        input.createdAt,
      ],
    );
    await client.query(
      `UPDATE app.documents SET current_version_id=$3
       WHERE org_id=$1 AND id=$2`,
      [ORG, documentId, versionId],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { documentId, versionId };
}

test(
  'backfill sweep: oldest-first enqueueing, durable progress, idempotent restart, one-time completion',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    await seedBase(pools);
    // The completion marker is deliberately global and permanent — each
    // test simulates a fresh deployment by resetting it.
    await pools.migrator.query(
      'UPDATE ops.document_ocr_backfill SET scanned=0, enqueued=0, completed_at=NULL WHERE id=true',
    );
    // Three legacy candidates out of order plus a deleted-document one, an
    // already-queued one, a not-needed-by-shape one (empty low text), and a
    // nonterminal one — only the three candidates may ever appear.
    const oldest = await seedLegacyVersion(pools, {
      lowTextPages: [2, 3],
      createdAt: '2024-01-01T00:00:00Z',
    });
    const middle = await seedLegacyVersion(pools, {
      lowTextPages: [1],
      createdAt: '2024-06-01T00:00:00Z',
    });
    const newest = await seedLegacyVersion(pools, {
      lowTextPages: [4, 5, 6],
      createdAt: '2025-01-01T00:00:00Z',
    });
    await seedLegacyVersion(pools, {
      lowTextPages: [1],
      createdAt: '2023-01-01T00:00:00Z',
      deletedDocument: true,
    });
    await seedLegacyVersion(pools, {
      lowTextPages: [1],
      createdAt: '2023-06-01T00:00:00Z',
      ocrState: 'done',
    });
    await seedLegacyVersion(pools, {
      lowTextPages: [],
      createdAt: '2023-03-01T00:00:00Z',
    });
    await seedLegacyVersion(pools, {
      lowTextPages: [1],
      createdAt: '2023-04-01T00:00:00Z',
      status: 'failed',
    });

    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    const sweep = new DocumentOcrBackfillService(
      db,
      services.appUrl,
      500,
      2, // batch size 2 — three candidates force a two-batch sweep
    );
    try {
      const result = await sweep.sweep();
      expect(result.completed).toBe(true);
      expect(result.alreadyComplete).toBe(false);
      expect(result.enqueued).toBe(3);

      // Exactly the three candidates became queued — nothing else moved.
      const states = await pools.migrator.query(
        `SELECT v.id, v.ocr_state, v.ocr_pages_total, v.ocr_page_limit_total
         FROM app.document_versions v WHERE v.org_id=$1
         ORDER BY v.created_at ASC, v.id ASC`,
        [ORG],
      );
      const byVersion = new Map(
        states.rows.map((row) => [
          row.id,
          row as {
            ocr_state: string;
            ocr_pages_total: number | null;
            ocr_page_limit_total: number | null;
          },
        ]),
      );
      expect(byVersion.get(oldest.versionId)?.ocr_state).toBe('queued');
      expect(byVersion.get(middle.versionId)?.ocr_state).toBe('queued');
      expect(byVersion.get(newest.versionId)?.ocr_state).toBe('queued');
      // Totals derive from the low-text count capped at 500.
      expect(byVersion.get(oldest.versionId)?.ocr_pages_total).toBe(2);
      expect(byVersion.get(newest.versionId)?.ocr_pages_total).toBe(3);
      expect(byVersion.get(newest.versionId)?.ocr_page_limit_total).toBe(0);

      // Outbox rows: one per candidate, deterministic ids, doc-ocr lane, in
      // oldest-first insertion order.
      const rows = await pools.migrator.query(
        `SELECT id, payload, queue_name FROM ops.outbox
         WHERE org_id=$1 AND type='document.ocr.v1'
         ORDER BY created_at ASC, id ASC`,
        [ORG],
      );
      expect(rows.rows.length).toBe(3);
      const payloadOrder = rows.rows.map(
        (row) =>
          (row.payload as { documentVersionId: string }).documentVersionId,
      );
      expect(payloadOrder).toEqual([
        oldest.versionId,
        middle.versionId,
        newest.versionId,
      ]);
      for (const row of rows.rows) {
        expect(row.queue_name).toBe('doc-ocr');
        const versionId = (row.payload as { documentVersionId: string })
          .documentVersionId;
        expect(row.id).toBe(documentOcrJobId(versionId));
      }

      // Idempotent restart: a crashed-then-restarted sweep enqueues nothing
      // further and reports completion as already established.
      const restarted = new DocumentOcrBackfillService(
        db,
        services.appUrl,
        500,
        2,
      );
      try {
        const again = await restarted.sweep();
        expect(again.completed).toBe(true);
        expect(again.alreadyComplete).toBe(true);
      } finally {
        await restarted.close();
      }
      const after = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM ops.outbox
         WHERE org_id=$1 AND type='document.ocr.v1'`,
        [ORG],
      );
      expect(after.rows[0]?.count).toBe(3);

      // Durable progress is observable in the ops table.
      const progress = await pools.migrator.query(
        `SELECT scanned, enqueued, completed_at IS NOT NULL AS completed
         FROM ops.document_ocr_backfill WHERE id=true`,
      );
      expect(progress.rows[0]?.scanned).toBe(3);
      expect(progress.rows[0]?.enqueued).toBe(3);
      expect(progress.rows[0]?.completed).toBe(true);
    } finally {
      await sweep.close();
      await db.close();
      pools.close();
    }
  },
);

test(
  'backfill crash-resumption: a sweep interrupted mid-way resumes exactly where it stopped',
  { timeout: 120000 },
  async ({ services }) => {
    const pools = createPlatformPools(services);
    await seedBase(pools);
    await pools.migrator.query(
      'UPDATE ops.document_ocr_backfill SET scanned=0, enqueued=0, completed_at=NULL WHERE id=true',
    );
    const first = await seedLegacyVersion(pools, {
      lowTextPages: [1],
      createdAt: '2024-01-01T00:00:00Z',
    });
    const second = await seedLegacyVersion(pools, {
      lowTextPages: [2],
      createdAt: '2024-02-01T00:00:00Z',
    });
    // Simulate a crashed first sweep: the oldest version is already queued
    // with its outbox row, the completion marker is absent, and no progress
    // was recorded.
    const db = new TenantDatabase({
      appUrl: services.appUrl,
      poolMax: 2,
      statementTimeoutMs: 10000,
    });
    await db.withTenant({ orgId: ORG }, async (tx) => {
      const { requireSession } =
        await import('../../src/infrastructure/db/index.js');
      const { client } = requireSession(tx);
      await client.query('SELECT ops.document_ocr_mark_queued($1,$2,$3,$4)', [
        ORG,
        first.versionId,
        1,
        0,
      ]);
      const { OutboxRepository } =
        await import('../../src/infrastructure/db/index.js');
      await new OutboxRepository(db).append(
        tx,
        {
          type: 'document.ocr.v1',
          ctx: { orgId: ORG },
          payload: { documentVersionId: first.versionId },
        },
        { id: documentOcrJobId(first.versionId), queue: 'doc-ocr' },
      );
    });
    const sweep = new DocumentOcrBackfillService(db, services.appUrl, 500, 1);
    try {
      const result = await sweep.sweep();
      expect(result.completed).toBe(true);
      // Only the second version was newly enqueued — the first one's
      // convergence is the idempotency proof: no duplicate row, count
      // invariant holds.
      const rows = await pools.migrator.query(
        `SELECT count(*)::int AS count FROM ops.outbox
         WHERE org_id=$1 AND type='document.ocr.v1'
           AND payload->>'documentVersionId' = ANY($2::text[])`,
        [ORG, [first.versionId, second.versionId]],
      );
      expect(rows.rows[0]?.count).toBe(2);
      // Only the second version was newly enqueued by this sweep — the
      // first already carried its state and row from the crashed pass.
      expect(result.enqueued).toBe(1);
      const secondState = await pools.migrator.query(
        `SELECT ocr_state FROM app.document_versions WHERE org_id=$1 AND id=$2`,
        [ORG, second.versionId],
      );
      expect(secondState.rows[0]?.ocr_state).toBe('queued');
    } finally {
      await sweep.close();
      await db.close();
      pools.close();
    }
  },
);
