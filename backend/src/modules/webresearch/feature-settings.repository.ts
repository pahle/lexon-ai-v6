// Per-user feature settings persistence (F11 spec S9): the table is generic
// across features; v1 carries only 'web_research'. RLS self-access is
// enforced by the database — these queries run inside the tenant session.

import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

export class FeatureSettingsRepository {
  async enabled(tx: TenantSession, feature: string): Promise<boolean | null> {
    const { client, ctx } = requireSession(tx);
    const rows = (
      await client.query(
        `SELECT enabled FROM app.user_feature_settings
         WHERE org_id=$1 AND user_id=$2 AND feature=$3`,
        [ctx.orgId, ctx.userId, feature],
      )
    ).rows as Array<{ enabled: boolean }>;
    return rows[0]?.enabled ?? null;
  }

  async setEnabled(
    tx: TenantSession,
    feature: string,
    enabled: boolean,
  ): Promise<{ enabled: boolean }> {
    const { client, ctx } = requireSession(tx);
    const rows = (
      await client.query(
        `INSERT INTO app.user_feature_settings(org_id,user_id,feature,enabled)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (org_id,user_id,feature)
         DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=clock_timestamp()
         RETURNING enabled`,
        [ctx.orgId, ctx.userId, feature, enabled],
      )
    ).rows as Array<{ enabled: boolean }>;
    return rows[0]!;
  }
}
