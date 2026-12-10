import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  errorCode,
  projectDeny,
  withAppTenant,
  type ProjectScenario,
  type Queryable,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  cloneDatabase,
  dropDatabase,
  migrateDatabase,
  openBackendClient,
  revertMemory0085ForUpgradeTest,
  roleUrl,
} from '../../src/infrastructure/db/testing/provision.js';

// F9 task 2 (spec S3/§4): memory rows are tenant-fenced, strictly private in
// the user scope, matter-fenced in the project scope, and physically follow
// the matter-deletion cascade. All memory text in these tests is synthetic.

type Pools = ReturnType<typeof createPlatformPools>;
type MemoryTable = 'memory_items' | 'memory_settings';

interface Claims {
  orgId: string | null;
  userId: string | null;
}

interface MemoryCorpus {
  memberItemId: string;
  projectItemId: string;
  memberSettingsUserId: string;
}

async function seedMemoryCorpus(
  pools: Pools,
  scenario: ProjectScenario,
): Promise<MemoryCorpus> {
  const corpus = {
    memberItemId: randomUUID(),
    projectItemId: randomUUID(),
    memberSettingsUserId: scenario.users.member,
  };
  await pools.migrator.query(
    `INSERT INTO app.memory_items
       (org_id,id,scope,user_id,project_id,content,source,created_by,updated_by)
     VALUES
       ($1,$2,'user',$3,NULL,'synthetic personal memory','manual',$3,$3),
       ($1,$4,'project',NULL,$5,'synthetic matter memory','manual',$6,$6)`,
    [
      scenario.orgId,
      corpus.memberItemId,
      scenario.users.member,
      corpus.projectItemId,
      scenario.projectId,
      scenario.users.owner,
    ],
  );
  await pools.migrator.query(
    `INSERT INTO app.memory_settings
       (org_id,scope,user_id,project_id,enabled)
     VALUES
       ($1,'user',$2,NULL,false),
       ($1,'project',NULL,$3,false)`,
    [scenario.orgId, scenario.users.member, scenario.projectId],
  );
  return corpus;
}

async function inClaimedTransaction<T>(
  client: Queryable,
  claims: Claims,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('BEGIN');
  await client.query(
    "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
    [claims.orgId ?? '', claims.userId ?? ''],
  );
  try {
    return await fn();
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
  }
}

async function probeMemoryCount(
  client: Queryable,
  claims: Claims,
  table: MemoryTable,
  whereSql: string,
  params: readonly string[],
): Promise<number> {
  const relation =
    table === 'memory_items' ? 'app.memory_items' : 'app.memory_settings';
  return inClaimedTransaction(client, claims, async () => {
    const result = await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM ${relation} WHERE ${whereSql}`,
      [...params],
    );
    return result.rows[0]!.n;
  });
}

async function migratorCount(
  pools: Pools,
  table: MemoryTable,
  whereSql: string,
  params: readonly string[],
): Promise<number> {
  const relation =
    table === 'memory_items' ? 'app.memory_items' : 'app.memory_settings';
  const result = await pools.migrator.query<{ n: number }>(
    `SELECT count(*)::integer AS n FROM ${relation} WHERE ${whereSql}`,
    [...params],
  );
  return result.rows[0]!.n;
}

async function insertMemoryItem(
  pools: Pools,
  input: {
    orgId: string;
    scope: 'user' | 'project';
    userId: string | null;
    projectId: string | null;
    content: string;
    source?: string;
    actorId: string;
  },
) {
  return pools.migrator.query(
    `INSERT INTO app.memory_items
       (org_id,scope,user_id,project_id,content,source,created_by,updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
    [
      input.orgId,
      input.scope,
      input.userId,
      input.projectId,
      input.content,
      input.source ?? 'manual',
      input.actorId,
    ],
  );
}

async function insertMemoryItemError(
  pools: Pools,
  input: Parameters<typeof insertMemoryItem>[1],
): Promise<string> {
  try {
    await insertMemoryItem(pools, input);
    return 'none';
  } catch (error) {
    return errorCode(error);
  }
}

test('0085 memory tables expose the spec shape, constraints, indexes and settings uniqueness', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const columns = await pools.migrator.query(
      `SELECT table_name,column_name,data_type,is_nullable
       FROM information_schema.columns
       WHERE table_schema='app'
         AND table_name IN ('memory_items','memory_settings')
       ORDER BY table_name,ordinal_position`,
    );
    expect(
      columns.rows.map(
        (row: { table_name: string; column_name: string }) =>
          `${row.table_name}.${row.column_name}`,
      ),
    ).toEqual([
      'memory_items.org_id',
      'memory_items.id',
      'memory_items.scope',
      'memory_items.user_id',
      'memory_items.project_id',
      'memory_items.content',
      'memory_items.source',
      'memory_items.source_chat_id',
      'memory_items.created_by',
      'memory_items.updated_by',
      'memory_items.created_at',
      'memory_items.updated_at',
      'memory_settings.org_id',
      'memory_settings.scope',
      'memory_settings.user_id',
      'memory_settings.project_id',
      'memory_settings.enabled',
      'memory_settings.created_at',
      'memory_settings.updated_at',
    ]);

    const indexes = await pools.migrator.query<{
      indexname: string;
      indexdef: string;
    }>(
      `SELECT indexname,indexdef FROM pg_indexes
       WHERE schemaname='app' AND tablename='memory_items'
       ORDER BY indexname`,
    );
    const byName = new Map(
      indexes.rows.map((row) => [row.indexname, row.indexdef]),
    );
    expect(byName.get('memory_items_user_newest')).toContain(
      "WHERE (scope = 'user'::text)",
    );
    expect(byName.get('memory_items_user_newest')).toContain('updated_at DESC');
    expect(byName.get('memory_items_project_newest')).toContain(
      "WHERE (scope = 'project'::text)",
    );
    expect(byName.get('memory_items_project_newest')).toContain(
      'updated_at DESC',
    );

    const valid500 = 'x'.repeat(500);
    const inserted = await insertMemoryItem(pools, {
      orgId: scenario.orgId,
      scope: 'user',
      userId: scenario.users.member,
      projectId: null,
      content: valid500,
      actorId: scenario.users.member,
    });
    expect(inserted.rowCount).toBe(1);
    const generated = await pools.migrator.query<{
      id: string | null;
      created_at: Date | null;
      updated_at: Date | null;
    }>(
      `SELECT id,created_at,updated_at FROM app.memory_items
       WHERE org_id=$1 AND scope='user' AND user_id=$2 AND content=$3`,
      [scenario.orgId, scenario.users.member, valid500],
    );
    expect(generated.rows[0]?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(generated.rows[0]?.created_at).toBeInstanceOf(Date);
    expect(generated.rows[0]?.updated_at).toBeInstanceOf(Date);

    // Duplicate memory text is intentional: consolidation is a user choice,
    // never a database constraint (spec S3).
    const duplicate = await insertMemoryItem(pools, {
      orgId: scenario.orgId,
      scope: 'user',
      userId: scenario.users.member,
      projectId: null,
      content: valid500,
      actorId: scenario.users.member,
    });
    expect(duplicate.rowCount).toBe(1);

    const contentCases = [
      ['501 characters', 'x'.repeat(501)],
      ['leading whitespace', '  synthetic memory'],
      ['trailing whitespace', 'synthetic memory  '],
      ['trailing newline', 'synthetic memory\n'],
      ['carriage return', 'synthetic\rmemory'],
      ['vertical tab', 'synthetic\vmemory'],
      ['unit separator', 'synthetic\x1fmemory'],
      ['delete control', 'synthetic\x7fmemory'],
    ] as const;
    for (const [name, content] of contentCases) {
      expect(
        await insertMemoryItemError(pools, {
          orgId: scenario.orgId,
          scope: 'user',
          userId: scenario.users.member,
          projectId: null,
          content,
          actorId: scenario.users.member,
        }),
        name,
      ).toBe('23514');
    }
    for (const [name, content] of [
      ['LF newlines', 'synthetic\nmemory'],
      ['tabs', 'synthetic\tmemory'],
    ] as const) {
      expect(
        await insertMemoryItemError(pools, {
          orgId: scenario.orgId,
          scope: 'user',
          userId: scenario.users.member,
          projectId: null,
          content,
          actorId: scenario.users.member,
        }),
        name,
      ).toBe('none');
    }

    const xorCases = [
      {
        name: 'both scope ids null',
        input: { scope: 'user' as const, userId: null, projectId: null },
      },
      {
        name: 'both scope ids set',
        input: {
          scope: 'user' as const,
          userId: scenario.users.member,
          projectId: scenario.projectId,
        },
      },
      {
        name: 'user scope carries a project id',
        input: {
          scope: 'user' as const,
          userId: null,
          projectId: scenario.projectId,
        },
      },
      {
        name: 'project scope carries a user id',
        input: {
          scope: 'project' as const,
          userId: scenario.users.member,
          projectId: null,
        },
      },
    ];
    for (const item of xorCases) {
      expect(
        await insertMemoryItemError(pools, {
          orgId: scenario.orgId,
          ...item.input,
          content: 'synthetic xor probe',
          actorId: scenario.users.member,
        }),
        item.name,
      ).toBe('23514');
    }
    expect(
      await insertMemoryItemError(pools, {
        orgId: scenario.orgId,
        scope: 'user',
        userId: scenario.users.member,
        projectId: null,
        content: 'synthetic source probe',
        source: 'system',
        actorId: scenario.users.member,
      }),
      'source enum',
    ).toBe('23514');

    const setting = {
      orgId: scenario.orgId,
      userId: scenario.users.viewer,
    };
    const insertSetting = () =>
      pools.migrator.query(
        `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
         VALUES ($1,'user',$2,NULL,false)`,
        [setting.orgId, setting.userId],
      );
    expect((await insertSetting()).rowCount).toBe(1);
    await expect(insertSetting()).rejects.toMatchObject({ code: '23505' });
  } finally {
    await pools.close();
  }
});

test('memory RLS admits only personal owners and authorized matter members', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  try {
    const scenario = await createProjectScenario(pools);
    await seedMemoryCorpus(pools, scenario);
    const cases = [
      ['personal owner', scenario.users.member, 'user', 1, 1],
      ['org owner reading member personal', scenario.users.owner, 'user', 0, 0],
      ['org admin reading member personal', scenario.users.admin, 'user', 0, 0],
      ['matter owner', scenario.users.owner, 'project', 1, 1],
      ['matter editor', scenario.users.editor, 'project', 1, 1],
      ['matter viewer', scenario.users.viewer, 'project', 1, 1],
      ['plain org member', scenario.users.member, 'project', 0, 0],
      ['org outsider', scenario.users.outsider, 'project', 0, 0],
    ] as const;
    for (const [name, userId, scope, items, settings] of cases) {
      const where =
        scope === 'user'
          ? `scope='user' AND user_id=$1`
          : `scope='project' AND project_id=$1`;
      const target =
        scope === 'user' ? scenario.users.member : scenario.projectId;
      expect(
        await probeMemoryCount(
          appClient,
          { orgId: scenario.orgId, userId },
          'memory_items',
          where,
          [target],
        ),
        `${name}: items`,
      ).toBe(items);
      expect(
        await probeMemoryCount(
          appClient,
          { orgId: scenario.orgId, userId },
          'memory_settings',
          where,
          [target],
        ),
        `${name}: settings`,
      ).toBe(settings);
    }

    // Non-circularity controls: the denied rows exist outside the RLS lane.
    expect(
      await migratorCount(
        pools,
        'memory_items',
        `scope='user' AND user_id=$1`,
        [scenario.users.member],
      ),
    ).toBe(1);
    expect(
      await migratorCount(
        pools,
        'memory_items',
        `scope='project' AND project_id=$1`,
        [scenario.projectId],
      ),
    ).toBe(1);
  } finally {
    appClient.release();
    await pools.close();
  }
});

test('memory write RLS keeps personal writes owner-only and matter writes owner/editor-only', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const insertProjectItem = (userId: string) =>
      withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
        client.query(
          `INSERT INTO app.memory_items
             (org_id,scope,user_id,project_id,content,source,created_by,updated_by)
           VALUES ($1,'project',NULL,$2,'synthetic matter write','manual',$3,$3)`,
          [scenario.orgId, scenario.projectId, userId],
        ),
      );
    expect((await insertProjectItem(scenario.users.owner)).rowCount).toBe(1);
    expect((await insertProjectItem(scenario.users.editor)).rowCount).toBe(1);
    await expect(
      insertProjectItem(scenario.users.viewer),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      insertProjectItem(scenario.users.member),
    ).rejects.toMatchObject({ code: '42501' });

    const insertPersonalItem = (actorId: string, subjectId: string) =>
      withAppTenant(
        pools.app,
        { orgId: scenario.orgId, userId: actorId },
        (client) =>
          client.query(
            `INSERT INTO app.memory_items
             (org_id,scope,user_id,project_id,content,source,created_by,updated_by)
           VALUES ($1,'user',$2,NULL,'synthetic personal write','manual',$3,$3)`,
            [scenario.orgId, subjectId, actorId],
          ),
      );
    expect(
      (await insertPersonalItem(scenario.users.member, scenario.users.member))
        .rowCount,
    ).toBe(1);
    await expect(
      insertPersonalItem(scenario.users.owner, scenario.users.member),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      insertPersonalItem(scenario.users.admin, scenario.users.member),
    ).rejects.toMatchObject({ code: '42501' });

    const insertProjectSetting = (userId: string) =>
      withAppTenant(pools.app, { orgId: scenario.orgId, userId }, (client) =>
        client.query(
          `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
           VALUES ($1,'project',NULL,$2,false)`,
          [scenario.orgId, scenario.projectId],
        ),
      );
    expect((await insertProjectSetting(scenario.users.editor)).rowCount).toBe(
      1,
    );
    await expect(
      insertProjectSetting(scenario.users.viewer),
    ).rejects.toMatchObject({ code: '42501' });
  } finally {
    await pools.close();
  }
});

test('memory RLS negative matrix is uniform for cross-tenant, cross-matter, wall and departure', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const appClient = await pools.app.connect();
  try {
    const scenario = await createProjectScenario(pools);
    const foreign = await createProjectScenario(pools);
    await seedMemoryCorpus(pools, scenario);
    const otherProjectId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(org_id,id,owner_user_id,name)
       VALUES ($1,$2,$3,'other memory matter')`,
      [scenario.orgId, otherProjectId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.project_members(org_id,project_id,user_id,role)
       VALUES ($1,$2,$3,'editor')`,
      [scenario.orgId, otherProjectId, scenario.users.member],
    );
    await projectDeny(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.editor,
      setByUserId: scenario.users.admin,
    });

    const denied = [
      {
        name: 'cross-tenant',
        claims: { orgId: foreign.orgId, userId: foreign.users.owner },
      },
      {
        name: 'cross-matter',
        claims: { orgId: scenario.orgId, userId: scenario.users.member },
      },
      {
        name: 'ethical-wall denied',
        claims: { orgId: scenario.orgId, userId: scenario.users.editor },
      },
    ];
    for (const item of denied) {
      for (const table of ['memory_items', 'memory_settings'] as const) {
        expect(
          await migratorCount(
            pools,
            table,
            `scope='project' AND project_id=$1`,
            [scenario.projectId],
          ),
          `${item.name}: ${table} control exists`,
        ).toBe(1);
        expect(
          await probeMemoryCount(
            appClient,
            item.claims,
            table,
            `scope='project' AND project_id=$1`,
            [scenario.projectId],
          ),
          `${item.name}: ${table} invisible`,
        ).toBe(0);
      }
    }

    // Departed members lose both project visibility and their own personal
    // memory lane even though rows physically remain (F18 owns erasure).
    await pools.migrator.query(
      'DELETE FROM auth.member WHERE organization_id=$1 AND user_id=$2',
      [scenario.orgId, scenario.users.member],
    );
    for (const table of ['memory_items', 'memory_settings'] as const) {
      expect(
        await probeMemoryCount(
          appClient,
          { orgId: scenario.orgId, userId: scenario.users.member },
          table,
          `scope='user' AND user_id=$1`,
          [scenario.users.member],
        ),
        `departed member: personal ${table}`,
      ).toBe(0);
    }
  } finally {
    appClient.release();
    await pools.close();
  }
});

test('missing tenant claims return zero memory rows on fresh and reused connections', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const client = await openBackendClient(services.appUrl);
  try {
    const scenario = await createProjectScenario(pools);
    await seedMemoryCorpus(pools, scenario);
    for (const table of ['memory_items', 'memory_settings'] as const) {
      const fresh = await client.query<{ n: number }>(
        `SELECT count(*)::integer AS n FROM app.${table}`,
      );
      expect(fresh.rows[0]!.n, `fresh connection: ${table}`).toBe(0);
    }

    // Reuse the same connection after a transaction-scoped tenant binding.
    // PostgreSQL restores the unset GUC as an empty string; the NULLIF policy
    // shape must turn that into zero rows rather than a cast error.
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
      [scenario.orgId, scenario.users.member],
    );
    const visible = await client.query<{ n: number }>(
      `SELECT count(*)::integer AS n FROM app.memory_items
       WHERE scope='user' AND user_id=$1`,
      [scenario.users.member],
    );
    expect(visible.rows[0]!.n).toBe(1);
    await client.query('COMMIT');
    for (const table of ['memory_items', 'memory_settings'] as const) {
      const reused = await client.query<{ n: number }>(
        `SELECT count(*)::integer AS n FROM app.${table}`,
      );
      expect(reused.rows[0]!.n, `reused connection: ${table}`).toBe(0);
    }
  } finally {
    await client.end();
    await pools.close();
  }
});

test('project deletion cascades matter memory rows in the same deletion flow and preserves personal memory', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedMemoryCorpus(pools, scenario);
    const deleted = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) =>
        (
          await client.query<{ result: { chatCount: number } | null }>(
            'SELECT ops.project_delete($1,$2,$3,1000) AS result',
            [scenario.orgId, scenario.users.owner, scenario.projectId],
          )
        ).rows[0]?.result,
    );
    expect(deleted).not.toBeNull();
    expect(
      await migratorCount(
        pools,
        'memory_items',
        `scope='project' AND project_id=$1`,
        [scenario.projectId],
      ),
    ).toBe(0);
    expect(
      await migratorCount(
        pools,
        'memory_settings',
        `scope='project' AND project_id=$1`,
        [scenario.projectId],
      ),
    ).toBe(0);
    expect(
      await migratorCount(
        pools,
        'memory_items',
        `scope='user' AND user_id=$1`,
        [scenario.users.member],
      ),
    ).toBe(1);
    expect(
      await migratorCount(
        pools,
        'memory_settings',
        `scope='user' AND user_id=$1`,
        [scenario.users.member],
      ),
    ).toBe(1);
  } finally {
    await pools.close();
  }
});

test(
  '0085/0086/0087 revert rewinds newest-first and concatenated replay restores all memory migrations exactly once',
  { timeout: 240000 },
  async ({ services }) => {
    const cloneName = `lexon_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const adminUrl = new URL(services.migratorUrl);
    adminUrl.username = 'postgres';
    adminUrl.pathname = '/postgres';
    const adminConnection = adminUrl.toString();
    const password = decodeURIComponent(adminUrl.password);
    await cloneDatabase(adminConnection, services.dbName, cloneName);
    try {
      const migratorUrl = roleUrl(
        adminConnection,
        'lexon_migrator',
        password,
        cloneName,
      );
      const shape = async () => {
        const client = await openBackendClient(migratorUrl);
        try {
          const tables = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM information_schema.tables
             WHERE table_schema='app'
               AND table_name IN ('memory_items','memory_settings')`,
          );
          const columns = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             CROSS JOIN LATERAL unnest(p.proargtypes) AS input_type
             WHERE n.nspname='auth' AND p.proname='lexon_ai_actor_facts'
               AND p.pronargs=4`,
          );
          const output = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             CROSS JOIN LATERAL unnest(p.proallargtypes) AS output_type
             WHERE n.nspname='auth' AND p.proname='lexon_ai_actor_facts'
               AND p.pronargs=4`,
          );
          const journal = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM drizzle.__drizzle_migrations
             WHERE created_at IN (1793808000085,1793808000086,1793808000087)`,
          );
          const auditCapture = await client.query<{ count: number }>(
            `SELECT count(*)::integer AS count
             FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
             WHERE n.nspname='auth'
               AND p.proname='lexon_validate_audit_pre_0087'`,
          );
          return {
            tables: tables.rows[0]!.count,
            definerWidth: output.rows[0]!.count - columns.rows[0]!.count,
            journal: journal.rows[0]!.count,
            auditCapture: auditCapture.rows[0]!.count,
          };
        } finally {
          await client.end();
        }
      };

      expect(await shape()).toEqual({
        tables: 2,
        definerWidth: 18,
        journal: 3,
        auditCapture: 1,
      });
      await revertMemory0085ForUpgradeTest(migratorUrl);
      expect(await shape()).toEqual({
        tables: 0,
        definerWidth: 14,
        journal: 0,
        auditCapture: 0,
      });
      await migrateDatabase(migratorUrl);
      expect(await shape()).toEqual({
        tables: 2,
        definerWidth: 18,
        journal: 3,
        auditCapture: 1,
      });
    } finally {
      await dropDatabase(adminConnection, cloneName);
    }
  },
);
