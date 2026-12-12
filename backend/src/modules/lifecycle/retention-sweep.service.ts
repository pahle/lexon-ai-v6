import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';

const resultSchema = z.strictObject({
  organizations: z.number().int().min(0),
  warningItemsCreated: z.number().int().min(0),
  executed: z.number().int().min(0),
  held: z.number().int().min(0),
  cancelled: z.number().int().min(0),
  failed: z.number().int().min(0),
  failedOrganizations: z.number().int().min(0),
});
export type RetentionSweepResult = z.infer<typeof resultSchema>;
const serviceLaneOrg = '00000000-0000-4000-8000-000000000000';

@Injectable()
export class RetentionSweepService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix: string,
  ) {}

  async sweep(now: Date, batchLimit = 100): Promise<RetentionSweepResult> {
    return this.database.withTenant({ orgId: serviceLaneOrg }, async (tx) => {
      const { client } = requireSession(tx);
      const result = await client.query<{ result: unknown }>(
        'SELECT ops.retention_sweep_all($1,$2,$3) AS result',
        [now, this.queuePrefix, batchLimit],
      );
      return resultSchema.parse(result.rows[0]?.result);
    });
  }
}
