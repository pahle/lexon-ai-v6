import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  RetentionPolicyInputSchema,
  RetentionWarningsResponseSchema,
  type RetentionPolicyInput,
  type RetentionWarningsResponse,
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
  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix = 'lexon',
  ) {}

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

  async warnings(ctx: Ctx): Promise<RetentionWarningsResponse> {
    if (ctx.role !== 'owner' && ctx.role !== 'admin')
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const batches = await client.query<{
        id: string;
        status: string;
        warned_at: Date;
        delete_after: Date;
        item_count: number;
        held_count: number;
        failed_count: number;
      }>(
        `SELECT id,status,warned_at,delete_after,item_count,held_count,failed_count
         FROM app.retention_warning_batches WHERE org_id=$1 AND status='open'
         ORDER BY warned_at,id`,
        [ctx.orgId],
      );
      const items = await client.query<{
        id: string;
        batch_id: string;
        resource_type: string;
        resource_id: string;
        status: string;
        delete_after: Date;
        title: string | null;
        held_legal_hold_id: string | null;
        failure_code: string | null;
        document_project_id: string | null;
        document_version_count: number | null;
      }>(
        `SELECT i.id,i.batch_id,i.resource_type,i.resource_id,i.status,i.delete_after,
          CASE
            WHEN i.resource_type='document' THEN (
              SELECT d.display_name FROM app.documents d
              WHERE d.org_id=i.org_id AND d.id=i.resource_id
                AND (d.uploaded_by_user_id=$2 OR ops.lexon_project_access(i.org_id,d.project_id,$2)<>'none')
              LIMIT 1)
            WHEN i.resource_type='chat' THEN (
              SELECT c.title FROM app.chats c
              WHERE c.org_id=i.org_id AND c.id=i.resource_id AND c.owner_user_id=$2
              LIMIT 1)
            ELSE NULL
          END AS title,
          CASE
            WHEN i.resource_type='document' THEN (
              SELECT d.project_id FROM app.documents d
              WHERE d.org_id=i.org_id AND d.id=i.resource_id
                AND (d.uploaded_by_user_id=$2 OR ops.lexon_project_access(i.org_id,d.project_id,$2)<>'none')
              LIMIT 1)
            ELSE NULL
          END AS document_project_id,
          CASE
            WHEN i.resource_type='document' THEN (
              SELECT d.version_count FROM app.documents d
              WHERE d.org_id=i.org_id AND d.id=i.resource_id
                AND (d.uploaded_by_user_id=$2 OR ops.lexon_project_access(i.org_id,d.project_id,$2)<>'none')
              LIMIT 1)
            ELSE NULL
          END AS document_version_count,
          i.held_legal_hold_id,i.failure_code
         FROM app.retention_warning_items i
         JOIN app.retention_warning_batches b ON b.org_id=i.org_id AND b.id=i.batch_id
         WHERE i.org_id=$1 AND b.status='open'
         ORDER BY i.delete_after,i.resource_type,i.resource_id`,
        [ctx.orgId, ctx.userId],
      );
      return RetentionWarningsResponseSchema.parse({
        batches: batches.rows.map((batch) => ({
          id: batch.id,
          status: batch.status,
          warnedAt: batch.warned_at.toISOString(),
          deleteAfter: batch.delete_after.toISOString(),
          itemCount: batch.item_count,
          heldCount: batch.held_count,
          failedCount: batch.failed_count,
          items: items.rows
            .filter((item) => item.batch_id === batch.id)
            .map((item) => ({
              id: item.id,
              batchId: item.batch_id,
              resourceType: item.resource_type,
              resourceId: item.resource_id,
              status: item.status,
              deleteAfter: item.delete_after.toISOString(),
              title: item.title,
              heldLegalHoldId: item.held_legal_hold_id,
              failureCode: item.failure_code,
              documentProjectId: item.document_project_id,
              documentVersionCount: item.document_version_count,
            })),
        })),
      });
    });
  }

  async retryFailed(ctx: Ctx): Promise<{ retriedCount: number }> {
    if (ctx.role !== 'owner' && ctx.role !== 'admin')
      throw new IdentityError('ORG_FORBIDDEN', 403);
    const now = new Date();
    const retriedCount = await this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{ id: string }>(
        `UPDATE app.retention_warning_items i
         SET status='pending',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp()
         FROM app.retention_warning_batches b
         WHERE b.org_id=i.org_id AND b.id=i.batch_id
           AND i.org_id=$1 AND i.status='failed' AND i.delete_after<=$2
           AND b.status='open'
         RETURNING i.id`,
        [ctx.orgId, now],
      );
      return result.rowCount ?? 0;
    });
    if (retriedCount > 0)
      await this.database.withTenant({ orgId: ctx.orgId }, async (tx) => {
        const { client } = requireSession(tx);
        await client.query('SELECT ops.retention_sweep_org($1,$2,$3,$4)', [
          ctx.orgId,
          now,
          this.queuePrefix,
          100,
        ]);
      });
    return { retriedCount };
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
