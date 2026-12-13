import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  LegalHoldSetInputSchema,
  type LegalHoldResourceType,
  type LegalHoldSetInput,
} from '@lexon/contracts';
import {
  requireSession,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import { IdentityError } from '../identity-access/index.js';

export interface LegalHoldRecord {
  readonly id: string;
  readonly resourceType: LegalHoldResourceType;
  readonly resourceId: string;
  readonly setByUserId: string;
  readonly basisNote: string | null;
  readonly setAt: string;
}

export class LegalHoldRepository {
  async set(
    tx: TenantSession,
    input: LegalHoldSetInput & { actorUserId: string },
  ): Promise<string | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ id: string | null }>(
      'SELECT ops.legal_hold_set($1,$2,$3,$4,$5) AS id',
      [
        ctx.orgId,
        input.actorUserId,
        input.resourceType,
        input.resourceId,
        input.basisNote ?? '',
      ],
    );
    return result.rows[0]?.id ?? null;
  }

  async lift(
    tx: TenantSession,
    input: { actorUserId: string; legalHoldId: string },
  ): Promise<'lifted' | 'override' | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ action: 'lifted' | 'override' | null }>(
      'SELECT ops.legal_hold_lift($1,$2,$3) AS action',
      [ctx.orgId, input.actorUserId, input.legalHoldId],
    );
    return result.rows[0]?.action ?? null;
  }

  async active(
    tx: TenantSession,
    input: { legalHoldId: string },
  ): Promise<LegalHoldRecord | null> {
    const { client } = requireSession(tx);
    const result = await client.query<{
      id: string;
      resource_type: LegalHoldResourceType;
      resource_id: string;
      set_by_user_id: string;
      basis_note: string | null;
      set_at: Date;
    }>(
      `SELECT id,resource_type,resource_id,set_by_user_id,basis_note,set_at
       FROM app.legal_holds WHERE org_id=$1 AND id=$2 AND lifted_at IS NULL`,
      [requireSession(tx).ctx.orgId, input.legalHoldId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      setByUserId: row.set_by_user_id,
      basisNote: row.basis_note,
      setAt: row.set_at.toISOString(),
    };
  }
}

function noteMetadata(note: string | null) {
  return {
    basisNotePresent: note !== null,
    basisNoteLength: note === null ? 0 : Array.from(note).length,
  };
}

@Injectable()
export class LegalHoldService {
  private readonly audit = new AuditService();
  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new LegalHoldRepository(),
  ) {}

  async set(
    ctx: { orgId: string; userId: string },
    rawInput: LegalHoldSetInput,
  ): Promise<LegalHoldRecord> {
    const input = LegalHoldSetInputSchema.parse(rawInput);
    return this.database.withTenant(ctx, async (tx) => {
      const id = await this.repository.set(tx, {
        ...input,
        actorUserId: ctx.userId,
      });
      if (!id) throw new IdentityError('ORG_FORBIDDEN', 403);
      const hold = await this.repository.active(tx, { legalHoldId: id });
      if (!hold) throw new Error('Legal hold admission missing');
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'legal_hold.set.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: {
          legalHoldId: id,
          resourceType: hold.resourceType,
          resourceId: hold.resourceId,
          action: 'set',
          ...noteMetadata(hold.basisNote),
        },
      });
      return hold;
    });
  }

  async list(
    ctx: {
      orgId: string;
      userId: string;
      role: string;
    },
    filter?:
      | {
          resourceType: LegalHoldResourceType;
          resourceId: string;
        }
      | { projectId: string },
  ): Promise<{ items: LegalHoldRecord[] }> {
    return this.database.withTenant(ctx, async (tx) => {
      const { client } = requireSession(tx);
      const projectId =
        filter && 'projectId' in filter ? filter.projectId : null;
      const direct =
        filter && 'resourceType' in filter
          ? filter
          : { resourceType: null, resourceId: null };
      if (filter) {
        const allowed = await client.query<{ allowed: boolean }>(
          'SELECT ops.lexon_legal_hold_manage($1,$2,$3,$4) AS allowed',
          [
            ctx.orgId,
            ctx.userId,
            projectId ? 'project' : direct.resourceType,
            projectId ?? direct.resourceId,
          ],
        );
        if (allowed.rows[0]?.allowed !== true)
          throw new IdentityError('ORG_FORBIDDEN', 403);
      } else if (ctx.role !== 'owner' && ctx.role !== 'admin') {
        throw new IdentityError('ORG_FORBIDDEN', 403);
      }
      const result = projectId
        ? await client.query<{
            id: string;
            resource_type: LegalHoldResourceType;
            resource_id: string;
            set_by_user_id: string;
            basis_note: string | null;
            set_at: Date;
          }>(
            `SELECT h.id,h.resource_type,h.resource_id,h.set_by_user_id,h.basis_note,h.set_at
             FROM app.legal_holds h
             WHERE h.org_id=$1 AND h.lifted_at IS NULL
               AND (
                 (h.resource_type='project' AND h.resource_id=$2)
                 OR (h.resource_type='document' AND h.resource_id IN (
                   SELECT d.id FROM app.documents d
                   WHERE d.org_id=$1 AND d.project_id=$2
                 ))
               )
             ORDER BY h.set_at,h.id`,
            [ctx.orgId, projectId],
          )
        : await client.query<{
            id: string;
            resource_type: LegalHoldResourceType;
            resource_id: string;
            set_by_user_id: string;
            basis_note: string | null;
            set_at: Date;
          }>(
            `SELECT id,resource_type,resource_id,set_by_user_id,basis_note,set_at
             FROM app.legal_holds
             WHERE org_id=$1 AND lifted_at IS NULL
               AND ($2::text IS NULL OR resource_type=$2)
               AND ($3::uuid IS NULL OR resource_id=$3)
             ORDER BY set_at,id`,
            [ctx.orgId, direct.resourceType, direct.resourceId],
          );
      return {
        items: result.rows.map((row) => ({
          id: row.id,
          resourceType: row.resource_type,
          resourceId: row.resource_id,
          setByUserId: row.set_by_user_id,
          basisNote: row.basis_note,
          setAt: row.set_at.toISOString(),
        })),
      };
    });
  }

  async lift(
    ctx: { orgId: string; userId: string },
    legalHoldId: string,
  ): Promise<{ id: string; action: 'lifted' | 'override' }> {
    return this.database.withTenant(ctx, async (tx) => {
      const hold = await this.repository.active(tx, { legalHoldId });
      const action = await this.repository.lift(tx, {
        actorUserId: ctx.userId,
        legalHoldId,
      });
      if (!hold || !action) throw new IdentityError('ORG_FORBIDDEN', 403);
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type:
          action === 'override'
            ? 'legal_hold.override_lifted.v1'
            : 'legal_hold.lifted.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: {
          legalHoldId,
          resourceType: hold.resourceType,
          resourceId: hold.resourceId,
          action,
          ...noteMetadata(hold.basisNote),
        },
      });
      return { id: legalHoldId, action };
    });
  }
}
