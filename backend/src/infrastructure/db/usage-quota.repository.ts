import { requireSession, type TenantSession } from './tenant-session.js';

export interface UsageQuotaRow {
  readonly monthlyCreditLimit: string | null;
  readonly warningThresholdBasisPoints: number;
}

export interface UsageAccounting {
  readonly usedCredits: string;
  readonly monthlyCreditLimit: string | null;
  readonly ratioBasisPoints: number | null;
  readonly warningThresholdBasisPoints: number;
}

interface Row {
  monthly_credit_limit: string | null;
  warning_threshold_basis_points: number;
}
interface AccountingRow {
  used_credits: string;
  monthly_credit_limit: string | null;
  ratio_basis_points: number | string | null;
  warning_threshold_basis_points: number;
}

const MONTH_START = `(date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;

export class UsageQuotaRepository {
  async read(tx: TenantSession): Promise<UsageQuotaRow | null> {
    const { client } = requireSession(tx);
    const result = await client.query<Row>(
      `SELECT monthly_credit_limit::text,warning_threshold_basis_points
       FROM app.organization_usage_quotas WHERE org_id=$1`,
      [requireSession(tx).ctx.orgId],
    );
    const row = result.rows[0];
    return row
      ? {
          monthlyCreditLimit: row.monthly_credit_limit,
          warningThresholdBasisPoints: row.warning_threshold_basis_points,
        }
      : null;
  }

  /** Exact current-month accounting. Ratio arithmetic stays in PostgreSQL
   * numeric; JavaScript only transports decimal strings and integer basis points. */
  async accounting(tx: TenantSession): Promise<UsageAccounting> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<AccountingRow>(
      `WITH usage AS (
         SELECT coalesce(sum(cost_usd),0::numeric) AS used
         FROM app.usage_events
         WHERE org_id=$1
           AND coalesce(settled_at,created_at) >= ${MONTH_START}
           AND outcome IN ('succeeded','failed','unknown')
       ), quota AS (
         SELECT monthly_credit_limit,warning_threshold_basis_points
         FROM app.organization_usage_quotas WHERE org_id=$1
       )
       SELECT usage.used::text AS used_credits,
              quota.monthly_credit_limit::text,
              quota.warning_threshold_basis_points,
              CASE
                WHEN quota.monthly_credit_limit IS NULL THEN NULL
                WHEN quota.monthly_credit_limit=0 THEN 10000
                ELSE floor((usage.used*10000)/quota.monthly_credit_limit)::integer
              END AS ratio_basis_points
       FROM usage LEFT JOIN quota ON true`,
      [ctx.orgId],
    );
    const row = result.rows[0]!;
    return {
      usedCredits: row.used_credits,
      monthlyCreditLimit: row.monthly_credit_limit ?? null,
      ratioBasisPoints:
        row.ratio_basis_points === null ? null : Number(row.ratio_basis_points),
      warningThresholdBasisPoints: row.warning_threshold_basis_points ?? 8000,
    };
  }

  async setLimit(
    tx: TenantSession,
    monthlyCreditLimit: string | null,
  ): Promise<string | null> {
    const { client, ctx } = requireSession(tx);
    const previous = await this.read(tx);
    await client.query(
      `INSERT INTO app.organization_usage_quotas
       (org_id,monthly_credit_limit,updated_by_user_id)
       VALUES ($1,$2::numeric,$3)
       ON CONFLICT (org_id) DO UPDATE SET
         monthly_credit_limit=EXCLUDED.monthly_credit_limit,
         updated_at=clock_timestamp(),
         updated_by_user_id=EXCLUDED.updated_by_user_id`,
      [ctx.orgId, monthlyCreditLimit, ctx.userId],
    );
    return previous?.monthlyCreditLimit ?? null;
  }

  async isMember(tx: TenantSession): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ ok: boolean }>(
      'SELECT ops.lexon_org_member($1,$2) AS ok',
      [ctx.orgId, ctx.userId],
    );
    return result.rows[0]?.ok === true;
  }

  async isOwnerAdmin(tx: TenantSession): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ ok: boolean }>(
      'SELECT ops.lexon_org_owner_admin($1,$2) AS ok',
      [ctx.orgId, ctx.userId],
    );
    return result.rows[0]?.ok === true;
  }

  async lockOrgAdmission(tx: TenantSession): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended('lexon.usage_quota_admission:' || $1::text,0))`,
      [ctx.orgId],
    );
  }
}
