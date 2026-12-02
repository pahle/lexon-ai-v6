import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import {
  cloneDatabase,
  dropDatabase,
  openBackendClient,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';

test('dropDatabase drains surviving backends before the forced drop', async ({
  services,
}) => {
  const base = new URL(services.migratorUrl);
  const password = decodeURIComponent(base.password);
  const adminUrl = roleUrl(
    services.migratorUrl,
    'postgres',
    password,
    'postgres',
  );
  const clone = `lexon_test_${randomBytes(8).toString('hex')}`;
  await cloneDatabase(adminUrl, `lexon_test_${services.runId}`, clone);
  // A client held open across teardown: pool.end() counts its release while
  // the socket close is still in flight, so the forced drop can reach its
  // backend first and deliver FATAL 57P01 as an uncaught socket error.
  const survivor = await openBackendClient(
    roleUrl(adminUrl, 'lexon_migrator', password, clone),
  );
  let terminated: string | undefined;
  survivor.on('error', (error: Error & { code?: string }) => {
    terminated = error.code;
  });
  try {
    const drop = dropDatabase(adminUrl, clone);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(terminated).toBeUndefined();
    await expect(survivor.query('SELECT 1')).resolves.toBeDefined();
    await survivor.end();
    await drop;
    const check = await openBackendClient(adminUrl);
    try {
      const { rows } = await check.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM pg_database WHERE datname=$1',
        [clone],
      );
      expect(rows[0]!.n).toBe(0);
    } finally {
      await check.end();
    }
  } finally {
    await survivor.end().catch(() => undefined);
  }
});
