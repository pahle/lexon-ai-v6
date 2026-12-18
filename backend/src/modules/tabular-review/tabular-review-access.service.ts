import {
  requireSession,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';

export type TabularReviewAccessLevel = 'owner' | 'editor' | 'viewer';
export type TabularReviewCapability =
  | 'edit'
  | 'run'
  | 'manageShares'
  | 'export'
  | 'readChat'
  | 'sendChat'
  | 'delete';

export interface ResolvedTabularReviewAccess {
  readonly reviewId: string;
  readonly orgId: string;
  readonly matterId: string | null;
  readonly createdByUserId: string;
  readonly role: TabularReviewAccessLevel;
  readonly canEdit: boolean;
  readonly canRun: boolean;
  readonly canManageShares: boolean;
  readonly canExport: boolean;
  readonly canReadChat: boolean;
  readonly canSendChat: boolean;
  readonly canDelete: boolean;
}

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);

function capabilities(level: TabularReviewAccessLevel) {
  if (level === 'owner')
    return {
      canEdit: true,
      canRun: true,
      canManageShares: true,
      canExport: true,
      canReadChat: true,
      canSendChat: true,
      canDelete: true,
    };
  if (level === 'editor')
    return {
      canEdit: true,
      canRun: true,
      canManageShares: false,
      canExport: true,
      canReadChat: true,
      canSendChat: true,
      canDelete: false,
    };
  return {
    canEdit: false,
    canRun: false,
    canManageShares: false,
    canExport: true,
    canReadChat: true,
    canSendChat: false,
    canDelete: false,
  };
}

function capabilityValue(
  access: ResolvedTabularReviewAccess,
  capability: TabularReviewCapability,
): boolean {
  switch (capability) {
    case 'edit':
      return access.canEdit;
    case 'run':
      return access.canRun;
    case 'manageShares':
      return access.canManageShares;
    case 'export':
      return access.canExport;
    case 'readChat':
      return access.canReadChat;
    case 'sendChat':
      return access.canSendChat;
    case 'delete':
      return access.canDelete;
  }
}

/** Central F13 authorization resolver. Every feature surface — REST, SSE,
 * review chat, export, and worker re-verification — must use this service
 * rather than reimplementing matter/share/ethical-wall logic. Missing and
 * inaccessible reviews deliberately collapse to the same 404 shape. */
export class TabularReviewAccessService {
  constructor(private readonly database: TenantDatabase) {}

  async resolve(
    ctx: TenantRequestContext,
    reviewId: string,
  ): Promise<ResolvedTabularReviewAccess | null> {
    return this.database.withTenant(ctx, (tx) =>
      this.resolveInSession(tx, reviewId),
    );
  }

  async resolveInSession(
    tx: TenantSession,
    reviewId: string,
  ): Promise<ResolvedTabularReviewAccess | null> {
    const { client, ctx } = requireSession(tx);
    const accessResult = await client.query<{ access: string }>(
      'SELECT ops.lexon_tabular_review_access($1,$2,$3) AS access',
      [ctx.orgId, reviewId, ctx.userId],
    );
    const level = accessResult.rows[0]?.access;
    if (level !== 'owner' && level !== 'editor' && level !== 'viewer')
      return null;
    const review = await client.query<{
      id: string;
      org_id: string;
      matter_id: string | null;
      created_by_user_id: string;
    }>(
      `SELECT id,org_id,matter_id,created_by_user_id
       FROM app.tabular_reviews
       WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL`,
      [ctx.orgId, reviewId],
    );
    const row = review.rows[0];
    if (!row) return null;
    return Object.freeze({
      reviewId: row.id,
      orgId: row.org_id,
      matterId: row.matter_id,
      createdByUserId: row.created_by_user_id,
      role: level,
      ...capabilities(level),
    });
  }

  async requireRead(
    ctx: TenantRequestContext,
    reviewId: string,
  ): Promise<ResolvedTabularReviewAccess> {
    return this.database.withTenant(ctx, async (tx) =>
      this.requireReadInSession(tx, reviewId),
    );
  }

  async requireReadInSession(
    tx: TenantSession,
    reviewId: string,
  ): Promise<ResolvedTabularReviewAccess> {
    const access = await this.resolveInSession(tx, reviewId);
    if (!access) throw notFound();
    return access;
  }

  async requireCapability(
    ctx: TenantRequestContext,
    reviewId: string,
    capability: TabularReviewCapability,
  ): Promise<ResolvedTabularReviewAccess> {
    return this.database.withTenant(ctx, (tx) =>
      this.requireCapabilityInSession(tx, reviewId, capability),
    );
  }

  async requireCapabilityInSession(
    tx: TenantSession,
    reviewId: string,
    capability: TabularReviewCapability,
  ): Promise<ResolvedTabularReviewAccess> {
    const access = await this.requireReadInSession(tx, reviewId);
    if (!capabilityValue(access, capability)) throw forbidden();
    return access;
  }
}
