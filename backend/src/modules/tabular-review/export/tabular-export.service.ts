import { Injectable } from '@nestjs/common';
import {
  TenantDatabase,
  requireSession,
  type TenantSession,
} from '../../../infrastructure/db/index.js';
import { IdentityError } from '../../identity-access/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../../infrastructure/storage/index.js';
import type { TenantRequestContext } from '../../identity-access/index.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const gone = () => new IdentityError('NOT_FOUND', 410);
import {
  AuditRepository,
  OutboxRepository,
} from '../../../infrastructure/db/index.js';
import { TabularReviewAccessService } from '../tabular-review-access.service.js';

const EXPORT_EXPIRY_MS = 24 * 60 * 60 * 1000;

export interface TabularExportStatus {
  readonly id: string;
  readonly reviewId: string;
  readonly status: 'queued' | 'running' | 'ready' | 'failed' | 'expired';
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly expiresAt: string | null;
}

@Injectable()
export class TabularExportService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly access: TabularReviewAccessService,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly outbox = new OutboxRepository(),
  ) {}

  /** Requests an export: read-capability-gated, inserts the queued row and
   * enqueues exactly one document-worker job in the same transaction. */
  async requestExport(
    ctx: TenantRequestContext,
    reviewId: string,
  ): Promise<TabularExportStatus> {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      const { client } = requireSession(tx);
      const id = crypto.randomUUID();
      const inserted = await client.query<{
        id: string;
        status: TabularExportStatus['status'];
        created_at: Date;
      }>(
        `INSERT INTO app.tabular_exports (org_id,review_id,id,requested_by_user_id)
         VALUES ($1,$2,$3,$4) RETURNING id,status,created_at`,
        [ctx.orgId, reviewId, id, ctx.userId],
      );
      await this.outbox.append(
        tx,
        {
          type: 'tabular.export.v1',
          ctx: { orgId: ctx.orgId, userId: ctx.userId },
          payload: { reviewId, exportId: id },
        },
        { queue: 'document', priority: 5 },
      );
      await new AuditRepository().append(tx, {
        version: 1,
        eventId: crypto.randomUUID(),
        type: 'tabular.review_action.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'success',
        actorUserId: ctx.userId,
        orgId: ctx.orgId,
        metadata: { action: 'export_request', reviewId, exportId: id },
      });
      const row = inserted.rows[0]!;
      return {
        id: row.id,
        reviewId,
        status: row.status,
        requestedAt: row.created_at.toISOString(),
        completedAt: null,
        expiresAt: null,
      };
    });
  }

  async exportStatus(
    ctx: TenantRequestContext,
    reviewId: string,
    exportId: string,
  ): Promise<TabularExportStatus> {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      const row = await exportRow(tx, reviewId, exportId);
      if (!row) throw notFound();
      return {
        id: row.id,
        reviewId,
        status: effectiveStatus(row),
        requestedAt: row.created_at.toISOString(),
        completedAt: row.completed_at?.toISOString() ?? null,
        expiresAt: row.expires_at?.toISOString() ?? null,
      };
    });
  }

  /** Authenticated download: read capability, ready status, unexpired. The
   * bytes are decrypted inside the request transaction and never logged;
   * expiry produces a uniform 410 rather than object-store metadata. */
  async downloadExport(
    ctx: TenantRequestContext,
    reviewId: string,
    exportId: string,
  ): Promise<Uint8Array> {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      const row = await exportRow(tx, reviewId, exportId);
      if (!row) throw notFound();
      if (effectiveStatus(row) === 'expired') throw gone();
      if (effectiveStatus(row) !== 'ready' || !row.object_key)
        throw conflict_();
      await new AuditRepository().append(tx, {
        version: 1,
        eventId: crypto.randomUUID(),
        type: 'tabular.review_action.v1',
        occurredAt: new Date().toISOString(),
        outcome: 'success',
        actorUserId: ctx.userId,
        orgId: ctx.orgId,
        metadata: { action: 'export_download', reviewId, exportId },
      });
      const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
      return this.encrypted.readActive({
        key: row.object_key,
        orgId: ctx.orgId,
        objectId: exportId,
        dekId: dek.dekId,
        dek: dek.dek,
      });
    });
  }
}

const conflict_ = () => new IdentityError('CONFLICT', 409);

function effectiveStatus(row: {
  status: TabularExportStatus['status'];
  expires_at: Date | null;
}): TabularExportStatus['status'] {
  if (
    row.status === 'ready' &&
    row.expires_at !== null &&
    row.expires_at.getTime() <= Date.now()
  )
    return 'expired';
  return row.status;
}

export async function exportRow(
  tx: TenantSession,
  reviewId: string,
  exportId: string,
): Promise<{
  id: string;
  status: TabularExportStatus['status'];
  object_key: string | null;
  error_code: string | null;
  created_at: Date;
  completed_at: Date | null;
  expires_at: Date | null;
} | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    id: string;
    status: TabularExportStatus['status'];
    object_key: string | null;
    error_code: string | null;
    created_at: Date;
    completed_at: Date | null;
    expires_at: Date | null;
  }>(
    `SELECT id,status,object_key,error_code,created_at,completed_at,expires_at FROM app.tabular_exports
     WHERE org_id=$1 AND review_id=$2 AND id=$3`,
    [ctx.orgId, reviewId, exportId],
  );
  return result.rows[0] ?? null;
}

/** Marks an export ready with the object identity and a 24h expiry — the
 * download path treats elapsed expiry as gone. Worker-only helper. */
export async function markExportReady(
  tx: TenantSession,
  reviewId: string,
  exportId: string,
  objectKey: string,
): Promise<void> {
  const { client, ctx } = requireSession(tx);
  await client.query(
    `UPDATE app.tabular_exports SET status='ready', object_key=$4,
       completed_at=clock_timestamp(), expires_at=clock_timestamp()+$5::interval,
       updated_at=clock_timestamp()
     WHERE org_id=$1 AND review_id=$2 AND id=$3 AND status IN ('queued','running')`,
    [
      ctx.orgId,
      reviewId,
      exportId,
      objectKey,
      `${EXPORT_EXPIRY_MS} milliseconds`,
    ],
  );
}

export async function markExportFailed(
  tx: TenantSession,
  reviewId: string,
  exportId: string,
  errorCode: string,
): Promise<void> {
  const { client, ctx } = requireSession(tx);
  await client.query(
    `UPDATE app.tabular_exports SET status='failed', error_code=$4,
       updated_at=clock_timestamp()
     WHERE org_id=$1 AND review_id=$2 AND id=$3 AND status IN ('queued','running')`,
    [ctx.orgId, reviewId, exportId, errorCode.slice(0, 120)],
  );
}

/** Sweeps elapsed ready exports to the terminal expired status; retention
 * cleanup of object bytes happens in the lifecycle lane. */
export async function sweepExpiredExports(tx: TenantSession): Promise<number> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query(
    `UPDATE app.tabular_exports SET status='expired', updated_at=clock_timestamp()
     WHERE org_id=$1 AND status='ready' AND expires_at IS NOT NULL
       AND expires_at <= clock_timestamp()`,
    [ctx.orgId],
  );
  return result.rowCount ?? 0;
}
