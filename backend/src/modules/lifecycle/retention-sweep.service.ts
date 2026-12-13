import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { RunStreams } from '../../infrastructure/queue/run-streams.js';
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
const keyListSchema = z.array(z.string().min(1).max(512)).max(1000);
export type RetentionSweepResult = z.infer<typeof resultSchema>;
const serviceLaneOrg = '00000000-0000-4000-8000-000000000000';

@Injectable()
export class RetentionSweepService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix: string,
    private readonly streams?: Pick<RunStreams, 'removeKeys'>,
  ) {}

  async sweep(now: Date, batchLimit = 100): Promise<RetentionSweepResult> {
    const result = await this.database.withTenant(
      { orgId: serviceLaneOrg },
      async (tx) => {
        const { client } = requireSession(tx);
        const query = await client.query<{ result: unknown }>(
          'SELECT ops.retention_sweep_all($1,$2,$3) AS result',
          [now, this.queuePrefix, batchLimit],
        );
        return resultSchema.parse(query.rows[0]?.result);
      },
    );
    await this.#cleanupArtifactKeys();
    return result;
  }

  async #cleanupArtifactKeys(): Promise<void> {
    if (!this.streams) return;
    for (;;) {
      const rows = await this.database.withTenant(
        { orgId: serviceLaneOrg },
        async (tx) => {
          const { client } = requireSession(tx);
          const result = await client.query<{
            work_id: string;
            org_id: string;
            stream_keys: unknown;
            cache_keys: unknown;
          }>(
            'SELECT * FROM ops.retention_ai_artifact_key_cleanup_batch($1)',
            [100],
          );
          return result.rows;
        },
      );
      if (rows.length === 0) return;
      for (const row of rows) {
        const keys = [
          ...keyListSchema.parse(row.stream_keys),
          ...keyListSchema.parse(row.cache_keys),
        ];
        await this.streams.removeKeys(keys);
        await this.database.withTenant(
          { orgId: serviceLaneOrg },
          async (tx) => {
            const { client } = requireSession(tx);
            await client.query(
              'SELECT ops.retention_ai_artifact_key_cleanup_complete($1,$2)',
              [row.org_id, row.work_id],
            );
          },
        );
      }
      if (rows.length < 100) return;
    }
  }
}
