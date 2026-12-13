import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  UsageQuotaRepository,
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { VerifiedIdentity } from '../identity-access/index.js';
import { IdentityError } from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import type { UsageSummary } from '@lexon/contracts';

function compareDecimal(a: string, b: string): number {
  const parts = (v: string) => {
    const [i = '', f = ''] = v.split('.');
    return [i.replace(/^0+(?=.)/, ''), f] as const;
  };
  const [ai, af] = parts(a),
    [bi, bf] = parts(b);
  if (ai.length !== bi.length) return ai.length - bi.length;
  if (ai !== bi) return ai < bi ? -1 : 1;
  const width = Math.max(af.length, bf.length);
  const an = af.padEnd(width, '0'),
    bn = bf.padEnd(width, '0');
  return an === bn ? 0 : an < bn ? -1 : 1;
}

function normalizeDecimal(value: string): string {
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value) || value.length > 64)
    throw new IdentityError('VALIDATION_ERROR', 400);
  return value;
}

@Injectable()
export class UsageQuotaService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new UsageQuotaRepository(),
    private readonly audit = new AuditService(),
  ) {}

  private async summaryWithin(
    tx: TenantSession,
    actor: VerifiedIdentity,
  ): Promise<UsageSummary> {
    const [accounting, canManage] = await Promise.all([
      this.repository.accounting(tx),
      this.repository.isOwnerAdmin(tx),
    ]);
    const ratio = accounting.ratioBasisPoints;
    const unlimited = accounting.monthlyCreditLimit === null;
    return {
      version: 1,
      orgId: actor.activeOrganizationId,
      periodStart: new Date(
        Date.UTC(
          new Date().getUTCFullYear(),
          new Date().getUTCMonth(),
          1,
          0,
          0,
          0,
          0,
        ),
      ).toISOString(),
      usedCredits: accounting.usedCredits,
      monthlyCreditLimit: accounting.monthlyCreditLimit,
      ratioBasisPoints: ratio,
      thresholdState: unlimited
        ? 'unlimited'
        : ratio !== null && ratio >= 10_000
          ? 'exceeded'
          : ratio !== null && ratio >= 8_000
            ? 'warning'
            : 'normal',
      canManage,
    };
  }

  async getSummary(actor: VerifiedIdentity): Promise<UsageSummary> {
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        if (!(await this.repository.isMember(tx)))
          throw new IdentityError('ORG_FORBIDDEN', 403);
        return this.summaryWithin(tx, actor);
      },
    );
  }

  async setMonthlyLimit(
    actor: VerifiedIdentity,
    limitCredits: string | null,
  ): Promise<UsageSummary> {
    const limit = limitCredits === null ? null : normalizeDecimal(limitCredits);
    return this.database.withTenant(
      { orgId: actor.activeOrganizationId, userId: actor.userId },
      async (tx) => {
        if (!(await this.repository.isOwnerAdmin(tx)))
          throw new IdentityError('ORG_FORBIDDEN', 403);
        const previous = await this.repository.setLimit(tx, limit);
        if (previous !== limit) {
          const action =
            limit === null
              ? 'cleared'
              : previous === null
                ? 'set'
                : compareDecimal(limit, previous) > 0
                  ? 'raised'
                  : 'lowered';
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            type: 'organization.quota_changed.v1',
            occurredAt: new Date().toISOString(),
            outcome: 'success',
            orgId: actor.activeOrganizationId,
            actorUserId: actor.userId,
            metadata: {
              action,
              previousMonthlyCreditLimit: previous,
              monthlyCreditLimit: limit,
            },
          });
        }
        return this.summaryWithin(tx, actor);
      },
    );
  }
}
