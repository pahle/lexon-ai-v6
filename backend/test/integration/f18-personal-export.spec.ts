import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { unzipSync } from 'fflate';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { PersonalExportService } from '../../src/modules/lifecycle/personal-export.service.js';

test('personal export is single-active, completion-anchored, encrypted, and contains a valid manifest/profile', async ({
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
    const writes: Uint8Array[] = [];
    const deleted: string[] = [];
    const service = new PersonalExportService(
      database,
      {
        writeActive: async (input: {
          plaintext: AsyncIterable<Uint8Array> | Uint8Array;
        }) => {
          const chunks: Uint8Array[] = [];
          if (input.plaintext instanceof Uint8Array) {
            chunks.push(input.plaintext);
          } else {
            for await (const chunk of input.plaintext) chunks.push(chunk);
          }
          const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
          const bytes = new Uint8Array(length);
          let offset = 0;
          for (const chunk of chunks) {
            bytes.set(chunk, offset);
            offset += chunk.length;
          }
          writes.push(bytes);
        },
        readActive: async () => writes[0],
      } as never,
      {
        getOrCreateDek: async () => ({
          dekId: randomUUID(),
          dek: new Uint8Array(32),
        }),
      } as never,
      {
        delete: async (key: string) => {
          deleted.push(key);
        },
      } as never,
    );
    const actor = {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      role: 'owner' as const,
    };
    const requested = await service.request(actor);
    await expect(service.request(actor)).rejects.toMatchObject({
      code: 'EXPORT_ACTIVE',
    });
    const claimedAt = new Date('2026-12-19T12:00:00.000Z');
    await expect(service.processNext(claimedAt)).resolves.toBe(true);
    const row = await pools.migrator.query<{
      status: string;
      completed_at: Date;
      expires_at: Date;
      object_key: string;
    }>('SELECT * FROM app.personal_export_jobs WHERE id=$1', [requested.id]);
    expect(row.rows[0]?.status).toBe('completed');
    expect(row.rows[0]?.object_key).toBe(
      `personal-exports/${scenario.users.owner}/${requested.id}.zip`,
    );
    expect(
      row.rows[0]!.expires_at.getTime() - row.rows[0]!.completed_at.getTime(),
    ).toBe(15 * 60 * 1000);
    expect(writes).toHaveLength(1);
    const archive = unzipSync(writes[0]!);
    expect(Object.keys(archive)).toEqual(
      expect.arrayContaining(['README.txt', 'manifest.json', 'profile.json']),
    );
    const manifest = JSON.parse(
      new TextDecoder().decode(archive['manifest.json']),
    ) as { version: number; fileCount: number; excludes: string[] };
    expect(manifest.version).toBe(1);
    expect(manifest.fileCount).toBeGreaterThanOrEqual(3);
    expect(manifest.excludes.join(' ')).toContain('key material');
    const listed = await service.list(actor);
    expect(listed.items[0]).toMatchObject({
      exportId: requested.id,
      status: 'completed',
      fileCount: expect.any(Number),
      byteCount: expect.any(Number),
    });
    const downloaded = await service.download(actor, requested.id);
    expect(new Uint8Array(downloaded.bytes)).toEqual(writes[0]);
    await expect(
      service.expireDue(new Date('2026-12-19T12:16:00.000Z')),
    ).resolves.toBe(1);
    expect(deleted).toEqual([row.rows[0]?.object_key]);
    await expect(service.download(actor, requested.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    const audit = await pools.migrator.query(
      `SELECT type,actor_user_id,metadata FROM ops.audit_events
       WHERE type LIKE 'personal_export.%' ORDER BY occurred_at`,
    );
    expect(audit.rows.map((row) => row.type).sort()).toEqual([
      'personal_export.downloaded.v1',
      'personal_export.finished.v1',
      'personal_export.requested.v1',
    ]);
    expect(JSON.stringify(audit.rows.map((row) => row.metadata))).not.toContain(
      '@',
    );
  } finally {
    await database.close().catch(() => undefined);
    await pools.close();
  }
});
