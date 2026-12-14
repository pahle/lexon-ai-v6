import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';

test('message_subagent_activity migration stores bounded canonical activity rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const table = await pools.migrator.query<{ present: string | null }>(
      "SELECT to_regclass('app.message_subagent_activity')::text AS present",
    );
    expect(table.rows[0]?.present).toBe('app.message_subagent_activity');
    const columns = await pools.migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name,data_type,is_nullable
       FROM information_schema.columns
       WHERE table_schema='app' AND table_name='message_subagent_activity'
       ORDER BY ordinal_position`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'org_id',
      'message_id',
      'activity_seq',
      'delegation_id',
      'operation_id',
      'child_run_id',
      'title',
      'effort',
      'model',
      'status',
      'step_count',
      'duration_ms',
      'task',
      'activity',
      'brief',
      'document_ids',
      'created_at',
    ]);
  } finally {
    await pools.close();
  }
});
