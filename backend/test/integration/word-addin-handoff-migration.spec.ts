import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F19 task 4 migration proofs for app.word_addin_handoff_tickets: schema
// placement, org-composite key, hash uniqueness, forced RLS fail-closed
// behavior, narrow runtime grants, and the fixed-search-path atomic
// consumption definer (single-winner races, wrong hashes, expiry, replay).

function hash(value: Buffer): Buffer {
  return createHash('sha256').update(value).digest();
}

async function seedTicket(
  migrator: Queryable,
  row: {
    orgId: string;
    userId: string;
    ticketHash: Buffer;
    ttlSeconds?: number;
    consumed?: boolean;
    createdAgoSeconds?: number;
  },
): Promise<string> {
  const id = randomUUID();
  const ttl = row.ttlSeconds ?? 60;
  const age = row.createdAgoSeconds ?? 0;
  await migrator.query(
    `INSERT INTO app.word_addin_handoff_tickets
       (org_id,id,user_id,source_session_id,ticket_hash,state_hash,created_at,expires_at,consumed_at)
     SELECT $1,$2,$3,'session-seed',$4,$5,
       stamp-make_interval(secs=>$8),
       stamp-make_interval(secs=>$8)+make_interval(secs=>$6),$7
       FROM (SELECT clock_timestamp() AS stamp) seed`,
    [
      row.orgId,
      id,
      row.userId,
      `\\x${row.ticketHash.toString('hex')}`,
      `\\x${hash(randomBytes(32)).toString('hex')}`,
      ttl,
      row.consumed ? new Date().toISOString() : null,
      age,
    ],
  );
  return id;
}

test('word_addin_handoff_tickets lives in the app schema with org-composite key and forced RLS', async ({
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
        WHERE n.nspname='app' AND c.relname='word_addin_handoff_tickets'`,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]!.relrowsecurity).toBe(true);
    expect(result.rows[0]!.relforcerowsecurity).toBe(true);
    expect(Number(result.rows[0]!.composite_pk)).toBe(1);
  } finally {
    await pools.close();
  }
});

test('ticket_hash is unique and rows never store plaintext', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const ticketHash = hash(randomBytes(32));
    await seedTicket(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      ticketHash,
    });
    await expect(
      seedTicket(pools.migrator, {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
        ticketHash,
      }),
    ).rejects.toThrow(/unique/i);
    const columns = await pools.migrator.query(
      `SELECT data_type FROM information_schema.columns
        WHERE table_schema='app' AND table_name='word_addin_handoff_tickets'
          AND column_name='ticket_hash'`,
    );
    expect(columns.rows[0]!.data_type).toBe('bytea');
  } finally {
    await pools.close();
  }
});

test('runtime role cannot select or insert outside its bound tenant context', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const ticketHash = hash(randomBytes(32));
    await seedTicket(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      ticketHash,
    });
    // Correct context sees only its own row.
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) => {
        const visible = await client.query(
          'SELECT count(*)::int AS n FROM app.word_addin_handoff_tickets',
        );
        expect(visible.rows[0]!.n).toBe(1);
      },
    );
    // Wrong user context fails closed to zero rows.
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.member },
      async (client) => {
        const visible = await client.query(
          'SELECT count(*)::int AS n FROM app.word_addin_handoff_tickets',
        );
        expect(visible.rows[0]!.n).toBe(0);
        await expect(
          client.query(
            `INSERT INTO app.word_addin_handoff_tickets
               (org_id,user_id,source_session_id,ticket_hash,state_hash,expires_at)
             VALUES ($1,$2,'s',decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'),
               clock_timestamp()+interval '60 seconds')`,
            [scenario.orgId, scenario.users.owner],
          ),
        ).rejects.toMatchObject({ code: '42501' });
      },
    );
  } finally {
    await pools.close();
  }
});

test('runtime role has no direct UPDATE or DELETE grant on the table', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const grants = await pools.migrator.query(
      `SELECT privilege_type FROM information_schema.role_table_grants
        WHERE table_schema='app' AND table_name='word_addin_handoff_tickets'
          AND grantee='lexon_app'`,
    );
    const privileges = grants.rows.map((row) => row.privilege_type).sort();
    expect(privileges).toEqual(['INSERT', 'SELECT']);
  } finally {
    await pools.close();
  }
});

test('consumption definer is fixed-search-path, definer-owned, and executable only by lexon_app', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const fn = await pools.migrator.query(
      `SELECT p.prosecdef,p.proconfig,r.rolname AS owner
         FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
         JOIN pg_roles r ON r.oid=p.proowner
        WHERE n.nspname='ops' AND p.proname='lexon_addin_consume_handoff_ticket'`,
    );
    expect(fn.rows).toHaveLength(1);
    expect(fn.rows[0]!.prosecdef).toBe(true);
    expect(fn.rows[0]!.owner).toBe('lexon_migrator');
    expect(fn.rows[0]!.proconfig?.join(' ') ?? '').toContain('search_path');
    const acl = await pools.migrator.query(
      `SELECT grantee,privilege_type FROM information_schema.role_routine_grants
        WHERE specific_schema='ops' AND routine_name='lexon_addin_consume_handoff_ticket'`,
    );
    const executable = acl.rows
      .filter((row) => row.privilege_type === 'EXECUTE')
      .map((row) => row.grantee);
    expect(executable).toEqual(['lexon_app']);
  } finally {
    await pools.close();
  }
});

test('consumption is atomic: exactly one concurrent race winner, replay returns nothing', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const ticket = randomBytes(32);
    const ticketHash = hash(ticket);
    await seedTicket(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      ticketHash,
    });
    const hex = `\\x${ticketHash.toString('hex')}`;
    const consume = () =>
      pools.app.query(
        'SELECT * FROM ops.lexon_addin_consume_handoff_ticket($1::bytea)',
        [hex],
      );
    const [first, second] = await Promise.all([consume(), consume()]);
    const winners = [first, second].filter((result) => result.rowCount === 1);
    expect(winners).toHaveLength(1);
    const winner = winners[0]!;
    expect(winner.rows[0]!.org_id).toBe(scenario.orgId);
    expect(winner.rows[0]!.user_id).toBe(scenario.users.owner);
    // Replay now returns nothing — the ticket is single-use.
    const replay = await consume();
    expect(replay.rowCount).toBe(0);
  } finally {
    await pools.close();
  }
});

test('wrong hashes, expired tickets, and malformed input fail closed uniformly', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const expiredHash = hash(randomBytes(32));
    await seedTicket(pools.migrator, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      ticketHash: expiredHash,
      ttlSeconds: 50,
      createdAgoSeconds: 70,
    });
    const wrong = await pools.app.query(
      'SELECT * FROM ops.lexon_addin_consume_handoff_ticket($1::bytea)',
      [`\\x${hash(randomBytes(32)).toString('hex')}`],
    );
    expect(wrong.rowCount).toBe(0);
    const expired = await pools.app.query(
      'SELECT * FROM ops.lexon_addin_consume_handoff_ticket($1::bytea)',
      [`\\x${expiredHash.toString('hex')}`],
    );
    expect(expired.rowCount).toBe(0);
    const malformed = await pools.app.query(
      'SELECT * FROM ops.lexon_addin_consume_handoff_ticket(NULL::bytea)',
    );
    expect(malformed.rowCount).toBe(0);
  } finally {
    await pools.close();
  }
});

test('TTL check constraint rejects tickets living beyond 60 seconds', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await expect(
      pools.migrator.query(
        `INSERT INTO app.word_addin_handoff_tickets
           (org_id,id,user_id,source_session_id,ticket_hash,state_hash,expires_at)
         VALUES ($1,$2,$3,'s',decode(repeat('ab',32),'hex'),decode(repeat('cd',32),'hex'),
           clock_timestamp()+interval '61 seconds')`,
        [scenario.orgId, randomUUID(), scenario.users.owner],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pools.close();
  }
});
