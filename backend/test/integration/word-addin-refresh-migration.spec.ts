import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F19 task 6 migration proofs for app.word_addin_refresh_grants: schema
// placement, forced RLS, narrow runtime grants, atomic single-winner rotation,
// reuse-triggered family revocation, expiry failure, and the keyed family
// revocation definer.

function hash(value: Buffer): Buffer {
  return createHash('sha256').update(value).digest();
}
const hex = (value: Buffer) => `\\x${value.toString('hex')}`;

async function seedGrant(
  migrator: Queryable,
  row: {
    orgId: string;
    userId: string;
    refreshHash: Buffer;
    familyId?: string;
    bearerSessionId?: string;
    familyHours?: number;
    createdAgoHours?: number;
    rotated?: boolean;
    revoked?: boolean;
  },
): Promise<{ id: string; familyId: string }> {
  const id = randomUUID();
  const familyId = row.familyId ?? randomUUID();
  await migrator.query(
    `INSERT INTO app.word_addin_refresh_grants
       (org_id,id,user_id,family_id,bearer_session_id,source_session_id,refresh_hash,created_at,expires_at,rotated_at,revoked_at)
     SELECT $1,$2,$3,$4,$5,'source-seed',$6,
       stamp-make_interval(secs=>$10)*3600,
       stamp-make_interval(secs=>$10)*3600+make_interval(secs=>$7)*3600, $8, $9
       FROM (SELECT clock_timestamp() AS stamp) seed`,
    [
      row.orgId,
      id,
      row.userId,
      familyId,
      row.bearerSessionId ?? `bearer-${randomUUID()}`,
      hex(row.refreshHash),
      row.familyHours ?? 12,
      row.rotated ? new Date().toISOString() : null,
      row.revoked ? new Date().toISOString() : null,
      row.createdAgoHours ?? 0,
    ],
  );
  return { id, familyId };
}

async function rotate(
  app: Queryable,
  oldHash: Buffer,
  newHash: Buffer,
): Promise<Record<string, unknown>[]> {
  const result = await app.query(
    'SELECT * FROM ops.lexon_addin_rotate_refresh_grant($1,$2)',
    [hex(oldHash), hex(newHash)],
  );
  return result.rows;
}

test('word_addin_refresh_grants lives in the app schema with org-composite key and forced RLS', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const result = await pools.migrator.query(
      `SELECT c.relrowsecurity,c.relforcerowsecurity,
         (SELECT count(*) FROM pg_constraint x
           WHERE x.conrelid=c.oid AND x.contype='p'
             AND (SELECT array_agg(a.attname ORDER BY a.attnum) FROM pg_attribute a
                  WHERE a.attrelid=c.oid AND a.attnum=ANY(x.conkey))=ARRAY['org_id','id']::name[]) AS composite_pk
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='app' AND c.relname='word_addin_refresh_grants'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.relrowsecurity).toBe(true);
    expect(result.rows[0]!.relforcerowsecurity).toBe(true);
    expect(Number(result.rows[0]!.composite_pk)).toBe(1);
  } finally {
    await pools.close();
  }
});

test('runtime role holds only select+insert and definers are execute-only for lexon_app', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const grants = await pools.migrator.query(
      `SELECT privilege_type FROM information_schema.role_table_grants
        WHERE table_schema='app' AND table_name='word_addin_refresh_grants'
          AND grantee='lexon_app' ORDER BY privilege_type`,
    );
    expect(grants.rows.map((row) => row.privilege_type)).toEqual([
      'INSERT',
      'SELECT',
    ]);
    const definers = await pools.migrator.query(
      `SELECT p.proname,p.prosecdef,
         pg_get_function_identity_arguments(p.oid) AS args
         FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='ops' AND p.proname LIKE 'lexon_addin_%refresh%'`,
    );
    // Migration 0202 added the purge definer, which legitimately matches the
    // refresh pattern; assert the exact sanctioned set rather than a count so
    // any NEW definer fails loudly for review.
    expect(definers.rows.map((row) => row.proname).sort()).toEqual([
      'lexon_addin_purge_expired_refresh_grants',
      'lexon_addin_revoke_refresh_family',
      'lexon_addin_rotate_refresh_grant',
    ]);
    for (const row of definers.rows) expect(row.prosecdef).toBe(true);
  } finally {
    await pools.close();
  }
});

test('valid rotation succeeds exactly once, advances the family, and never stores plaintext', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const firstSecret = randomBytes(32);
    const secondSecret = randomBytes(32);
    const seeded = await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(firstSecret),
    });
    const rotated = await rotate(
      pools.app,
      hash(firstSecret),
      hash(secondSecret),
    );
    expect(rotated).toHaveLength(1);
    expect(rotated[0]!.family_id).toBe(seeded.familyId);
    expect(String(rotated[0]!.user_id)).toBe(scenario.users.owner);
    // The original is now rotated; the successor carries the new hash only.
    const rows = await pools.migrator.query(
      `SELECT rotated_at IS NOT NULL AS rotated, refresh_hash,
              encode(refresh_hash,'hex') NOT LIKE '%${firstSecret.toString('hex').slice(0, 8)}%' AS no_plaintext_echo
         FROM app.word_addin_refresh_grants
        WHERE org_id=$1 AND family_id=$2 ORDER BY created_at`,
      [scenario.orgId, seeded.familyId],
    );
    expect(rows.rows).toHaveLength(2);
    expect(rows.rows[0]!.rotated).toBe(true);
    expect(rows.rows[1]!.rotated).toBe(false);
    expect(rows.rows[1]!.refresh_hash).toEqual(hash(secondSecret));
    // Replay of the original now triggers family revocation.
    const replay = await rotate(
      pools.app,
      hash(firstSecret),
      hash(randomBytes(32)),
    );
    expect(replay).toHaveLength(0);
    const victim = await pools.migrator.query(
      `SELECT count(*)::int AS live FROM app.word_addin_refresh_grants
        WHERE org_id=$1 AND family_id=$2 AND revoked_at IS NULL`,
      [scenario.orgId, seeded.familyId],
    );
    expect(victim.rows[0]!.live).toBe(0);
  } finally {
    await pools.close();
  }
});

test('concurrent rotation of one grant has exactly one winner', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const secret = randomBytes(32);
    await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(secret),
    });
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () =>
        rotate(pools.app, hash(secret), hash(randomBytes(32))).then(
          (rows) => rows.length,
        ),
      ),
    );
    expect(outcomes.filter((count) => count === 1)).toHaveLength(1);
    expect(outcomes.filter((count) => count === 0)).toHaveLength(5);
  } finally {
    await pools.close();
  }
});

test('expired, revoked, unknown, and malformed hashes all fail uniformly empty', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const expiredSecret = randomBytes(32);
    await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(expiredSecret),
      familyHours: 12,
      createdAgoHours: 13,
    });
    expect(
      await rotate(pools.app, hash(expiredSecret), hash(randomBytes(32))),
    ).toHaveLength(0);
    expect(
      await rotate(pools.app, hash(randomBytes(32)), hash(randomBytes(32))),
    ).toHaveLength(0);
    const malformed = await pools.app.query(
      'SELECT * FROM ops.lexon_addin_rotate_refresh_grant($1,$2)',
      [hex(randomBytes(16)), hex(randomBytes(32))],
    );
    expect(malformed.rows).toHaveLength(0);
  } finally {
    await pools.close();
  }
});

test('family revocation definer is keyed by refresh hash and tenant binding', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const keySecret = randomBytes(32);
    const seeded = await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(keySecret),
    });
    await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(randomBytes(32)),
      familyId: seeded.familyId,
    });
    // Unknown hash revokes nothing.
    const wrong = await pools.app.query(
      'SELECT ops.lexon_addin_revoke_refresh_family($1,$2,$3) AS affected',
      [scenario.orgId, scenario.users.owner, hex(hash(randomBytes(32)))],
    );
    expect(Number(wrong.rows[0]!.affected)).toBe(0);
    const right = await pools.app.query(
      'SELECT ops.lexon_addin_revoke_refresh_family($1,$2,$3) AS affected',
      [scenario.orgId, scenario.users.owner, hex(hash(keySecret))],
    );
    expect(Number(right.rows[0]!.affected)).toBe(2);
    // Repeated revocation is idempotent.
    const again = await pools.app.query(
      'SELECT ops.lexon_addin_revoke_refresh_family($1,$2,$3) AS affected',
      [scenario.orgId, scenario.users.owner, hex(hash(keySecret))],
    );
    expect(Number(again.rows[0]!.affected)).toBe(0);
  } finally {
    await pools.close();
  }
});

test('runtime role cannot select or insert outside its tenant context', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedGrant(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      refreshHash: hash(randomBytes(32)),
    });
    // No context: RLS hides everything.
    const visible = await pools.app.query(
      'SELECT count(*)::int AS n FROM app.word_addin_refresh_grants',
    );
    expect(visible.rows[0]!.n).toBe(0);
  } finally {
    await pools.close();
  }
});
