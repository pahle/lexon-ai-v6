import { Injectable } from '@nestjs/common';
import type { AuditEventPage, AuditQuery, AuditActor } from '@lexon/contracts';
import {
  TenantDatabase,
  AuditReadRepository,
  UsageQuotaRepository,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type VerifiedIdentity,
} from '../identity-access/index.js';

@Injectable()
export class AuditReadService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new AuditReadRepository(),
    private readonly roles = new UsageQuotaRepository(),
  ) {}

  async personal(
    actor: VerifiedIdentity,
    query: AuditQuery,
  ): Promise<AuditEventPage> {
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        const page = await this.repository.list(tx, 'personal', query);
        return { items: page.items, pageInfo: { nextCursor: page.nextCursor } };
      },
    );
  }

  async organization(
    actor: VerifiedIdentity,
    organizationId: string,
    query: AuditQuery,
  ): Promise<AuditEventPage> {
    if (organizationId !== actor.activeOrganizationId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        if (!(await this.roles.isOwnerAdmin(tx)))
          throw new IdentityError('ORG_FORBIDDEN', 403);
        const page = await this.repository.list(tx, 'organization', query);
        return { items: page.items, pageInfo: { nextCursor: page.nextCursor } };
      },
    );
  }

  async actors(
    actor: VerifiedIdentity,
    organizationId: string,
    q: string,
    limit: number,
  ): Promise<{ items: AuditActor[]; pageInfo: { nextCursor: null } }> {
    if (organizationId !== actor.activeOrganizationId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        const items = await this.repository.searchActors(tx, q, limit);
        return { items, pageInfo: { nextCursor: null } };
      },
    );
  }
}
