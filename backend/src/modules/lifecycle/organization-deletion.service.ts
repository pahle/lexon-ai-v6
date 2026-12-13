import { randomUUID } from 'node:crypto';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import type {
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import type { OrganizationDeletionStatusResponse } from '@lexon/contracts';
import { IdentityError } from '../identity-access/index.js';

/** Organization crypto-shredding lane. The key mutation deliberately requires
 * an ops connection because lexon_app has no UPDATE grant on wrapped keys. */
export class OrganizationDeletionService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly keys: OrganizationKeyProvider,
    private readonly queuePrefix = 'lexon',
    private readonly storage?: Pick<StoragePort, 'delete'>,
  ) {}

  async request(
    ctx: { orgId: string; userId: string; role: string },
    input: { organizationName: string; confirmIrreversible: boolean },
  ): Promise<{ id: string; status: 'queued' }> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const facts = await client.query<{ name: string; role: string }>(
        `SELECT o.name,m.role FROM auth.organization o
         JOIN auth.member m ON m.organization_id=o.id AND m.user_id=$2
         WHERE o.id=$1`,
        [ctx.orgId, ctx.userId],
      );
      const row = facts.rows[0];
      if (!row || row.role !== 'owner')
        throw new IdentityError('ORG_FORBIDDEN', 403);
      if (
        input.organizationName !== row.name ||
        input.confirmIrreversible !== true
      )
        throw new IdentityError('VALIDATION_ERROR', 400);
      const id = randomUUID();
      try {
        await client.query(
          `INSERT INTO app.organization_deletion_jobs(id,org_id,requested_by_user_id)
           VALUES($1,$2,$3)`,
          [id, ctx.orgId, ctx.userId],
        );
      } catch (error) {
        if ((error as { code?: string }).code === '23505')
          throw new IdentityError('CONFLICT', 409);
        throw error;
      }
      return { id, status: 'queued' as const };
    });
  }

  async status(ctx: {
    orgId: string;
    userId: string;
    role: string;
  }): Promise<OrganizationDeletionStatusResponse> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{
        id: string;
        status: 'queued' | 'running' | 'completed' | 'failed';
        error_code: string | null;
        created_at: Date;
        started_at: Date | null;
        completed_at: Date | null;
      }>(
        `SELECT id,status,error_code,created_at,started_at,completed_at
         FROM app.organization_deletion_jobs WHERE org_id=$1
         ORDER BY created_at DESC,id DESC LIMIT 1`,
        [ctx.orgId],
      );
      const row = result.rows[0];
      return {
        job: row
          ? {
              id: row.id,
              status: row.status,
              errorCode: row.error_code,
              createdAt: row.created_at.toISOString(),
              startedAt: row.started_at?.toISOString() ?? null,
              completedAt: row.completed_at?.toISOString() ?? null,
            }
          : null,
      };
    });
  }

  async processNext(now = new Date()): Promise<boolean> {
    const claimed = await this.database.withTenant(
      { orgId: '00000000-0000-4000-8000-000000000000' },
      async (tx) => {
        const { client } = requireSession(tx);
        const result = await client.query<{
          id: string;
          org_id: string;
          requested_by_user_id: string;
        }>('SELECT * FROM ops.organization_deletion_claim_next($1)', [now]);
        return result.rows[0] ?? null;
      },
    );
    if (!claimed) return false;
    try {
      await this.database.withTenant({ orgId: claimed.org_id }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query(
          'SELECT ops.organization_deletion_initialize($1,$2,$3,$4)',
          [claimed.org_id, claimed.requested_by_user_id, now, this.queuePrefix],
        );
        await client.query(
          'SELECT ops.organization_deletion_set_error($1,NULL)',
          [claimed.id],
        );
      });
      const preparation = await this.database.withTenant(
        { orgId: claimed.org_id },
        async (tx) => {
          const { client } = requireSession(tx);
          const ready = await client.query<{ ready: boolean }>(
            'SELECT ops.organization_deletion_cleanup_ready($1) AS ready',
            [claimed.org_id],
          );
          if (ready.rows[0]?.ready !== true)
            return { ready: false, keys: [] as string[] };
          const keys = await client.query<{ object_key: string }>(
            'SELECT * FROM ops.organization_export_object_keys($1)',
            [claimed.org_id],
          );
          return {
            ready: true,
            keys: keys.rows.map((row) => row.object_key),
          };
        },
      );
      if (!preparation.ready) return true;
      if (preparation.keys.length > 0) {
        if (!this.storage)
          throw new Error('organization export object cleanup unavailable');
        for (const key of preparation.keys) await this.storage.delete(key);
      }
      const cleanupReady = await this.database.withTenant(
        { orgId: claimed.org_id },
        async (tx) => {
          const { client } = requireSession(tx);
          const ready = await client.query<{ ready: boolean }>(
            'SELECT ops.organization_deletion_cleanup($1) AS ready',
            [claimed.org_id],
          );
          return ready.rows[0]?.ready === true;
        },
      );
      if (cleanupReady) {
        await this.destroyAndVerifyDek(claimed.org_id);
        await this.database.withTenant(
          { orgId: claimed.org_id },
          async (tx) => {
            const { client } = requireSession(tx);
            await client.query(
              'SELECT ops.organization_deletion_complete($1,$2,$3)',
              [claimed.org_id, claimed.id, now],
            );
          },
        );
      }
    } catch (error) {
      const errorCode =
        (error as { code?: string }).code === 'LGLH1'
          ? 'legal_hold_active'
          : 'organization_deletion_internal';
      await this.database.withTenant({ orgId: claimed.org_id }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query(
          'SELECT ops.organization_deletion_set_error($1,$2)',
          [claimed.id, errorCode],
        );
        await client.query(
          'SELECT ops.lifecycle_deletion_failed_audit($1,$2,$3,$4)',
          [claimed.id, claimed.org_id, errorCode, new Date()],
        );
      });
    }
    return true;
  }

  async destroyAndVerifyDek(orgId: string): Promise<boolean> {
    const destroyed = await this.database.withTenant({ orgId }, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{ destroyed: boolean }>(
        'SELECT ops.organization_deletion_destroy_key($1) AS destroyed',
        [orgId],
      );
      return result.rows[0]?.destroyed === true;
    });
    if (!destroyed) throw new Error('organization_dek_destroy_unverified');
    // Read back through the tenant key path with a non-member probe user: the
    // provider itself must refuse the destroyed row before any unwrap attempt.
    await this.database.withTenant(
      { orgId, userId: randomUUID() },
      async (tx) => {
        await this.keys.getOrCreateDek(tx, orgId).then(
          () => {
            throw new Error('organization_dek_destroy_unverified');
          },
          (error: unknown) => {
            if (
              !(error instanceof Error) ||
              error.message !== 'Organization key material unavailable'
            )
              throw error;
          },
        );
      },
    );
    return true;
  }
}
