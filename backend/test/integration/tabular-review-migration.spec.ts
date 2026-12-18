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
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F13 task 2: core tabular-review tables are organization-composite,
// fail-closed under ENABLE+FORCE RLS, and expose access only through the
// central claim-bound access definer. All names/questions/values are synthetic.

type Pools = ReturnType<typeof createPlatformPools>;

async function seedReview(
  pools: Pools,
  scenario: ProjectScenario,
  input: { matter?: boolean; creator?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.tabular_reviews
       (org_id,id,matter_id,created_by_user_id,name)
     VALUES ($1,$2,$3,$4,$5)`,
    [
      scenario.orgId,
      id,
      input.matter === false ? null : scenario.projectId,
      input.creator ?? scenario.users.owner,
      'Synthetic review',
    ],
  );
  return id;
}

async function accessLevel(
  pools: Pools,
  input: { orgId: string; reviewId: string; userId: string },
): Promise<string> {
  return withAppTenant(
    pools.app,
    { orgId: input.orgId, userId: input.userId },
    async (client) =>
      (
        await client.query<{ level: string }>(
          'SELECT ops.lexon_tabular_review_access($1,$2,$3) AS level',
          [input.orgId, input.reviewId, input.userId],
        )
      ).rows[0]!.level,
  );
}

async function visibleReviews(
  pools: Pools,
  input: { orgId: string; userId: string },
): Promise<string[]> {
  return withAppTenant(pools.app, input, async (client) =>
    (
      await client.query<{ id: string }>(
        'SELECT id FROM app.tabular_reviews ORDER BY id',
      )
    ).rows.map((row) => row.id),
  );
}

test('0180 exposes the core F13 table shape with composite keys, forced RLS, and fail-closed predicates', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const tables = [
      'tabular_reviews',
      'tabular_columns',
      'tabular_rows',
      'tabular_cells',
      'tabular_runs',
      'tabular_review_shares',
      'tabular_exports',
      'tabular_review_chats',
    ];
    const tableFacts = await pools.migrator.query<{
      table_name: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relname AS table_name,c.relrowsecurity,c.relforcerowsecurity
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='app' AND c.relname=ANY($1::text[]) ORDER BY c.relname`,
      [tables],
    );
    expect(tableFacts.rows).toHaveLength(tables.length);
    for (const row of tableFacts.rows) {
      expect(row.relrowsecurity, row.table_name).toBe(true);
      expect(row.relforcerowsecurity, row.table_name).toBe(true);
    }

    const primaryKeys = await pools.migrator.query<{
      table_name: string;
      columns: string[];
    }>(
      `SELECT c.relname AS table_name,
              array_to_json(array_agg(a.attname ORDER BY k.ord)) AS columns
       FROM pg_constraint con
       JOIN pg_class c ON c.oid=con.conrelid
       JOIN pg_namespace n ON n.oid=c.relnamespace
       JOIN unnest(con.conkey) WITH ORDINALITY k(attnum,ord) ON true
       JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=k.attnum
       WHERE n.nspname='app' AND con.contype='p' AND c.relname=ANY($1::text[])
       GROUP BY c.relname`,
      [tables],
    );
    const keyMap = Object.fromEntries(
      primaryKeys.rows.map((row) => [row.table_name, row.columns]),
    );
    expect(keyMap.tabular_reviews).toEqual(['org_id', 'id']);
    expect(keyMap.tabular_columns).toEqual(['org_id', 'review_id', 'id']);
    expect(keyMap.tabular_rows).toEqual(['org_id', 'review_id', 'id']);
    expect(keyMap.tabular_cells).toEqual([
      'org_id',
      'review_id',
      'row_id',
      'column_id',
    ]);
    expect(keyMap.tabular_runs).toEqual(['org_id', 'review_id', 'id']);
    expect(keyMap.tabular_review_shares).toEqual([
      'org_id',
      'review_id',
      'user_id',
    ]);
    expect(keyMap.tabular_exports).toEqual(['org_id', 'review_id', 'id']);
    expect(keyMap.tabular_review_chats).toEqual([
      'org_id',
      'review_id',
      'chat_id',
    ]);

    const foreignKeys = await pools.migrator.query<{
      table_name: string;
      constraint_name: string;
      columns: string[];
      parent_columns: string[];
    }>(
      `SELECT child.relname AS table_name,con.conname AS constraint_name,
              array_to_json(array_agg(att.attname ORDER BY k.ord)) AS columns,
              array_to_json(array_agg(patt.attname ORDER BY k.ord)) AS parent_columns
       FROM pg_constraint con
       JOIN pg_class child ON child.oid=con.conrelid
       JOIN pg_namespace n ON n.oid=child.relnamespace
       JOIN unnest(con.conkey) WITH ORDINALITY k(attnum,ord) ON true
       JOIN pg_attribute att ON att.attrelid=con.conrelid AND att.attnum=k.attnum
       JOIN unnest(con.confkey) WITH ORDINALITY pk(pattnum,ord) ON pk.ord=k.ord
       JOIN pg_attribute patt ON patt.attrelid=con.confrelid AND patt.attnum=pk.pattnum
       WHERE n.nspname='app' AND con.contype='f' AND child.relname LIKE 'tabular%'
       GROUP BY child.relname,con.conname`,
    );
    expect(foreignKeys.rows.length).toBeGreaterThan(0);
    for (const fk of foreignKeys.rows) {
      expect(fk.columns, fk.constraint_name).toContain('org_id');
      expect(fk.parent_columns, fk.constraint_name).toContain('org_id');
    }

    const policies = await pools.migrator.query<{
      tablename: string;
      qual: string | null;
      with_check: string | null;
    }>(
      `SELECT tablename,qual,with_check FROM pg_policies
       WHERE schemaname='app' AND tablename LIKE 'tabular%'`,
    );
    expect(policies.rows.length).toBeGreaterThan(0);
    for (const policy of policies.rows) {
      if (policy.tablename.endsWith('_internal')) continue;
      const expression = `${policy.qual ?? ''} ${policy.with_check ?? ''}`;
      if (expression.includes('true')) continue; // lexon_migrator service lanes are intentionally broad.
      expect(expression, policy.tablename).toContain('NULLIF');
      expect(expression, policy.tablename).toContain('current_setting');
    }
  } finally {
    await pools.close();
  }
});

test('matter review access follows F6 owner/editor/viewer and ethical-wall denial', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.owner,
      }),
    ).resolves.toBe('owner');
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.editor,
      }),
    ).resolves.toBe('editor');
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.viewer,
      }),
    ).resolves.toBe('viewer');
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.member,
      }),
    ).resolves.toBe('none');

    await projectDeny(pools.migrator, {
      orgId: scenario.orgId,
      projectId: scenario.projectId,
      userId: scenario.users.editor,
      setByUserId: scenario.users.owner,
    });
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.editor,
      }),
    ).resolves.toBe('none');
    await expect(
      visibleReviews(pools, {
        orgId: scenario.orgId,
        userId: scenario.users.editor,
      }),
    ).resolves.not.toContain(reviewId);
  } finally {
    await pools.close();
  }
});

test('standalone review access is creator/share only, revocable, org-member-bound, and never admin-escalated', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario, {
      matter: false,
      creator: scenario.users.member,
    });
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.member,
      }),
    ).resolves.toBe('owner');
    // Org owner/admin have no implicit access to standalone reviews.
    for (const userId of [scenario.users.owner, scenario.users.admin])
      await expect(
        accessLevel(pools, { orgId: scenario.orgId, reviewId, userId }),
      ).resolves.toBe('none');

    await pools.migrator.query(
      `INSERT INTO app.tabular_review_shares
         (org_id,review_id,user_id,role,granted_by_user_id)
       VALUES ($1,$2,$3,'viewer',$4)`,
      [scenario.orgId, reviewId, scenario.users.viewer, scenario.users.member],
    );
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.viewer,
      }),
    ).resolves.toBe('viewer');
    await pools.migrator.query(
      'DELETE FROM app.tabular_review_shares WHERE org_id=$1 AND review_id=$2 AND user_id=$3',
      [scenario.orgId, reviewId, scenario.users.viewer],
    );
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.viewer,
      }),
    ).resolves.toBe('none');
    await expect(
      accessLevel(pools, {
        orgId: scenario.orgId,
        reviewId,
        userId: scenario.users.outsider,
      }),
    ).resolves.toBe('none');
  } finally {
    await pools.close();
  }
});

test('cross-tenant selects and cross-organization child rows are rejected', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const foreign = await createProjectScenario(pools);
    const foreignOrg = foreign.orgId;
    const foreignUser = foreign.users.owner;
    await expect(
      visibleReviews(pools, { orgId: foreignOrg, userId: foreignUser }),
    ).resolves.not.toContain(reviewId);
    const crossOrgColumn = await pools.migrator
      .query(
        `INSERT INTO app.tabular_columns
           (org_id,review_id,id,position,label,question,output_type)
         VALUES ($1,$2,$3,0,'Synthetic label','Synthetic question','text')`,
        [foreignOrg, reviewId, randomUUID()],
      )
      .then(() => 'none')
      .catch((error: unknown) => errorCode(error));
    expect(crossOrgColumn).toBe('23503');

    // No app context is fail-closed even for a row that exists.
    const noContext = await pools.app.query<{ count: string }>(
      'SELECT count(*) FROM app.tabular_reviews',
    );
    expect(Number(noContext.rows[0]!.count)).toBe(0);
  } finally {
    await pools.close();
  }
});

test('column reorder positions are deferrable inside one transaction', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const first = randomUUID();
    const second = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.tabular_columns
         (org_id,review_id,id,position,label,question,output_type)
       VALUES ($1,$2,$3,0,'First','Synthetic question','text'),
              ($1,$2,$4,1,'Second','Synthetic question','text')`,
      [scenario.orgId, reviewId, first, second],
    );
    const client = await pools.migrator.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE app.tabular_columns SET position=1 WHERE org_id=$1 AND review_id=$2 AND id=$3',
        [scenario.orgId, reviewId, first],
      );
      await client.query(
        'UPDATE app.tabular_columns SET position=0 WHERE org_id=$1 AND review_id=$2 AND id=$3',
        [scenario.orgId, reviewId, second],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const positions = await pools.migrator.query<{
      id: string;
      position: number;
    }>(
      'SELECT id,position FROM app.tabular_columns WHERE org_id=$1 AND review_id=$2 ORDER BY position',
      [scenario.orgId, reviewId],
    );
    expect(positions.rows.map((row) => row.id)).toEqual([second, first]);
  } finally {
    await pools.close();
  }
});

test('cross-tenant application writes cannot insert, update, or delete an existing review tree', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const foreign = await createProjectScenario(pools);
    const reviewId = await seedReview(pools, scenario);
    const writeError = await withAppTenant(
      pools.app,
      { orgId: foreign.orgId, userId: foreign.users.owner },
      async (client) => {
        const update = await client.query(
          'UPDATE app.tabular_reviews SET name=$3 WHERE org_id=$1 AND id=$2',
          [scenario.orgId, reviewId, 'Cross-tenant overwrite'],
        );
        const remove = await client.query(
          'DELETE FROM app.tabular_reviews WHERE org_id=$1 AND id=$2',
          [scenario.orgId, reviewId],
        );
        expect(update.rowCount).toBe(0);
        expect(remove.rowCount).toBe(0);
        return client
          .query(
            `INSERT INTO app.tabular_columns
               (org_id,review_id,id,position,label,question,output_type)
             VALUES ($1,$2,$3,0,'Cross','Synthetic question','text')`,
            [foreign.orgId, reviewId, randomUUID()],
          )
          .then(() => 'none')
          .catch((error: unknown) => errorCode(error));
      },
    );
    expect(writeError).toBe('42501');
    const unchanged = await pools.migrator.query<{ name: string }>(
      'SELECT name FROM app.tabular_reviews WHERE org_id=$1 AND id=$2',
      [scenario.orgId, reviewId],
    );
    expect(unchanged.rows[0]!.name).toBe('Synthetic review');
  } finally {
    await pools.close();
  }
});

test('0181 rejects fractional tabular audit counts in lockstep with the zod twin', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await expect(
      pools.migrator.query(
        `INSERT INTO ops.audit_events
           (event_id,version,type,occurred_at,outcome,actor_user_id,org_id,metadata)
         VALUES ($1,1,'tabular.review_action.v1',clock_timestamp(),'success',$2,$3,$4::jsonb)`,
        [
          randomUUID(),
          scenario.users.owner,
          scenario.orgId,
          JSON.stringify({
            action: 'run_start',
            reviewId: randomUUID(),
            targetCellCount: 0.5,
          }),
        ],
      ),
    ).rejects.toMatchObject({ code: '23514' });
  } finally {
    await pools.close();
  }
});
