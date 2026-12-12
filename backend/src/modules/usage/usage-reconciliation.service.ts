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
    const result = { scanned: 0, backfilled: 0, failed: 0, skipped: 0 };
    const sweepId = randomUUID();
    const candidates = await this.database.withTenant(
      { orgId: SERVICE_ORG },
      async (tx) => {
        const { client } = requireSession(tx);
        const locked = await client.query<{ locked: boolean }>(
          `SELECT pg_try_advisory_xact_lock(hashtextextended('lexon.usage_reconciliation',0)) AS locked`,
        );
        if (!locked.rows[0]?.locked) return null;
        const rows = await client.query<Candidate>(
          'SELECT * FROM ops.usage_reconciliation_candidates($1,$2)',
          [now, limit],
        );
        return rows.rows;
      },
    );
    if (candidates === null || !this.client)
      return { ...result, skipped: candidates?.length ? candidates.length : 1 };
    for (const row of candidates) {
      result.scanned += 1;
      try {
        const metadata = await this.client.fetchMetadata(row.generation_id);
        if (!metadata) {
          await this.markFailure(row, now, 'generation_not_found');
          result.failed += 1;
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
        if (applied) result.backfilled += 1;
        else result.skipped += 1;
      } catch {
        await this.markFailure(row, now, 'metadata_fetch_failed');
        result.failed += 1;
      }
    }
    // The sweep audit fact is cross-org operational metadata. It is written in
    // the service lane tenant context only when the first candidate supplies an
    // org boundary; empty sweeps deliberately skip the org-scoped audit row.
    const first = candidates[0];
    if (first) {
      await this.database
        .withTenant(
          { orgId: first.org_id, userId: first.actor_user_id },
          async (tx) => {
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              type: 'usage.reconciliation_completed.v1',
              occurredAt: new Date().toISOString(),
              outcome: result.failed ? 'failure' : 'success',
              orgId: first.org_id,
              actorUserId: first.actor_user_id,
              metadata: {
                sweepId,
                scanned: result.scanned,
                backfilled: result.backfilled,
                failed: result.failed,
                skipped: result.skipped,
                ...(result.failed
                  ? { errorCode: 'reconciliation_partial' }
                  : {}),
              },
            });
          },
        )
        .catch(() => undefined);
    }
    return result;
  }

  private async markFailure(row: Candidate, now: Date, code: string) {
    const next = new Date(now.getTime() + 60 * 60 * 1000);
    await this.database
      .withTenant(
        { orgId: row.org_id, userId: row.actor_user_id },
        async (tx) => {
          const { client } = requireSession(tx);
          await client.query(
            'SELECT ops.usage_reconciliation_mark_failure($1,$2,$3,$4,$5)',
            [row.org_id, row.actor_user_id, row.attempt_id, code, next],
          );
        },
      )
      .catch(() => undefined);
  }
}
