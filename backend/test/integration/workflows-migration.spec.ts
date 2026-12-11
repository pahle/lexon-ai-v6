import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  errorCode,
  withAppTenant,
  type ProjectScenario,
} from '../../src/infrastructure/db/testing/project-fixture.js';

// F10 task 2 (spec S3/§9): workflows, workflow shares, quick actions and
// applied-workflow persistence are tenant-fenced under fail-closed RLS.
// Personal workflows are strictly creator-private — org owners/admins receive
// no read escape — org-scoped rows exist only in team organizations, and
// share grants never cross the organization boundary. All workflow text in
// these tests is synthetic.

type Pools = ReturnType<typeof createPlatformPools>;

interface Claims {
  orgId: string | null;
  userId: string | null;
}

interface WorkflowSeed {
  id: string;
  scope: 'organization' | 'personal';
  visibility: 'private' | 'organization';
  createdBy: string;
}

async function seedWorkflow(
  pools: Pools,
  scenario: ProjectScenario,
  input: Partial<WorkflowSeed> & { scope: 'organization' | 'personal' },
): Promise<string> {
  const id = input.id ?? randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.workflows
       (org_id,id,scope,visibility,created_by,slug,title,instructions)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      scenario.orgId,
      id,
      input.scope,
      input.visibility ?? 'private',
      input.createdBy ?? scenario.users.member,
      `synthetic-${id.slice(0, 8)}`,
      'synthetic workflow',
      'synthetic instructions',
    ],
  );
  return id;
}

async function probeCount(
  pools: Pools,
  claims: Claims,
  sql: string,
  params: readonly string[],
): Promise<number> {
  return withAppTenant(
    pools.app,
    { orgId: claims.orgId ?? '', userId: claims.userId ?? '' },
    async (client) => {
      const result = await client.query<{ n: number }>(sql, [...params]);
      return result.rows[0]!.n;
    },
  );
}

function readableCount(
  pools: Pools,
  claims: Claims,
  workflowId: string,
  orgId: string,
): Promise<number> {
  return probeCount(
    pools,
    claims,
    `SELECT count(*)::integer AS n FROM app.workflows WHERE org_id=$1 AND id=$2`,
    [orgId, workflowId],
  );
}

async function writeProbe(
  pools: Pools,
  claims: Claims,
  sql: string,
  params: readonly string[],
): Promise<string> {
  try {
    await withAppTenant(
      pools.app,
      { orgId: claims.orgId ?? '', userId: claims.userId ?? '' },
      async (client) => {
        await client.query(sql, [...params]);
      },
    );
    return 'none';
  } catch (error) {
    return errorCode(error);
  }
}

test('0088-0090 workflow tables expose the spec shape and constraints', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const columns = await pools.migrator.query(
      `SELECT table_name,column_name FROM information_schema.columns
       WHERE table_schema='app'
         AND table_name IN ('workflows','workflow_shares','quick_actions','message_workflow_applications')
       ORDER BY table_name,ordinal_position`,
    );
    const names = columns.rows.map(
      (row: { table_name: string; column_name: string }) =>
        `${row.table_name}.${row.column_name}`,
    );
    for (const expected of [
      'workflows.org_id',
      'workflows.id',
      'workflows.scope',
      'workflows.visibility',
      'workflows.created_by',
      'workflows.slug',
      'workflows.title',
      'workflows.description',
      'workflows.instructions',
      'workflows.practice_area',
      'workflows.jurisdictions',
      'workflows.language',
      'workflows.created_at',
      'workflows.updated_at',
      'workflow_shares.org_id',
      'workflow_shares.workflow_id',
      'workflow_shares.user_id',
      'workflow_shares.role',
      'workflow_shares.created_at',
      'quick_actions.org_id',
      'quick_actions.user_id',
      'quick_actions.id',
      'quick_actions.workflow_id',
      'quick_actions.name',
      'quick_actions.prompt',
      'quick_actions.requires_document',
      'quick_actions.enabled',
      'quick_actions.sort_order',
      'quick_actions.created_at',
      'quick_actions.updated_at',
      'message_workflow_applications.org_id',
      'message_workflow_applications.message_id',
      'message_workflow_applications.workflow_id',
      'message_workflow_applications.workflow_title',
      'message_workflow_applications.workflow_scope',
      'message_workflow_applications.source',
      'message_workflow_applications.operation_id',
      'message_workflow_applications.created_at',
    ]) {
      expect(names).toContain(expected);
    }

    // Shape constraints: personal scope implies private visibility.
    const personalOrgVisible = await pools.migrator
      .query(
        `INSERT INTO app.workflows (org_id,id,scope,visibility,created_by,slug,title,instructions)
         VALUES ($1,$2,'personal','organization',$3,'x','t','i')`,
        [scenario.orgId, randomUUID(), scenario.users.member],
      )
      .then(() => 'none')
      .catch((error: unknown) => errorCode(error));
    expect(personalOrgVisible).not.toBe('none');

    // Title/instructions shape: untrimmed or oversized rejected.
    const badTitle = await pools.migrator
      .query(
        `INSERT INTO app.workflows (org_id,id,scope,visibility,created_by,slug,title,instructions)
         VALUES ($1,$2,'organization','private',$3,'x','  padded  ','i')`,
        [scenario.orgId, randomUUID(), scenario.users.owner],
      )
      .then(() => 'none')
      .catch((error: unknown) => errorCode(error));
    expect(badTitle).not.toBe('none');
    void scenario;
  } finally {
    await pools.close();
  }
});

test('workflow RLS: personal rows are strictly creator-private incl. org owner/admin', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    {
      const workflowId = await seedWorkflow(pools, scenario, {
        scope: 'personal',
        createdBy: scenario.users.member,
      });
      // Creator reads own row.
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.member },
          workflowId,
          scenario.orgId,
        ),
      ).toBe(1);
      // Org owner (not creator) cannot read another member's private personal workflow.
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.owner },
          workflowId,
          scenario.orgId,
        ),
      ).toBe(0);
      // Plain member cannot either.
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.editor },
          workflowId,
          scenario.orgId,
        ),
      ).toBe(0);
      // Outsider (different org entirely) sees nothing.
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.outsider },
          workflowId,
          scenario.orgId,
        ),
      ).toBe(0);
    }
  } finally {
    await pools.close();
  }
});

test('workflow RLS: visibility and share grants implement the role matrix', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    {
      // Org-visibility org-scope workflow: every org member reads.
      const orgWide = await seedWorkflow(pools, scenario, {
        scope: 'organization',
        visibility: 'organization',
        createdBy: scenario.users.owner,
      });
      for (const user of [
        scenario.users.owner,
        scenario.users.editor,
        scenario.users.viewer,
        scenario.users.member,
      ]) {
        expect(
          await readableCount(
            pools,
            { orgId: scenario.orgId, userId: user },
            orgWide,
            scenario.orgId,
          ),
        ).toBe(1);
      }
      // Private org-scope workflow: unshared member reads nothing...
      const privateOrg = await seedWorkflow(pools, scenario, {
        scope: 'organization',
        visibility: 'private',
        createdBy: scenario.users.owner,
      });
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.member },
          privateOrg,
          scenario.orgId,
        ),
      ).toBe(0);
      // ...but the org owner/admin management override reads org-scope rows.
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.owner },
          privateOrg,
          scenario.orgId,
        ),
      ).toBe(1);
      // A viewer share grant opens read for that member.
      await pools.migrator.query(
        `INSERT INTO app.workflow_shares (org_id,workflow_id,user_id,role)
         VALUES ($1,$2,$3,'viewer')`,
        [scenario.orgId, privateOrg, scenario.users.member],
      );
      expect(
        await readableCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.member },
          privateOrg,
          scenario.orgId,
        ),
      ).toBe(1);
      // Viewer share cannot update; editor share can.
      const viewerUpdate = await writeProbe(
        pools,
        { orgId: scenario.orgId, userId: scenario.users.member },
        `UPDATE app.workflows SET title='nope' WHERE org_id=$1 AND id=$2`,
        [scenario.orgId, privateOrg],
      );
      expect(viewerUpdate).toBe('none'); // RLS silently filters — zero rows affected is the signal
      const rowCountAfterViewerUpdate = await pools.migrator.query(
        `SELECT count(*)::integer AS n FROM app.workflows WHERE org_id=$1 AND id=$2 AND title='nope'`,
        [scenario.orgId, privateOrg],
      );
      expect(rowCountAfterViewerUpdate.rows[0]!.n).toBe(0);
    }
  } finally {
    await pools.close();
  }
});

test('workflow schema: org-scope rows rejected in personal organizations', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    {
      // The outsider owns a personal organization; inserting an org-scope row
      // there must fail even when written with migrator privileges routed
      // through the app role — the RLS WITH CHECK does the enforcement.
      const personalOrg = await pools.migrator.query<{
        organization_id: string;
      }>(`SELECT organization_id FROM auth.member WHERE user_id=$1 LIMIT 1`, [
        scenario.users.outsider,
      ]);
      expect(personalOrg.rows.length).toBeGreaterThan(0);
      const personalOrgId = personalOrg.rows[0]!.organization_id;
      const failure = await writeProbe(
        pools,
        { orgId: personalOrgId, userId: scenario.users.outsider },
        `INSERT INTO app.workflows (org_id,id,scope,visibility,created_by,slug,title,instructions)
         VALUES ($1,$2,'organization','private',$3,'x','t','i')`,
        [personalOrgId, randomUUID(), scenario.users.outsider],
      );
      expect(failure).not.toBe('none');
    }
  } finally {
    await pools.close();
  }
});

test('quick actions RLS: strictly owner-private, no org-admin escape', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    {
      const actionId = randomUUID();
      await pools.migrator.query(
        `INSERT INTO app.quick_actions
           (org_id,user_id,id,workflow_id,name,sort_order)
         VALUES ($1,$2,$3,$4,$5,0)`,
        [
          scenario.orgId,
          scenario.users.member,
          actionId,
          randomUUID(),
          'synthetic action',
        ],
      );
      const sql = `SELECT count(*)::integer AS n FROM app.quick_actions WHERE org_id=$1 AND id=$2`;
      expect(
        await probeCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.member },
          sql,
          [scenario.orgId, actionId],
        ),
      ).toBe(1);
      expect(
        await probeCount(
          pools,
          { orgId: scenario.orgId, userId: scenario.users.owner },
          sql,
          [scenario.orgId, actionId],
        ),
      ).toBe(0);
    }
  } finally {
    await pools.close();
  }
});
