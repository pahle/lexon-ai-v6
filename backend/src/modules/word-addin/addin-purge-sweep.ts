/**
 * F19 task 10 sweep scheduling: expired handoff tickets and refresh grants
 * are security artifacts with no business meaning after expiry — the purge
 * definers (migration 0202) hard-delete them cross-tenant. This sweep is
 * the invocation path: the BullMQ job scheduler emits `wordaddin.purge.v1`
 * on a fixed cadence, every replica upserts the same scheduler id so
 * exactly one iteration is pending at a time, and each pass calls both
 * definers through the application role (runtime DELETE on the tables stays
 * revoked — the definer boundary is the only mutation path). Counts are
 * logged shape-only; ticket/refresh material never exists in these rows by
 * construction.
 */
import type { TenantDatabase } from '../../infrastructure/db/index.js';
import { inspectPool } from '../../infrastructure/db/tenant-session.js';

export interface AddinPurgeSweepLogger {
  info(event: Record<string, unknown>): void;
  error(event: Record<string, unknown>): void;
}

export class AddinPurgeSweep {
  constructor(
    private readonly database: TenantDatabase,
    private readonly logger?: AddinPurgeSweepLogger,
  ) {}

  async sweep(): Promise<void> {
    try {
      const pool = inspectPool(this.database);
      const tickets = await pool.query<{ count: string }>(
        'SELECT ops.lexon_addin_purge_expired_handoff_tickets() AS count',
      );
      const grants = await pool.query<{ count: string }>(
        'SELECT ops.lexon_addin_purge_expired_refresh_grants() AS count',
      );
      this.logger?.info({
        event: 'wordaddin_purge_pass',
        handoffTicketsPurged: Number(tickets.rows[0]?.count ?? 0),
        refreshGrantsPurged: Number(grants.rows[0]?.count ?? 0),
      });
    } catch {
      // Safe failure shape: no detail — the next scheduled pass retries.
      this.logger?.error({ event: 'wordaddin_purge_failed' });
    }
  }
}
