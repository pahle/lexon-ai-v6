import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';

test('migration 0106 generalizes the append-only deletion ledger for v2 resources', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const orgId = randomUUID();
    const ledgerId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO ops.deletion_ledger
        (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
       VALUES ($1,$2,2,'chat',$3,NULL,'[]','[]','["stream:a"]','["cache:a"]',$4,'chat_delete')`,
      [orgId, ledgerId, randomUUID(), randomUUID()],
    );
    const row = await pools.migrator.query(
      'SELECT schema_version,resource_type,resource_id,document_id,stream_keys,cache_keys,cause FROM ops.deletion_ledger WHERE org_id=$1 AND id=$2',
      [orgId, ledgerId],
    );
    expect(row.rows[0]).toMatchObject({
      schema_version: 2,
      resource_type: 'chat',
      cause: 'chat_delete',
    });
    await expect(
      pools.migrator.query(
        'UPDATE ops.deletion_ledger SET cause=$1 WHERE org_id=$2 AND id=$3',
        ['x', orgId, ledgerId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      pools.migrator.query(
        'DELETE FROM ops.deletion_ledger WHERE org_id=$1 AND id=$2',
        [orgId, ledgerId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pools.close();
  }
});

test('migration 0106 enforces legal-hold lifecycle and retention defaults/bounds', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const orgId = randomUUID();
    const resourceId = randomUUID();
    const userId = randomUUID();
    const bad = await pools.migrator
      .query(
        `INSERT INTO app.organization_retention_policies
          (org_id,conversations_retention_days,documents_retention_days,ai_results_retention_days)
         VALUES ($1,29,NULL,NULL)`,
        [orgId],
      )
      .then(() => null)
      .catch((e: { code?: string }) => e.code);
    expect(bad).toBe('23514');
    await pools.migrator.query(
      `INSERT INTO app.organization_retention_policies (org_id) VALUES ($1)`,
      [orgId],
    );
    const defaults = await pools.migrator.query(
      'SELECT conversations_retention_days,documents_retention_days,ai_results_retention_days FROM app.organization_retention_policies WHERE org_id=$1',
      [orgId],
    );
    expect(defaults.rows[0]).toEqual({
      conversations_retention_days: null,
      documents_retention_days: null,
      ai_results_retention_days: null,
    });
    const first = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id,basis_note)
       VALUES ($1,$2,'document',$3,$4,'court order')`,
      [orgId, first, resourceId, userId],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id)
         VALUES ($1,$2,'document',$3,$4)`,
        [orgId, randomUUID(), resourceId, userId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await pools.migrator.query(
      'UPDATE app.legal_holds SET lifted_by_user_id=$1,lifted_at=clock_timestamp() WHERE org_id=$2 AND id=$3',
      [userId, orgId, first],
    );
    await pools.migrator.query(
      `INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id)
       VALUES ($1,$2,'document',$3,$4)`,
      [orgId, randomUUID(), resourceId, userId],
    );
  } finally {
    await pools.close();
  }
});

test('migration 0106 enforces warning, deletion-work, and personal-export invariants', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const orgId = randomUUID();
    const userId = randomUUID();
    const batchId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.retention_warning_batches (org_id,id,delete_after)
       VALUES ($1,$2,clock_timestamp()+interval '7 days')`,
      [orgId, batchId],
    );
    const itemId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.retention_warning_items
        (org_id,id,batch_id,resource_type,resource_id)
       VALUES ($1,$2,$3,'document',$4)`,
      [orgId, itemId, batchId, randomUUID()],
    );
    const item = await pools.migrator.query(
      'SELECT status FROM app.retention_warning_items WHERE org_id=$1 AND id=$2',
      [orgId, itemId],
    );
    expect(item.rows[0]?.status).toBe('pending');
    await expect(
      pools.migrator.query(
        `INSERT INTO app.retention_warning_items
          (org_id,id,batch_id,resource_type,resource_id,title)
         VALUES ($1,$2,$3,'document',$4,'secret title')`,
        [orgId, randomUUID(), batchId, randomUUID()],
      ),
    ).rejects.toMatchObject({ code: '42703' });
    const workId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.lifecycle_deletion_work
        (org_id,id,resource_type,resource_id,basis,idempotency_key,actor_user_id)
       VALUES ($1,$2,'document',$3,'retention_sweep','same-key',$4)`,
      [orgId, workId, randomUUID(), userId],
    );
    await expect(
      pools.migrator.query(
        `INSERT INTO app.lifecycle_deletion_work
          (org_id,id,resource_type,resource_id,basis,idempotency_key,actor_user_id)
         VALUES ($1,$2,'document',$3,'retention_sweep','same-key',$4)`,
        [orgId, randomUUID(), randomUUID(), userId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
    const exportId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.personal_export_jobs (id,user_id,storage_org_id)
       VALUES ($1,$2,$3)`,
      [exportId, userId, orgId],
    );
    const job = await pools.migrator.query(
      'SELECT status FROM app.personal_export_jobs WHERE id=$1',
      [exportId],
    );
    expect(job.rows[0]?.status).toBe('queued');
    await expect(
      pools.migrator.query(
        `INSERT INTO app.personal_export_jobs (id,user_id,storage_org_id) VALUES ($1,$2,$3)`,
        [randomUUID(), userId, orgId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  } finally {
    await pools.close();
  }
});
