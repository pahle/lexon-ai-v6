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

// F21 task 2 (spec S2): skills, skill shares, reference files, user
// preferences and matter pins are tenant-fenced under fail-closed RLS.
// Personal skills are strictly owner-private — org owners/admins receive no
// read escape — org-scoped rows exist only in team organizations, share
// grants never cross the organization boundary, and shape constraints are
// enforced at the database layer. All skill text in these tests is
// synthetic.

type Pools = ReturnType<typeof createPlatformPools>;

async function seedSkill(
  pools: Pools,
  scenario: ProjectScenario,
  input: {
    scope: 'organization' | 'personal';
    visibility?: 'private' | 'organization';
    owner?: string;
    name?: string;
  },
): Promise<string> {
  const id = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.skills
       (org_id,id,scope,visibility,owner_user_id,name,description,body)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      scenario.orgId,
      id,
      input.scope,
      input.visibility ?? 'private',
      input.owner ?? scenario.users.owner,
      input.name ?? `skill-${id.slice(0, 8)}`,
      'Synthetic description for the fixture skill.',
      '## Synthetic body\n\nFixture instructions only.',
    ],
  );
  return id;
}

async function visibleSkillIds(
  pools: Pools,
  orgId: string,
  userId: string,
): Promise<string[]> {
  return withAppTenant(pools.app, { orgId, userId }, async (c) => {
    const result = await c.query<{ id: string }>(
      'SELECT id FROM app.skills ORDER BY id',
    );
    return result.rows.map((row) => row.id);
  });
}

test('personal skills are strictly owner-private: member, org admin, and outsider see nothing', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, {
    scope: 'personal',
    owner: scenario.users.member,
  });
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.member),
  ).toContain(skillId);
  for (const reader of [
    scenario.users.owner,
    scenario.users.admin,
    scenario.users.editor,
    scenario.users.viewer,
    scenario.users.outsider,
  ])
    expect(
      await visibleSkillIds(pools, scenario.orgId, reader),
      `reader ${reader} must not see an unshared personal skill`,
    ).not.toContain(skillId);
});

test('organization-visibility skills are readable by any org member but invisible cross-tenant', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, {
    scope: 'organization',
    visibility: 'organization',
  });
  for (const reader of [
    scenario.users.owner,
    scenario.users.admin,
    scenario.users.editor,
    scenario.users.viewer,
    scenario.users.member,
  ])
    expect(await visibleSkillIds(pools, scenario.orgId, reader)).toContain(
      skillId,
    );
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.outsider),
  ).not.toContain(skillId);
});

test('private organization skills are invisible to plain members without a share', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, {
    scope: 'organization',
    visibility: 'private',
  });
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.owner),
  ).toContain(skillId);
  // Org admin management override applies to organization-scope rows.
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.admin),
  ).toContain(skillId);
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.member),
  ).not.toContain(skillId);
});

test('share grant makes a private skill visible and revocation hides it again', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, {
    scope: 'personal',
    owner: scenario.users.owner,
  });
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.member),
  ).not.toContain(skillId);
  await pools.migrator.query(
    `INSERT INTO app.skill_shares (org_id,skill_id,user_id,role,granted_by)
     VALUES ($1,$2,$3,'viewer',$4)`,
    [scenario.orgId, skillId, scenario.users.member, scenario.users.owner],
  );
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.member),
  ).toContain(skillId);
  await pools.migrator.query(
    'DELETE FROM app.skill_shares WHERE org_id=$1 AND skill_id=$2 AND user_id=$3',
    [scenario.orgId, skillId, scenario.users.member],
  );
  expect(
    await visibleSkillIds(pools, scenario.orgId, scenario.users.member),
  ).not.toContain(skillId);
});

test('database rejects malformed skill rows at the CHECK layer', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const insert = (name: string, body?: string) =>
    pools.migrator.query(
      `INSERT INTO app.skills
         (org_id,id,scope,visibility,owner_user_id,name,description,body)
       VALUES ($1,$2,'personal','private',$3,$4,'d',$5)`,
      [
        scenario.orgId,
        randomUUID(),
        scenario.users.owner,
        name,
        body ?? 'body',
      ],
    );
  for (const bad of [
    'BAD-UPPER',
    '-leading',
    'trailing-',
    'double--hyphen',
    'under_score',
    'x'.repeat(65),
  ])
    expect(
      errorCode(
        await insert(bad).then(
          () => null,
          (e) => e,
        ),
      ),
      `name ${bad}`,
    ).toBe('23514');
  expect(
    errorCode(
      await insert('ok-name', 'x'.repeat(24_001)).then(
        () => null,
        (e) => e,
      ),
    ),
    'oversized body',
  ).toBe('23514');
  // Personal rows can never carry organization visibility.
  expect(
    errorCode(
      await pools.migrator
        .query(
          `INSERT INTO app.skills
             (org_id,id,scope,visibility,owner_user_id,name,description,body)
           VALUES ($1,$2,'personal','organization',$3,'vpers','d','b')`,
          [scenario.orgId, randomUUID(), scenario.users.owner],
        )
        .then(
          () => null,
          (e) => e,
        ),
    ),
  ).toBe('23514');
});

test('org-scoped skill rows cannot be written into a personal organization', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  // The outsider owns a personal organization; look it up.
  const personalOrg = await pools.migrator.query<{ id: string }>(
    `SELECT o.id FROM auth.organization o
     JOIN auth.member m ON m.organization_id=o.id
     WHERE m.user_id=$1 AND o.kind='personal'`,
    [scenario.users.outsider],
  );
  expect(personalOrg.rowCount).toBe(1);
  const orgId = personalOrg.rows[0]!.id;
  const violation = await withAppTenant(
    pools.app,
    { orgId, userId: scenario.users.outsider },
    async (c) =>
      c
        .query(
          `INSERT INTO app.skills
             (org_id,id,scope,visibility,owner_user_id,name,description,body)
           VALUES ($1,$2,'organization','private',$3,'orgscope','d','b')`,
          [orgId, randomUUID(), scenario.users.outsider],
        )
        .then(
          () => null,
          (e) => e,
        ),
  );
  expect(errorCode(violation)).toBe('42501');
});

test('reference path shape and caps are enforced at the database layer', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, { scope: 'personal' });
  const insertRef = (path: string, content = 'reference content') =>
    pools.migrator.query(
      `INSERT INTO app.skill_references (org_id,skill_id,path,content)
       VALUES ($1,$2,$3,$4)`,
      [scenario.orgId, skillId, path, content],
    );
  expect(await insertRef('references/ok-file.md').then(() => true)).toBe(true);
  for (const bad of [
    'references/../escape.md',
    'references/nested/deep.md',
    'references/UPPER.md',
    'references/file.exe',
    'references/noext',
  ])
    expect(
      errorCode(
        await insertRef(bad).then(
          () => null,
          (e) => e,
        ),
      ),
      `path ${bad}`,
    ).toBe('23514');
});

test('user preferences are strictly user-private under RLS', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  await pools.migrator.query(
    `INSERT INTO app.skill_user_preferences (org_id,user_id,skill_key,enabled)
     VALUES ($1,$2,'builtin:uu-pdp-compliance',false)`,
    [scenario.orgId, scenario.users.owner],
  );
  const visible = async (userId: string) =>
    withAppTenant(pools.app, { orgId: scenario.orgId, userId }, async (c) => {
      const result = await c.query(
        'SELECT skill_key FROM app.skill_user_preferences',
      );
      return result.rowCount ?? 0;
    });
  expect(await visible(scenario.users.owner)).toBe(1);
  expect(await visible(scenario.users.admin)).toBe(0);
  expect(await visible(scenario.users.member)).toBe(0);
  // Malformed skill keys are rejected at the CHECK layer.
  expect(
    errorCode(
      await pools.migrator
        .query(
          `INSERT INTO app.skill_user_preferences (org_id,user_id,skill_key,enabled)
           VALUES ($1,$2,'bogus-key',true)`,
          [scenario.orgId, scenario.users.owner],
        )
        .then(
          () => null,
          (e) => e,
        ),
    ),
  ).toBe('23514');
});

test('matter pins respect the project access layer including ethical-wall denies', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  await pools.migrator.query(
    `INSERT INTO app.matter_pinned_skills (org_id,project_id,skill_key,pinned_by_user_id)
     VALUES ($1,$2,'builtin:indonesian-corporate-rups',$3)`,
    [scenario.orgId, scenario.projectId, scenario.users.owner],
  );
  const visible = async (userId: string) =>
    withAppTenant(pools.app, { orgId: scenario.orgId, userId }, async (c) => {
      const result = await c.query(
        'SELECT skill_key FROM app.matter_pinned_skills WHERE project_id=$1',
        [scenario.projectId],
      );
      return result.rowCount ?? 0;
    });
  expect(await visible(scenario.users.owner)).toBe(1);
  expect(await visible(scenario.users.editor)).toBe(1);
  // The plain member is not a project member: nothing visible.
  expect(await visible(scenario.users.member)).toBe(0);
  expect(await visible(scenario.users.outsider)).toBe(0);
  // Viewer membership reads but cannot pin (editor+ required).
  const pinAttempt = await withAppTenant(
    pools.app,
    { orgId: scenario.orgId, userId: scenario.users.viewer },
    async (c) =>
      c
        .query(
          `INSERT INTO app.matter_pinned_skills (org_id,project_id,skill_key,pinned_by_user_id)
           VALUES ($1,$2,'builtin:uu-pdp-compliance',$3)`,
          [scenario.orgId, scenario.projectId, scenario.users.viewer],
        )
        .then(
          () => null,
          (e) => e,
        ),
  );
  expect(errorCode(pinAttempt)).toBe('42501');
});

test('migrator internal lane retains full access for lifecycle deletion', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const scenario = await createProjectScenario(pools);
  const skillId = await seedSkill(pools, scenario, { scope: 'personal' });
  const result = await pools.migrator.query(
    'SELECT id FROM app.skills WHERE org_id=$1 AND id=$2',
    [scenario.orgId, skillId],
  );
  expect(result.rowCount).toBe(1);
});
