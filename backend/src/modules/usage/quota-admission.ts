import { randomUUID } from 'node:crypto';
import {
  TenantDatabase,
  UsageQuotaRepository,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import type { QuotaAdmission } from '@lexon/contracts';

export class OrgQuotaExceededError extends Error {
  constructor(
    readonly details: {
      usageCredits: string;
      monthlyCreditLimit: string;
      ratioBasisPoints: number;
      guidance: string;
    },
  ) {
    super('Organization monthly credit limit reached');
    this.name = 'OrgQuotaExceededError';
  }
}

export interface QuotaAdmissionResult {
  readonly state: 'normal' | 'warning';
  readonly usageCredits: string;
  readonly monthlyCreditLimit: string;
  readonly ratioBasisPoints: number;
  readonly thresholdBasisPoints: 8000;
}

/** Single run-admission quota gate. Must run inside the same tenant
 * transaction that subsequently inserts the run/step/outbox rows. */
export async function assertRunAdmission(
  tx: TenantSession,
  database: TenantDatabase,
  actor: { orgId: string; userId: string },
  repository = new UsageQuotaRepository(),
  audit = new AuditService(),
): Promise<QuotaAdmissionResult | null> {
  await repository.lockOrgAdmission(tx);
  const accounting = await repository.accounting(tx);
  if (accounting.monthlyCreditLimit === null) return null;
  const limit = accounting.monthlyCreditLimit;
  const ratio = accounting.ratioBasisPoints ?? 0;
  const base = {
    usageCredits: accounting.usedCredits,
    monthlyCreditLimit: limit,
    ratioBasisPoints: ratio,
    thresholdBasisPoints: 8000 as const,
  };
  if (ratio >= 10_000 || limit === '0' || limit === '0.0') {
    const blocked = {
      usageCredits: base.usageCredits,
      monthlyCreditLimit: limit,
      ratioBasisPoints: ratio,
      guidance:
        'Raise the monthly credit budget in Organization → Usage or contact an organization admin. Runs already in progress will finish.',
    };
    // The blocking error deliberately rolls back the admission transaction. The
    // blocked-admission audit fact is therefore written on an independent
    // tenant transaction; it remains ids/counts/decimals only.
    await database
      .withTenant(
        { orgId: actor.orgId, userId: actor.userId },
        async (auditTx) => {
          await audit.append(auditTx, {
            version: 1,
            eventId: randomUUID(),
            type: 'organization.quota_admission.v1',
            occurredAt: new Date().toISOString(),
            outcome: 'refused',
            orgId: actor.orgId,
            actorUserId: actor.userId,
            metadata: {
              outcome: 'blocked',
              usageCredits: base.usageCredits,
              monthlyCreditLimit: limit,
              ratioBasisPoints: ratio,
              thresholdBasisPoints: 8000,
            },
          });
        },
      )
      .catch(() => undefined);
    throw new OrgQuotaExceededError(blocked);
  }
  if (ratio >= 8_000) {
    await audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type: 'organization.quota_admission.v1',
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      orgId: actor.orgId,
      actorUserId: actor.userId,
      metadata: {
        outcome: 'warning',
        usageCredits: base.usageCredits,
        monthlyCreditLimit: limit,
        ratioBasisPoints: ratio,
        thresholdBasisPoints: 8000,
      },
    });
    return { state: 'warning', ...base };
  }
  return { state: 'normal', ...base };
}

export type { QuotaAdmission };
