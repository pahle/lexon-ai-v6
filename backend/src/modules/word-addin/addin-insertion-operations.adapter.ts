import { requireSession, type TenantDatabase } from '../../infrastructure/db/index.js';
import type { AddinInsertionOperationPort } from './addin-insertion.service.js';

/**
 * F19 task 9: read-only bridge from the insertion service to the real
 * ai-operations store. Tenant-scoped through the bearer-derived session —
// cross-tenant rows are invisible by RLS construction, and only the fields
 * the insertion decision needs leave the database. No credential material,
 * no content.
 */
export function createInsertionOperationsAdapter(dependencies: {
  readonly database: TenantDatabase;
  readonly orgId: string;
  readonly userId: string;
}): AddinInsertionOperationPort {
  return {
    async load(operationId) {
      return dependencies.database.withTenant(
        { orgId: dependencies.orgId, userId: dependencies.userId },
        async (tx) => {
          const result = await requireSession(tx).client.query<{
            id: string;
            org_id: string;
            run_id: string;
            decision: string | null;
            tool_name: string;
            args: unknown;
            snapshot_hash: string;
          }>(
            `SELECT id, org_id, run_id, decision, tool_name, args, snapshot_hash
             FROM app.ai_operations WHERE id=$1`,
            [operationId],
          );
          const row = result.rows[0];
          if (!row) return null;
          return {
            id: row.id,
            orgId: row.org_id,
            runId: row.run_id,
            decision: row.decision,
            toolName: row.tool_name,
            args: row.args,
            snapshotHash: row.snapshot_hash,
          };
        },
      );
    },
  };
}
