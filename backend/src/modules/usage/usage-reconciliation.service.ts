import { randomUUID } from 'node:crypto';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import type { OpenRouterGenerationClient } from '../../infrastructure/ai/index.js';

const SERVICE_ORG = '00000000-0000-0000-0000-000000000000';

interface Candidate {
  org_id: string;
  actor_user_id: string;
  attempt_id: string;
  generation_id: string;
}

export interface UsageReconciliationResult {
  scanned: number;
  backfilled: number;
  failed: number;
  skipped: number;
}

export class UsageReconciliationService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly client: OpenRouterGenerationClient | null,
    private readonly audit = new AuditService(),
  ) {}

  async sweep(
    now = new Date(),
    limit = 100,
  ): Promise<UsageReconciliationResult> {
    const empty = { scanned: 0, backfilled: 0, failed: 0, skipped: 0 };
    if (!this.client) return { ...empty, skipped: 1 };
    const result = await this.database.withAdvisoryLock(
      'lexon.usage_reconciliation',
      () => this.sweepHoldingLock(now, limit),
    );
    return result ?? { ...empty, skipped: 1 };
  }

  private async sweepHoldingLock(
    now: Date,
    limit: number,
  ): Promise<UsageReconciliationResult> {
    const result = { scanned: 0, backfilled: 0, failed: 0, skipped: 0 };
    const sweepId = randomUUID();
    if (!this.client) throw new Error('OpenRouter generation client missing');
    // Row claims close the race a sweep-level advisory lock cannot express
    // once a candidate has been selected but not yet applied: concurrent or
    // overlapping workers must never fetch the same generation, while a
    // crashed worker's rows become visible again when their lease expires.
    const claimUntil = new Date(now.getTime() + 15 * 60 * 1000);
    const candidates = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<Candidate>(
          'SELECT * FROM ops.usage_reconciliation_claim($1,$2,$3)',
          [now, limit, claimUntil],
        );
        return rows.rows;
      },
    );
    const tenantCounts = new Map<string, UsageReconciliationResult>();
    const countsFor = (orgId: string) => {
      const existing = tenantCounts.get(orgId);
      if (existing) return existing;
      const created = { scanned: 0, backfilled: 0, failed: 0, skipped: 0 };
      tenantCounts.set(orgId, created);
      return created;
    };
    for (const row of candidates) {
      const counts = countsFor(row.org_id);
      result.scanned += 1;
      counts.scanned += 1;
      try {
        const metadata = await this.client.fetchMetadata(row.generation_id);
        if (!metadata) {
          await this.markFailure(row, now, 'generation_not_found');
          result.failed += 1;
          counts.failed += 1;
          continue;
        }
        const applied = await this.database.withTenant(
          { orgId: row.org_id, userId: row.actor_user_id },
          async (tx) => {
            const { client } = requireSession(tx);
            const applied = await client.query<{ ok: boolean }>(
              'SELECT ops.usage_reconciliation_apply($1,$2,$3,$4,$5,$6,$7,$8,$9) AS ok',
              [
                row.org_id,
                row.actor_user_id,
                row.attempt_id,
                metadata.totalCost,
                metadata.inputTokens ?? null,
                metadata.outputTokens ?? null,
                metadata.cachedInputTokens ?? null,
                metadata.reasoningOutputTokens ?? null,
                metadata.provider ?? null,
              ],
            );
            return applied.rows[0]?.ok === true;
          },
        );
        if (applied) {
          result.backfilled += 1;
          counts.backfilled += 1;
        } else {
          result.skipped += 1;
          counts.skipped += 1;
        }
      } catch {
        await this.markFailure(row, now, 'metadata_fetch_failed');
        result.failed += 1;
        counts.failed += 1;
      }
    }
    // Sweep facts are org-scoped audit rows. Aggregate counts per tenant so a
    // cross-org batch never records another tenant's operational counts in the
    // first tenant's audit log.
    for (const [orgId, counts] of tenantCounts) {
      const contextRow = candidates.find((row) => row.org_id === orgId);
      if (!contextRow) continue;
      await this.database.withTenant(
        { orgId, userId: contextRow.actor_user_id },
        async (tx) => {
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            type: 'usage.reconciliation_completed.v1',
            occurredAt: new Date().toISOString(),
            outcome: counts.failed ? 'failure' : 'success',
            orgId,
            metadata: {
              sweepId,
              scanned: counts.scanned,
              backfilled: counts.backfilled,
              failed: counts.failed,
              skipped: counts.skipped,
              ...(counts.failed ? { errorCode: 'reconciliation_partial' } : {}),
            },
          });
        },
      );
    }
    return result;
  }

  private async markFailure(row: Candidate, now: Date, code: string) {
    const next = new Date(now.getTime() + 60 * 60 * 1000);
    await this.database.withTenant(
      { orgId: row.org_id, userId: row.actor_user_id },
      async (tx) => {
        const { client } = requireSession(tx);
        await client.query(
          'SELECT ops.usage_reconciliation_mark_failure($1,$2,$3,$4,$5)',
          [row.org_id, row.actor_user_id, row.attempt_id, code, next],
        );
      },
    );
  }
}
