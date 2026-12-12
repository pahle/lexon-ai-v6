import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { strToU8, zipSync } from 'fflate';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import { IdentityError } from '../identity-access/index.js';

type Ctx = { orgId: string; userId: string; role: string };
const SERVICE_ORG = '00000000-0000-4000-8000-000000000000';

@Injectable()
export class PersonalExportService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
  ) {}

  async request(ctx: Ctx): Promise<{ id: string; status: 'queued' }> {
    const id = randomUUID();
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      try {
        await client.query(
          `INSERT INTO app.personal_export_jobs(id,user_id,storage_org_id)
           VALUES($1,$2,$3)`,
          [id, ctx.userId, ctx.orgId],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new IdentityError('EXPORT_ACTIVE', 409);
        throw error;
      }
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'personal_export.requested.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: { exportId: id },
      });
      return { id, status: 'queued' as const };
    });
  }

  async download(
    ctx: Ctx,
    exportId: string,
  ): Promise<{ filename: string; bytes: Uint8Array }> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{
        id: string;
        storage_org_id: string;
        status: string;
        object_key: string | null;
        expires_at: Date | null;
      }>('SELECT * FROM app.personal_export_jobs WHERE id=$1', [exportId]);
      const row = result.rows[0];
      if (
        !row ||
        row.status !== 'completed' ||
        !row.object_key ||
        !row.expires_at ||
        row.expires_at <= new Date()
      )
        throw new IdentityError('NOT_FOUND', 404);
      const key = await this.keys.getOrCreateDek(tx, row.storage_org_id);
      const bytes = await this.encrypted.readActive({
        key: row.object_key,
        orgId: row.storage_org_id,
        objectId: row.id,
        dekId: key.dekId,
        dek: key.dek,
      });
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'personal_export.downloaded.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: { exportId: row.id, byteCount: bytes.length },
      });
      return { filename: `personal-export-${row.id}.zip`, bytes };
    });
  }

  /** Expiry deletes ciphertext first and only then converges the job row. */
  async expireDue(now = new Date()): Promise<number> {
    const expired = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{
          id: string;
          user_id: string;
          storage_org_id: string;
          object_key: string;
        }>('SELECT * FROM ops.personal_export_expired($1)', [now]);
        return rows.rows;
      },
    );
    let count = 0;
    for (const row of expired) {
      try {
        await this.storage.delete(row.object_key);
      } catch {
        // Missing ciphertext is already converged.
      }
      await this.database.withTenant(
        { orgId: row.storage_org_id, userId: row.user_id },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.personal_export_jobs SET status='expired',object_key=NULL
             WHERE id=$1 AND status='completed' AND expires_at<=$2`,
            [row.id, now],
          );
        },
      );
      count += 1;
    }
    return count;
  }

  /** Processes at most one export. Data collection is service-lane, while the
   * storage tenant boundary and completion write are recomputed in the
   * requester's active organization context. */
  async processNext(now = new Date()): Promise<boolean> {
    const claimed = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query<{
          id: string;
          user_id: string;
          storage_org_id: string;
        }>('SELECT * FROM ops.personal_export_claim_next($1)', [now]);
        return result.rows[0] ?? null;
      },
    );
    if (!claimed) return false;
    try {
      const profile = await this.database.withTenant(
        { orgId: SERVICE_ORG },
        async (tx) => {
          const { client } = requireSession(tx);
          const result = await client.query<{ profile: unknown }>(
            'SELECT ops.personal_export_profile($1) AS profile',
            [claimed.user_id],
          );
          return result.rows[0]?.profile ?? null;
        },
      );
      const files: Record<string, Uint8Array> = {
        'README.txt': strToU8(
          'This archive contains personal data owned by the requesting user. Downloads expire 15 minutes after completion.\n',
        ),
        'profile.json': strToU8(JSON.stringify(profile, null, 2)),
      };
      const manifest = {
        version: 1,
        fileCount: Object.keys(files).length + 1,
        generatedAt: now.toISOString(),
        excludes: [
          'key material',
          'password hashes',
          'sessions and tokens',
          'foreign organization content',
        ],
      };
      files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
      const archive = zipSync(files, { level: 0 });
      const objectKey = `personal-exports/${claimed.user_id}/${claimed.id}.zip`;
      await this.database.withTenant(
        { orgId: claimed.storage_org_id, userId: claimed.user_id },
        async (tx) => {
          const key = await this.keys.getOrCreateDek(
            tx,
            claimed.storage_org_id,
          );
          await this.encrypted.writeActive({
            key: objectKey,
            orgId: claimed.storage_org_id,
            objectId: claimed.id,
            plaintextLength: archive.length,
            plaintext: archive,
            dekId: key.dekId,
            dek: key.dek,
          });
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.personal_export_jobs
             SET status='completed',object_key=$2,file_count=$3,byte_count=$4,
               completed_at=$5::timestamptz,expires_at=$5::timestamptz+interval '15 minutes'
             WHERE id=$1 AND status='running'`,
            [
              claimed.id,
              objectKey,
              Object.keys(files).length,
              archive.length,
              now,
            ],
          );
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: now.toISOString(),
            type: 'personal_export.completed.v1',
            outcome: 'success',
            orgId: claimed.storage_org_id,
            metadata: {
              exportId: claimed.id,
              fileCount: Object.keys(files).length,
              byteCount: archive.length,
            },
          });
        },
      );
      return true;
    } catch (error) {
      await this.database
        .withTenant(
          { orgId: claimed.storage_org_id, userId: claimed.user_id },
          async (tx) => {
            const { client } = requireSession(tx);
            await client.query(
              `UPDATE app.personal_export_jobs SET status='failed',error_code='export_failed'
             WHERE id=$1 AND status='running'`,
              [claimed.id],
            );
          },
        )
        .catch(() => undefined);
      throw error;
    }
  }
}
