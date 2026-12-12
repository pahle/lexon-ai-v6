import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  RetentionPolicyInputSchema,
  type RetentionPolicyInput,
} from '@lexon/contracts';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import { IdentityError } from '../identity-access/index.js';

type Ctx = { orgId: string; userId: string; role: string };
const categories = [
  ['conversationsRetentionDays', 'conversations'],
  ['documentsRetentionDays', 'documents'],
  ['aiResultsRetentionDays', 'aiResults'],
] as const;

@Injectable()
export class RetentionPolicyService {
  private readonly audit = new AuditService();
  constructor(private readonly database: TenantDatabase) {}

  async read(ctx: Ctx): Promise<RetentionPolicyInput> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{
        conversations_retention_days: number | null;
        documents_retention_days: number | null;
        ai_results_retention_days: number | null;
      }>(
        `SELECT conversations_retention_days,documents_retention_days,ai_results_retention_days
         FROM app.organization_retention_policies WHERE org_id=$1`,
        [ctx.orgId],
      );
      const row = result.rows[0];
      return {
        conversationsRetentionDays: row?.conversations_retention_days ?? null,
        documentsRetentionDays: row?.documents_retention_days ?? null,
        aiResultsRetentionDays: row?.ai_results_retention_days ?? null,
      };
    });
  }

  async update(
    ctx: Ctx,
    raw: RetentionPolicyInput,
  ): Promise<RetentionPolicyInput> {
    if (ctx.role !== 'owner' && ctx.role !== 'admin')
      throw new IdentityError('ORG_FORBIDDEN', 403);
    const input = RetentionPolicyInputSchema.parse(raw);
    return this.database.withTenant(ctx, async (tx) => {
      const before = await this.readIn(tx, ctx.orgId);
      const { client } = requireSession(tx);
      await client.query(
        `INSERT INTO app.organization_retention_policies
          (org_id,conversations_retention_days,documents_retention_days,ai_results_retention_days,updated_by_user_id)
         VALUES($1,$2,$3,$4,$5)
         ON CONFLICT (org_id) DO UPDATE SET
          conversations_retention_days=$2,documents_retention_days=$3,
          ai_results_retention_days=$4,updated_by_user_id=$5,updated_at=clock_timestamp()`,
        [
          ctx.orgId,
          input.conversationsRetentionDays,
          input.documentsRetentionDays,
          input.aiResultsRetentionDays,
          ctx.userId,
        ],
      );
      for (const [key, category] of categories) {
        if (before[key] === input[key]) continue;
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'retention.policy_changed.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            category,
            action: input[key] === null ? 'cleared' : 'set',
            retentionDays: input[key],
          },
        });
      }
      return input;
    });
  }

  private async readIn(
    tx: Parameters<Parameters<TenantDatabase['withTenant']>[1]>[0],
    orgId: string,
  ): Promise<RetentionPolicyInput> {
    const { client } = requireSession(tx);
    const result = await client.query<{
      conversations_retention_days: number | null;
      documents_retention_days: number | null;
      ai_results_retention_days: number | null;
    }>(
      `SELECT conversations_retention_days,documents_retention_days,ai_results_retention_days
       FROM app.organization_retention_policies WHERE org_id=$1`,
      [orgId],
    );
    const row = result.rows[0];
    return {
      conversationsRetentionDays: row?.conversations_retention_days ?? null,
      documentsRetentionDays: row?.documents_retention_days ?? null,
      aiResultsRetentionDays: row?.ai_results_retention_days ?? null,
    };
  }
}
