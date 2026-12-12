import { randomUUID } from 'node:crypto';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import type {
  OrganizationKeyOpsConnection,
  OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';

/** Organization crypto-shredding lane. The key mutation deliberately requires
 * an ops connection because lexon_app has no UPDATE grant on wrapped keys. */
export class OrganizationDeletionService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly keys: OrganizationKeyProvider,
    private readonly ops: OrganizationKeyOpsConnection,
  ) {}

  async destroyAndVerifyDek(orgId: string): Promise<boolean> {
    await this.ops.query(
      `UPDATE app.organization_keys SET destroyed_at=clock_timestamp()
       WHERE org_id=$1 AND destroyed_at IS NULL`,
      [orgId],
    );
    const rows = await this.ops.query(
      `SELECT destroyed_at FROM app.organization_keys WHERE org_id=$1`,
      [orgId],
    );
    const row = rows.rows[0] as { destroyed_at: Date | null } | undefined;
    if (row && !row.destroyed_at)
      throw new Error('organization_dek_destroy_unverified');
    // Read back through the tenant key path with a non-member probe user: the
    // provider itself must refuse the destroyed row before any unwrap attempt.
    await this.database.withTenant(
      { orgId, userId: randomUUID() },
      async (tx) => {
        if (!row) return;
        await this.keys.getOrCreateDek(tx, orgId).then(
          () => {
            throw new Error('organization_dek_destroy_unverified');
          },
          (error: unknown) => {
            if (
              !(error instanceof Error) ||
              error.message !== 'Organization key material unavailable'
            )
              throw error;
          },
        );
      },
    );
    return true;
  }
}
