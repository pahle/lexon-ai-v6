import {
  requireSession,
  type TenantDatabase,
} from '../../infrastructure/db/index.js';
import type {
  OutcomeCaller,
  OutcomeOperationPort,
} from './addin-outcome.service.js';

/** Tenant-scoped bridge for insertion outcome reports. Only identifiers and
 * the bounded outcome JSON leave or enter the database — never document text. */
export function createOutcomeOperationsAdapter(dependencies: {
  database: TenantDatabase;
}): OutcomeOperationPort {
  return {
    async loadForOutcome(caller: OutcomeCaller, operationId: string) {
      return dependencies.database.withTenant(caller, async (tx) => {
        const result = await requireSession(tx).client.query<{
          id: string;
          org_id: string;
          run_id: string;
          initiating_user_id: string;
          decision: string | null;
          tool_name: string;
          result: unknown;
        }>(
          `SELECT o.id,o.org_id,o.run_id,r.initiating_user_id,o.decision,o.tool_name,o.result
           FROM app.ai_operations o JOIN app.ai_runs r ON r.org_id=o.org_id AND r.id=o.run_id
           WHERE o.org_id=$1 AND o.id=$2`,
          [caller.orgId, operationId],
        );
        const row = result.rows[0];
        return row
          ? {
              id: row.id,
              orgId: row.org_id,
              runId: row.run_id,
              userId: row.initiating_user_id,
              decision: row.decision,
              toolName: row.tool_name,
              result: row.result,
            }
          : null;
      });
    },
    async recordOutcome(
      caller: OutcomeCaller,
      operationId: string,
      outcome: Record<string, unknown>,
    ) {
      return dependencies.database.withTenant(caller, async (tx) => {
        const result = await requireSession(tx).client.query(
          `UPDATE app.ai_operations
           SET result=jsonb_set(result,'{clientOutcome}',$3::jsonb,true)
           WHERE org_id=$1 AND id=$2 AND result ? 'recorded'
             AND NOT (result ? 'clientOutcome')`,
          [caller.orgId, operationId, JSON.stringify(outcome)],
        );
        return result.rowCount === 1
          ? ('recorded' as const)
          : ('conflict' as const);
      });
    },
  };
}
