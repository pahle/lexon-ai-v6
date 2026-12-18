import { requireSession, type TenantSession } from './tenant-session.js';

export type LifecycleAdmissionResource =
  | 'document'
  | 'chat'
  | 'workflow'
  | 'project'
  | 'account'
  | 'organization'
  | 'ai_run_artifacts'
  | 'skill'
  | 'tabular_review';
export type LifecycleAdmissionBasis =
  | 'document_delete'
  | 'project_cascade'
  | 'chat_delete'
  | 'workflow_delete'
  | 'project_delete'
  | 'account_delete'
  | 'organization_delete'
  | 'retention_sweep'
  | 'ai_results_retention'
  | 'skill_delete'
  | 'review_delete';

/** Shared transactional admission primitive for every lifecycle deletion
 * lane. The unique idempotency key is the convergence point: duplicate
 * admissions never reach a second handler invocation or a second ledger row. */
export async function admitLifecycleDeletion(
  tx: TenantSession,
  input: {
    resourceType: LifecycleAdmissionResource;
    resourceId: string;
    basis: LifecycleAdmissionBasis;
    idempotencyKey: string;
  },
): Promise<string | null> {
  const { client, ctx } = requireSession(tx);
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
     VALUES($1,$2,$3,$4,$5,$6,'running',clock_timestamp())
     ON CONFLICT (org_id,idempotency_key) DO NOTHING RETURNING id`,
    [
      ctx.orgId,
      input.resourceType,
      input.resourceId,
      input.basis,
      ctx.userId ?? null,
      input.idempotencyKey,
    ],
  );
  return inserted.rows[0]?.id ?? null;
}

export async function appendLifecycleLedgerV2(
  tx: TenantSession,
  input: {
    resourceType: LifecycleAdmissionResource;
    resourceId: string;
    basis: LifecycleAdmissionBasis;
    objectKeys?: readonly string[];
    streamKeys?: readonly string[];
    cacheKeys?: readonly string[];
  },
): Promise<void> {
  const { client, ctx } = requireSession(tx);
  if (!ctx.userId) throw new Error('Lifecycle ledger actor missing');
  await client.query(
    'SELECT ops.lifecycle_ledger_append_v2($1,$2,$3,$4,$5,$6,$7,$8)',
    [
      ctx.orgId,
      ctx.userId,
      input.resourceType,
      input.resourceId,
      input.basis,
      JSON.stringify(input.objectKeys ?? []),
      JSON.stringify(input.streamKeys ?? []),
      JSON.stringify(input.cacheKeys ?? []),
    ],
  );
}
