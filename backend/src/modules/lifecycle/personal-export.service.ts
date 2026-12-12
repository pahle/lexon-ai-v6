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
import { IdentityError } from '../identity-access/index.js';

type Ctx = { orgId: string; userId: string; role: string };
const SERVICE_ORG = '00000000-0000-4000-8000-000000000000';

@Injectable()
export class PersonalExportService {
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
      return { id, status: 'queued' as const };
    });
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
