import { randomUUID } from 'node:crypto';
import {
  requireSession,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { IdentityError } from '../identity-access/index.js';

export type LifecycleDeletionBasis =
  | 'document_delete'
  | 'project_cascade'
  | 'chat_delete'
  | 'workflow_delete'
  | 'project_delete'
  | 'account_delete'
  | 'organization_delete'
  | 'retention_sweep'
  | 'ai_results_retention'
  | 'review_delete';
export type LifecycleResourceType =
  | 'document'
  | 'chat'
  | 'workflow'
  | 'project'
  | 'account'
  | 'organization'
  | 'ai_run_artifacts'
  | 'tabular_review';
export interface LifecycleDeleteInput {
  readonly documentId: string;
  readonly basis: Extract<
    LifecycleDeletionBasis,
    'document_delete' | 'project_cascade'
  >;
  readonly idempotencyKey?: string;
}
export interface LifecycleDeleteResult {
  readonly status: 'admitted' | 'duplicate';
  readonly workId: string;
}
interface LifecycleResourceHandler {
  readonly resourceType: LifecycleResourceType;
  markDeleted(
    tx: TenantSession,
    resourceId: string,
  ): Promise<'deleted' | 'not_found' | 'forbidden'>;
}

function hasSqlState(error: unknown, code: string): boolean {
  const seen = new Set<unknown>();
  let current = error;
  for (
    let depth = 0;
    depth < 6 && current && typeof current === 'object' && !seen.has(current);
    depth += 1
  ) {
    seen.add(current);
    if ((current as { code?: unknown }).code === code) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export function legalHoldConflict(error: unknown): IdentityError | null {
  return hasSqlState(error, 'LGLH1')
    ? new IdentityError('LEGAL_HOLD_ACTIVE', 409)
    : null;
}

/** Registry seam for coordinated lifecycle deletion. Task 4 wires documents;
 * later convergence tasks register chat/workflow/project handlers behind the
 * same admission/idempotency transaction rather than creating parallel lanes. */
export class LifecycleResourceRegistry {
  readonly #handlers = new Map<
    LifecycleResourceType,
    LifecycleResourceHandler
  >();
  register(handler: LifecycleResourceHandler): void {
    if (this.#handlers.has(handler.resourceType))
      throw new Error('Duplicate lifecycle resource handler');
    this.#handlers.set(handler.resourceType, handler);
  }
  handler(resourceType: LifecycleResourceType): LifecycleResourceHandler {
    const handler = this.#handlers.get(resourceType);
    if (!handler) throw new Error('Lifecycle resource handler missing');
    return handler;
  }
}

function documentHandler(): LifecycleResourceHandler {
  return {
    resourceType: 'document',
    async markDeleted(tx, resourceId) {
      const { client, ctx } = requireSession(tx);
      if (!ctx.userId) return 'not_found';
      const result = await client.query<{ deleted: string }>(
        'SELECT ops.document_mark_deleted($1,$2,$3) AS deleted',
        [ctx.orgId, ctx.userId, resourceId],
      );
      const outcome = result.rows[0]?.deleted;
      return outcome === 'deleted' || outcome === 'forbidden'
        ? outcome
        : 'not_found';
    },
  };
}

export function defaultLifecycleRegistry(): LifecycleResourceRegistry {
  const registry = new LifecycleResourceRegistry();
  registry.register(documentHandler());
  return registry;
}

/** Transactional deletion admission. The lifecycle work row is written before
 * the resource handler runs; a legal-hold or permission failure therefore
 * rolls the admission row back with the tombstone, while a committed duplicate
 * key suppresses any second handler invocation and any second ledger row. */
export class LifecycleDeletionService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly registry = defaultLifecycleRegistry(),
  ) {}

  async deleteDocument(
    ctx: { orgId: string; userId: string },
    input: LifecycleDeleteInput,
  ): Promise<LifecycleDeleteResult> {
    const idempotencyKey =
      input.idempotencyKey ?? `${input.basis}:document:${input.documentId}`;
    if (idempotencyKey.length < 1 || Buffer.byteLength(idempotencyKey) > 255)
      throw new IdentityError('VALIDATION_ERROR', 400);
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const workId = randomUUID();
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO app.lifecycle_deletion_work
          (org_id,id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
         VALUES ($1,$2,'document',$3,$4,$5,$6,'running',clock_timestamp())
         ON CONFLICT (org_id,idempotency_key) DO NOTHING RETURNING id`,
        [
          ctx.orgId,
          workId,
          input.documentId,
          input.basis,
          ctx.userId,
          idempotencyKey,
        ],
      );
      if (inserted.rows.length === 0) {
        const existing = await client.query<{ id: string }>(
          `SELECT id FROM app.lifecycle_deletion_work
           WHERE org_id=$1 AND idempotency_key=$2`,
          [ctx.orgId, idempotencyKey],
        );
        const existingId = existing.rows[0]?.id;
        if (!existingId)
          throw new Error('Lifecycle deletion admission missing');
        return { status: 'duplicate' as const, workId: existingId };
      }
      try {
        const outcome = await this.registry
          .handler('document')
          .markDeleted(tx, input.documentId);
        if (outcome === 'forbidden')
          throw new IdentityError('ORG_FORBIDDEN', 403);
        if (outcome !== 'deleted') throw new IdentityError('NOT_FOUND', 404);
      } catch (error) {
        throw legalHoldConflict(error) ?? error;
      }
      return { status: 'admitted' as const, workId };
    });
  }
}
