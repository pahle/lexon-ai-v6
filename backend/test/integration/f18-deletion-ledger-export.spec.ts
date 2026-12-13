import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  exportDeletionLedger,
  replayDeletionLedger,
} from '../../src/infrastructure/db/index.js';
import { parseDeletionLedgerJsonl } from '@lexon/contracts';

test('exports mixed v1/v2 ledger rows in order and replays them idempotently', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const dir = await mkdtemp(join(tmpdir(), 'f18-ledger-'));
  try {
    const orgId = randomUUID();
    const actor = randomUUID();
    const v1 = { id: randomUUID(), resourceId: randomUUID() };
    const v2 = { id: randomUUID(), resourceId: randomUUID() };
    await pools.migrator.query(
      `INSERT INTO ops.deletion_ledger
        (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
       VALUES
        ($1,$2,1,'document',$3,$3,jsonb_build_array($4::uuid),'["doc/object"]'::jsonb,'[]','[]',$5,'document_delete',clock_timestamp()-interval '1 minute'),
        ($1,$6,2,'chat',$7,NULL,'[]','["chat/object"]'::jsonb,'["stream:chat"]'::jsonb,'["cache:chat"]'::jsonb,$5,'chat_delete',clock_timestamp())`,
      [orgId, v1.id, v1.resourceId, randomUUID(), actor, v2.id, v2.resourceId],
    );
    const output = join(dir, 'ledger.jsonl');
    const exported = await exportDeletionLedger({
      migratorUrl: services.migratorUrl,
      outputPath: output,
    });
    expect(exported.count).toBeGreaterThanOrEqual(2);
    expect((await stat(output)).mode & 0o777).toBe(0o600);
    const entries = parseDeletionLedgerJsonl(await readFile(output, 'utf8'));
    const pair = entries.filter((entry) => entry.orgId === orgId);
    expect(pair.map((entry) => entry.schemaVersion)).toEqual([1, 2]);
    expect(pair[0]).toMatchObject({
      resourceType: 'document',
      objectKeys: ['doc/object'],
    });
    expect(pair[1]).toMatchObject({
      resourceType: 'chat',
      objectKeys: ['chat/object'],
      streamKeys: ['stream:chat'],
      cacheKeys: ['cache:chat'],
    });
    const storage = {
      objectExists: async () => false,
      deleteObject: async () => undefined,
    };
    const keyspace = {
      keyExists: async () => false,
      deleteKey: async () => undefined,
    };
    const jsonl = await readFile(output, 'utf8');
    const first = await replayDeletionLedger({
      migratorUrl: services.migratorUrl,
      storage,
      keyspace,
      jsonl,
    });
    const second = await replayDeletionLedger({
      migratorUrl: services.migratorUrl,
      storage,
      keyspace,
      jsonl,
    });
    expect(first.entriesProcessed).toBe(entries.length);
    expect(second.entriesProcessed).toBe(entries.length);
    expect(second.ledgerRowsRestored).toBe(0);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await pools.close();
  }
});
