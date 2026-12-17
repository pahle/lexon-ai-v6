import { randomUUID } from 'node:crypto';
import { AuditService } from '../audit/index.js';
import {
  TenantDatabase,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { resolveEditorAccess, type EditorContainer } from './editor-access.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';

const conflict = () => new IdentityError('CONFLICT', 409);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const notFound = () => new IdentityError('NOT_FOUND', 404);

type LockAuditType =
  | 'document.editor.lock_acquired.v1'
  | 'document.editor.lock_released.v1'
  | 'document.editor.lock_force_released.v1';

export class EditorLocksService {
  private readonly audit = new AuditService();

  constructor(private readonly database: TenantDatabase) {}

  private access(
    tx: TenantSession,
    container: EditorContainer,
    documentId: string,
  ) {
    return resolveEditorAccess(tx, container, documentId);
  }

  private async appendAudit(
    tx: TenantSession,
    ctx: TenantRequestContext,
    type: LockAuditType,
    container: EditorContainer,
    documentId: string,
    holderUserId?: string,
  ) {
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      type,
      outcome: 'success',
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      metadata: {
        ...(container.kind === 'project'
          ? { projectId: container.projectId }
          : {
              libraryScope: container.scope,
              libraryKind: container.libraryKind,
            }),
        documentId,
        ...(holderUserId ? { holderUserId } : {}),
      },
    });
  }

  acquire(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.access(tx, container, documentId);
        if (access === 'viewer') throw forbidden();
        await requireSession(tx).client.query(
          `DELETE FROM app.document_editor_locks
           WHERE org_id=$1 AND document_id=$2 AND expires_at<=clock_timestamp()`,
          [ctx.orgId, documentId],
        );
        const token = randomUUID();
        try {
          const result = await requireSession(tx).client.query(
            `INSERT INTO app.document_editor_locks
               (org_id,document_id,holder_user_id,lease_token,expires_at)
             VALUES ($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')
             RETURNING lease_token,holder_user_id,acquired_at,heartbeat_at,expires_at`,
            [ctx.orgId, documentId, ctx.userId, token],
          );
          await this.appendAudit(
            tx,
            ctx,
            'document.editor.lock_acquired.v1',
            container,
            documentId,
          );
          return result.rows[0];
        } catch (error) {
          if ((error as { code?: string }).code === '23505') throw conflict();
          throw error;
        }
      },
    );
  }

  heartbeat(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    leaseToken: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.access(tx, container, documentId);
        const result = await requireSession(tx).client.query(
          `UPDATE app.document_editor_locks
           SET heartbeat_at=clock_timestamp(),expires_at=clock_timestamp()+interval '90 seconds'
           WHERE org_id=$1 AND document_id=$2 AND holder_user_id=$3 AND lease_token=$4
             AND expires_at>clock_timestamp()
           RETURNING lease_token,holder_user_id,acquired_at,heartbeat_at,expires_at`,
          [ctx.orgId, documentId, ctx.userId, leaseToken],
        );
        if (!result.rows[0]) throw conflict();
        return result.rows[0];
      },
    );
  }

  release(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    leaseToken: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.access(tx, container, documentId);
        const result = await requireSession(tx).client.query(
          `DELETE FROM app.document_editor_locks
           WHERE org_id=$1 AND document_id=$2 AND holder_user_id=$3 AND lease_token=$4
           RETURNING holder_user_id`,
          [ctx.orgId, documentId, ctx.userId, leaseToken],
        );
        if (!result.rows[0]) throw conflict();
        await this.appendAudit(
          tx,
          ctx,
          'document.editor.lock_released.v1',
          container,
          documentId,
        );
        return { ok: true };
      },
    );
  }

  forceRelease(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const result = await requireSession(tx).client.query<{
          outcome: 'released' | 'forbidden' | 'not_found';
          holder: string | null;
        }>(
          `SELECT outcome,holder::text
           FROM ops.lexon_editor_force_release_lock($1,$2,$3,$4,$5,$6)`,
          [
            ctx.orgId,
            container.kind === 'project' ? container.projectId : null,
            container.kind === 'library' ? container.scope : null,
            container.kind === 'library' ? container.libraryKind : null,
            documentId,
            ctx.userId,
          ],
        );
        const released = result.rows[0];
        if (released?.outcome === 'forbidden') throw forbidden();
        if (released?.outcome !== 'released' || !released.holder)
          throw notFound();
        await this.appendAudit(
          tx,
          ctx,
          'document.editor.lock_force_released.v1',
          container,
          documentId,
          released.holder,
        );
        return { ok: true };
      },
    );
  }
}
