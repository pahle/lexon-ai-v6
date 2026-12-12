import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  AuditExportJob,
  AuditExportRequestSchema,
  AuditQuery,
} from '@lexon/contracts';
import { z } from 'zod';
import {
  AuditReadRepository,
  UsageQuotaRepository,
  requireSession,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
  type StoragePort,
} from '../../infrastructure/storage/index.js';
import {
  IdentityError,
  type VerifiedIdentity,
} from '../identity-access/index.js';

import { AuditService } from './audit.service.js';
import { AUDIT_CSV_HEADER, canonicalJson, csvEscape } from './csv.js';

const SERVICE_ORG = '00000000-0000-0000-0000-000000000000';
const FilterSnapshotSchema = z.record(z.string(), z.unknown());
type ExportRequest = z.infer<typeof AuditExportRequestSchema>;

interface JobRow {
  export_id: string;
  scope: 'personal' | 'organization';
  org_id: string | null;
  requester_user_id: string;
  requester_org_id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'expired';
  filter_snapshot: unknown;
  object_key: string | null;
  row_count: number | null;
  byte_count: number | null;
  error_code: string | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  expires_at: Date | null;
}

function mapJob(row: JobRow): AuditExportJob {
  return {
    exportId: row.export_id,
    scope: row.scope,
    orgId: row.org_id,
    status: row.status,
    rowCount: row.row_count,
    byteCount: row.byte_count,
    errorCode: row.error_code,
    createdAt: row.created_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
    expiresAt: row.expires_at?.toISOString() ?? null,
  };
}

@Injectable()
export class AuditExportService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
    private readonly audit = new AuditService(),
    private readonly reads = new AuditReadRepository(),
    private readonly roles = new UsageQuotaRepository(),
  ) {}

  async request(
    actor: VerifiedIdentity,
    input: ExportRequest,
  ): Promise<AuditExportJob> {
    const exportId = randomUUID();
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        if (
          input.scope === 'organization' &&
          !(await this.roles.isOwnerAdmin(tx))
        )
          throw new IdentityError('ORG_FORBIDDEN', 403);
        const { client } = requireSession(tx);
        await client.query(
          `INSERT INTO app.audit_export_jobs
           (export_id,scope,org_id,requester_user_id,requester_org_id,status,filter_snapshot)
           VALUES ($1,$2,$3,$4,$5,'queued',$6)`,
          [
            exportId,
            input.scope,
            input.scope === 'organization' ? actor.activeOrganizationId : null,
            actor.userId,
            actor.activeOrganizationId,
            JSON.stringify(input.filters ?? {}),
          ],
        );
        const filters = input.filters ?? {};
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          type: 'audit.export_requested.v1',
          occurredAt: new Date().toISOString(),
          outcome: 'success',
          orgId: actor.activeOrganizationId,
          actorUserId: actor.userId,
          metadata: {
            exportId,
            scope: input.scope,
            filterKinds: Object.keys(filters)
              .filter((key) =>
                [
                  'type',
                  'category',
                  'outcome',
                  'from',
                  'to',
                  'actorUserId',
                ].includes(key),
              )
              .map((key) => (key === 'actorUserId' ? 'actor' : key)) as never,
            actorFilter: Boolean(filters.actorUserId),
            rowLimitVersion: 1,
          },
        });
        const row = await this.jobWithin(tx, exportId);
        return mapJob(row);
      },
    );
  }

  async list(
    actor: VerifiedIdentity,
  ): Promise<{ items: AuditExportJob[]; pageInfo: { nextCursor: null } }> {
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<JobRow>(
          `SELECT * FROM app.audit_export_jobs
           ORDER BY created_at DESC,export_id DESC LIMIT 100`,
        );
        return {
          items: rows.rows.map(mapJob),
          pageInfo: { nextCursor: null },
        };
      },
    );
  }

  async download(
    actor: VerifiedIdentity,
    exportId: string,
  ): Promise<{ filename: string; bytes: Uint8Array }> {
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        const row = await this.jobWithin(tx, exportId).catch(() => {
          throw new IdentityError('NOT_FOUND', 404);
        });
        if (
          row.scope === 'organization' &&
          !(await this.roles.isOwnerAdmin(tx))
        )
          throw new IdentityError('ORG_FORBIDDEN', 403);
        if (
          row.status !== 'completed' ||
          !row.object_key ||
          !row.expires_at ||
          row.expires_at <= new Date()
        )
          throw new IdentityError('NOT_FOUND', 404);
        const key = await this.keys.getOrCreateDek(tx, row.requester_org_id);
        const bytes = await this.encrypted.readActive({
          key: row.object_key,
          orgId: row.requester_org_id,
          objectId: row.export_id,
          dekId: key.dekId,
          dek: key.dek,
        });
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          type: 'audit.export_downloaded.v1',
          occurredAt: new Date().toISOString(),
          outcome: 'success',
          orgId: actor.activeOrganizationId,
          actorUserId: actor.userId,
          metadata: {
            exportId: row.export_id,
            scope: row.scope,
            byteCount: bytes.length,
          },
        });
        return { filename: `audit-export-${row.export_id}.csv`, bytes };
      },
    );
  }

  /** Expires completed downloads after their authenticated 15-minute window.
   * The ciphertext object is deleted first; only then is the job row marked
   * expired and its object key cleared, preserving append-only job metadata. */
  async expireDue(now = new Date()): Promise<number> {
    const expired = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{
          export_id: string;
          requester_org_id: string;
          requester_user_id: string;
          object_key: string;
        }>('SELECT * FROM ops.audit_expired_exports($1)', [now]);
        return rows.rows;
      },
    );
    let count = 0;
    for (const row of expired) {
      try {
        await this.storage.delete(row.object_key);
      } catch {
        // Missing ciphertext is already converged; the row still expires.
      }
      await this.database.withTenant(
        { orgId: row.requester_org_id, userId: row.requester_user_id },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.audit_export_jobs
             SET status='expired',object_key=NULL
             WHERE export_id=$1 AND status='completed' AND expires_at<=now()`,
            [row.export_id],
          );
        },
      );
      count += 1;
    }
    return count;
  }

  /** Processes at most one queued export. The claim itself is service-lane;
   * row visibility and role authorization are recomputed in the requester's
   * tenant context before any byte is written. */
  async processNext(now = new Date()): Promise<boolean> {
    const claimed = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{
          export_id: string;
          scope: 'personal' | 'organization';
          org_id: string | null;
          requester_user_id: string;
          requester_org_id: string;
          filter_snapshot: unknown;
        }>('SELECT * FROM ops.audit_export_claim_next($1)', [now]);
        return rows.rows[0] ?? null;
      },
    );
    if (!claimed) return false;
    try {
      await this.database.withTenant(
        {
          orgId: claimed.requester_org_id,
          userId: claimed.requester_user_id,
        },
        async (tx) => {
          if (!(await this.roles.isMember(tx)))
            throw new Error('authorization_revoked');
          if (
            claimed.scope === 'organization' &&
            !(await this.roles.isOwnerAdmin(tx))
          )
            throw new Error('authorization_revoked');
          const filter = FilterSnapshotSchema.parse(claimed.filter_snapshot);
          const query = filter as AuditQuery;
          const chunks: string[] = [AUDIT_CSV_HEADER];
          let rows = 0;
          let cursor: string | undefined;
          for (;;) {
            const page = await this.reads.list(
              tx,
              claimed.scope === 'organization' ? 'organization' : 'personal',
              { ...query, cursor, limit: 100 } as AuditQuery,
            );
            for (const row of page.items) {
              chunks.push(
                [
                  row.eventId,
                  row.version,
                  row.type,
                  row.occurredAt,
                  row.outcome,
                  row.actorUserId,
                  row.subjectUserId,
                  row.sessionId,
                  row.orgId,
                  row.invitationId,
                  row.memberId,
                  row.requestId,
                  canonicalJson(row.metadata),
                ]
                  .map(csvEscape)
                  .join(','),
              );
              rows += 1;
            }
            if (!page.nextCursor) break;
            cursor = page.nextCursor;
          }
          const bytes = new TextEncoder().encode(`${chunks.join('\r\n')}\r\n`);
          const key = await this.keys.getOrCreateDek(
            tx,
            claimed.requester_org_id,
          );
          const objectKey = `audit-exports/${claimed.requester_org_id}/${claimed.export_id}.csv`;
          await this.encrypted.writeActive({
            key: objectKey,
            orgId: claimed.requester_org_id,
            objectId: claimed.export_id,
            plaintextLength: bytes.length,
            plaintext: bytes,
            dekId: key.dekId,
            dek: key.dek,
          });
          const { client } = requireSession(tx);
          await client.query(
            `WITH finished AS (SELECT clock_timestamp() AS at)
             UPDATE app.audit_export_jobs
             SET status='completed',object_key=$2,row_count=$3,byte_count=$4,
                 completed_at=finished.at,expires_at=finished.at + interval '15 minutes'
             FROM finished
             WHERE export_id=$1`,
            [claimed.export_id, objectKey, rows, bytes.length],
          );
          await this.finishAudit(tx, claimed, 'completed', rows, bytes.length);
        },
      );
    } catch (error) {
      await this.markFailed(claimed, error);
    }
    return true;
  }

  private async finishAudit(
    tx: TenantSession,
    claimed: {
      export_id: string;
      scope: 'personal' | 'organization';
      requester_org_id: string;
      requester_user_id: string;
    },
    status: 'completed' | 'failed',
    rowCount?: number,
    byteCount?: number,
  ): Promise<void> {
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type: 'audit.export_finished.v1',
      occurredAt: new Date().toISOString(),
      outcome: status === 'completed' ? 'success' : 'failure',
      orgId: claimed.requester_org_id,
      actorUserId: claimed.requester_user_id,
      metadata: {
        exportId: claimed.export_id,
        scope: claimed.scope,
        status,
        ...(rowCount !== undefined ? { rowCount } : {}),
        ...(byteCount !== undefined ? { byteCount } : {}),
      },
    });
  }

  private async markFailed(
    claimed: {
      export_id: string;
      scope: 'personal' | 'organization';
      requester_org_id: string;
      requester_user_id: string;
    },
    error: unknown,
  ) {
    const code =
      error instanceof Error && error.message === 'authorization_revoked'
        ? 'authorization_revoked'
        : 'export_failed';
    await this.database
      .withTenant(
        { orgId: claimed.requester_org_id, userId: claimed.requester_user_id },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query(
            `UPDATE app.audit_export_jobs SET status='failed',error_code=$2,completed_at=clock_timestamp() WHERE export_id=$1`,
            [claimed.export_id, code],
          );
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            type: 'audit.export_finished.v1',
            occurredAt: new Date().toISOString(),
            outcome: 'failure',
            orgId: claimed.requester_org_id,
            actorUserId: claimed.requester_user_id,
            metadata: {
              exportId: claimed.export_id,
              scope: claimed.scope,
              status: 'failed',
              errorCode: code,
            },
          });
        },
      )
      .catch(() => undefined);
  }

  private async jobWithin(
    tx: TenantSession,
    exportId: string,
  ): Promise<JobRow> {
    const { client } = requireSession(tx);
    const rows = await client.query<JobRow>(
      'SELECT * FROM app.audit_export_jobs WHERE export_id=$1',
      [exportId],
    );
    if (!rows.rows[0]) throw new Error('not_found');
    return rows.rows[0];
  }
}
