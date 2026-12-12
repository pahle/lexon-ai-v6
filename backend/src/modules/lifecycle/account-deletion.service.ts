import { randomUUID } from 'node:crypto';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { IdentityError } from '../identity-access/index.js';

export class AccountDeletionService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix = 'lexon',
  ) {}

  async delete(
    ctx: { orgId: string; userId: string; role: string },
    input: { confirmIrreversible: boolean },
  ): Promise<{ id: string; status: 'queued' }> {
    if (input.confirmIrreversible !== true)
      throw new IdentityError('VALIDATION_ERROR', 400);
    await this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const soleOwner = await client.query<{ present: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM auth.member m
           JOIN auth.organization o ON o.id=m.organization_id
           WHERE m.user_id=$1 AND m.role='owner' AND o.kind='team' AND o.state='active'
             AND NOT EXISTS(
               SELECT 1 FROM auth.member other
               WHERE other.organization_id=m.organization_id AND other.role='owner'
                 AND other.user_id<>$1
             )
         ) AS present`,
        [ctx.userId],
      );
      if (soleOwner.rows[0]?.present)
        throw new IdentityError('ACCOUNT_SOLE_TEAM_OWNER', 409);
    });
    const deletionId = randomUUID();
    try {
      await this.database.withTenant({ orgId: ctx.orgId }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query('SELECT ops.account_deletion_request($1,$2)', [
          deletionId,
          ctx.userId,
        ]);
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505')
        throw new IdentityError('CONFLICT', 409);
      throw error;
    }
    return { id: deletionId, status: 'queued' };
  }

  async status(ctx: {
    orgId: string;
    userId: string;
    role: string;
  }): Promise<import('@lexon/contracts').AccountDeletionStatusResponse> {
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
         FROM app.account_deletion_jobs WHERE user_id=$1
         ORDER BY created_at DESC,id DESC LIMIT 1`,
        [ctx.userId],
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
        const result = await client.query<{ id: string; user_id: string }>(
          'SELECT * FROM ops.account_deletion_claim_next($1)',
          [now],
        );
        return result.rows[0] ?? null;
      },
    );
    if (!claimed) return false;
    try {
      await this.database.withTenant(
        { orgId: '00000000-0000-4000-8000-000000000000' },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query('SELECT ops.account_deletion_begin($1,$2,$3)', [
            claimed.user_id,
            now,
            this.queuePrefix,
          ]);
          await client.query('SELECT ops.account_deletion_set_error($1,NULL)', [
            claimed.id,
          ]);
          const finished = await client.query<{ finished: boolean }>(
            'SELECT ops.account_deletion_finalize($1,$2,$3) AS finished',
            [claimed.id, claimed.user_id, now],
          );
          return finished.rows[0]?.finished === true;
        },
      );
    } catch (error) {
      const errorCode =
        (error as { code?: string }).code === 'LGLH1'
          ? 'legal_hold_active'
          : (error as { code?: string }).code === 'SLO01'
            ? 'sole_team_owner'
            : 'account_deletion_internal';
      await this.database.withTenant(
        { orgId: '00000000-0000-4000-8000-000000000000' },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query('SELECT ops.account_deletion_set_error($1,$2)', [
            claimed.id,
            errorCode,
          ]);
          await client.query(
            'SELECT ops.lifecycle_deletion_failed_audit($1,NULL,$2,$3)',
            [claimed.id, errorCode, new Date()],
          );
        },
      );
    }
    return true;
  }
}
