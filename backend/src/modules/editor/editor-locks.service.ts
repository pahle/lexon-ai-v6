import { randomUUID } from 'node:crypto';
import {
  TenantDatabase,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';

const conflict = () => new IdentityError('CONFLICT', 409);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const notFound = () => new IdentityError('NOT_FOUND', 404);

export class EditorLocksService {
  constructor(private readonly database: TenantDatabase) {}

  private async access(
    tx: TenantSession,
    projectId: string,
    documentId: string,
  ) {
    const { client } = requireSession(tx);
    const result = await client.query<{ access: string }>(
      `SELECT ops.lexon_project_access(p.org_id,p.id,
         NULLIF(current_setting('app.user_id',true),'')::uuid) AS access
       FROM app.projects p JOIN app.documents d ON d.org_id=p.org_id AND d.project_id=p.id
       WHERE p.id=$1 AND d.id=$2`,
      [projectId, documentId],
    );
    const value = result.rows[0]?.access;
    if (!value || value === 'none') throw notFound();
    return value;
  }

  acquire(ctx: TenantRequestContext, projectId: string, documentId: string) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.access(tx, projectId, documentId);
        if (access === 'viewer') throw forbidden();
        const token = randomUUID();
        try {
          const result = await requireSession(tx).client.query(
            `INSERT INTO app.document_editor_locks
             (org_id,document_id,holder_user_id,lease_token,expires_at)
           VALUES ($1,$2,$3,$4,clock_timestamp()+interval '90 seconds')
           RETURNING lease_token,holder_user_id,acquired_at,heartbeat_at,expires_at`,
            [ctx.orgId, documentId, ctx.userId, token],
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
    projectId: string,
    documentId: string,
    leaseToken: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.access(tx, projectId, documentId);
        const result = await requireSession(tx).client.query(
          `UPDATE app.document_editor_locks
         SET heartbeat_at=clock_timestamp(),expires_at=clock_timestamp()+interval '90 seconds'
         WHERE org_id=$1 AND document_id=$2 AND holder_user_id=$3 AND lease_token=$4
         RETURNING lease_token,holder_user_id,acquired_at,heartbeat_at,expires_at`,
          [ctx.orgId, documentId, ctx.userId, leaseToken],
        );
        if (!result.rows[0]) throw conflict();
        return result.rows[0];
      },
    );
  }
}
