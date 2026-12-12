import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  withAppTenant,
} from '../../src/infrastructure/db/testing/project-fixture.js';
// F11 T7 (spec S9): user_feature_settings enforces self-access RLS — users
// read and write only their own rows, other users' rows are invisible, and
// cross-user inserts are rejected by the WITH CHECK clause. Rows seed as
// lexon_migrator; every claim runs as lexon_app with tenant claims bound.
test('users read only their own feature settings rows', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const migrator = await pools.migrator.connect();
    try {
      await migrator.query(
        `INSERT INTO app.user_feature_settings(org_id,user_id,feature,enabled)
         VALUES ($1,$2,'web_research',true),($1,$3,'web_research',false)`,
        [scenario.orgId, scenario.users.owner, scenario.users.editor],
      );
    } finally {
      migrator.release();
    }
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (c) => {
        const rows = await c.query(
          `SELECT user_id, enabled FROM app.user_feature_settings
           WHERE org_id = $1 AND feature = 'web_research'`,
          [scenario.orgId],
        );
        expect(rows.rows).toEqual([
          { user_id: scenario.users.owner, enabled: true },
        ]);
      },
    );
  } finally {
    await pools.close();
  }
});
test('cross-user inserts are rejected by the self-access policy', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    // The rejection aborts its transaction — expected failures and successful
    // writes therefore run in separate withAppTenant blocks.
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (c) => {
        await expect(
          c.query(
            `INSERT INTO app.user_feature_settings(org_id,user_id,feature,enabled)
             VALUES ($1,$2,'web_research',true)`,
            [scenario.orgId, scenario.users.editor],
          ),
        ).rejects.toMatchObject({
          // 42501 insufficient_privilege: the self-access WITH CHECK
          // rejects rows whose user_id is not the app user.
          code: '42501',
        });
      },
    );
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (c) => {
        const own = await c.query(
          `INSERT INTO app.user_feature_settings(org_id,user_id,feature,enabled)
           VALUES ($1,$2,'web_research',true)
           ON CONFLICT (org_id,user_id,feature) DO UPDATE SET enabled = true
           RETURNING enabled`,
          [scenario.orgId, scenario.users.owner],
        );
        expect(own.rows).toEqual([{ enabled: true }]);
      },
    );
  } finally {
    await pools.close();
  }
});
test('cross-tenant rows are invisible even for the same user shape', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const migrator = await pools.migrator.connect();
    const foreignOrg = '00000000-0000-4000-8000-0000000000aa';
    try {
      await migrator.query(
        `INSERT INTO app.user_feature_settings(org_id,user_id,feature,enabled)
         VALUES ($1,$2,'web_research',true)`,
        [foreignOrg, scenario.users.owner],
      );
    } finally {
      migrator.release();
    }
    await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (c) => {
        const rows = await c.query(
          `SELECT org_id FROM app.user_feature_settings WHERE org_id = $1`,
          [foreignOrg],
        );
        expect(rows.rows).toEqual([]);
      },
    );
  } finally {
    await pools.close();
  }
});
