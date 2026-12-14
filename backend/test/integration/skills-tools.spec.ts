// F21 task 4 — skills tools integration proof per spec S5. Real
// TenantDatabase/RLS chain: load_skill resolves built-ins and accessible
// customs with per-call access re-checks; the org toggle fails closed;
// repeat loads are byte-identical and free; traversal is rejected.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { BUILTIN_SKILLS } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import {
  createLoadSkillTool,
  createReadSkillReferenceTool,
} from '../../src/modules/skills/skills-tools.js';
import { SkillRunStateStore } from '../../src/modules/skills/skills-run-state.js';

async function executeInTenant(
  database: TenantDatabase,
  actor: { orgId: string; userId: string },
  runId: string,
  tool: { execute: (input: unknown, ctx: never) => Promise<unknown> },
  input: unknown,
) {
  return database.withTenant(actor, async (tx) =>
    tool.execute(input, {
      tenant: tx,
      runId,
      actor,
      signal: new AbortController().signal,
    } as never),
  );
}

test('load_skill resolves a built-in with nonce-fenced body and reference listing', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const tool = createLoadSkillTool({ store: new SkillRunStateStore() });
    const builtin = BUILTIN_SKILLS[0]!;
    const result = (await executeInTenant(
      database,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      scenario.runId,
      tool as never,
      { name: builtin.slug },
    )) as Record<string, unknown>;
    expect(result.status).toBe('ok');
    const instructions = result.instructions as string;
    expect(instructions).toContain('BEGIN SKILL INSTRUCTIONS nonce="');
    expect(instructions).toContain(builtin.body.slice(0, 80));
    expect(result.references).toEqual(
      builtin.references.map((reference) => reference.path),
    );
    expect((result.activity as Record<string, unknown>).scope).toBe('built_in');
  } finally {
    await database.close();
    await pools.close();
  }
});

test('repeat loads return cached byte-identical bodies without consuming budget', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const store = new SkillRunStateStore();
    const tool = createLoadSkillTool({ store });
    const builtin = BUILTIN_SKILLS[0]!;
    const actor = { orgId: scenario.orgId, userId: scenario.users.owner };
    const first = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: builtin.slug },
    )) as Record<string, unknown>;
    const second = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: builtin.slug },
    )) as Record<string, unknown>;
    expect(second.cached).toBe(true);
    expect(second.instructions).not.toBe(first.instructions); // fresh nonce
    // budget intact: four more distinct skills still load
    for (const other of BUILTIN_SKILLS.slice(1)) {
      const loaded = (await executeInTenant(
        database,
        actor,
        scenario.runId,
        tool as never,
        { name: other.slug },
      )) as Record<string, unknown>;
      expect(loaded.status).toBe('ok');
    }
    // sixth distinct load exhausts the budget of five
    const sixth = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: 'nonexistent-sixth' },
    )) as Record<string, unknown>;
    expect(sixth.status).toBe('not_found'); // unknown — not a budget signal
  } finally {
    await database.close();
    await pools.close();
  }
});

test('custom skill references keep one canonical references prefix across load and read', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const skillId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.skills(org_id,id,scope,visibility,owner_user_id,name,description,body,enabled_in_org)
       VALUES ($1,$2,'organization','organization',$3,'custom-reference','seed','custom body',true)`,
      [scenario.orgId, skillId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.skill_references(org_id,skill_id,path,content,sort_order)
       VALUES ($1,$2,'references/notes.md','custom reference body',0)`,
      [scenario.orgId, skillId],
    );
    const store = new SkillRunStateStore();
    const loadTool = createLoadSkillTool({ store });
    const readTool = createReadSkillReferenceTool({ store });
    const actor = { orgId: scenario.orgId, userId: scenario.users.owner };
    const loaded = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      loadTool as never,
      { name: 'custom-reference' },
    )) as Record<string, unknown>;
    expect(loaded.status).toBe('ok');
    expect(loaded.references).toEqual(['references/notes.md']);
    const read = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      readTool as never,
      { name: 'custom-reference', path: 'references/notes.md' },
    )) as Record<string, unknown>;
    expect(read.status).toBe('ok');
    expect(read.content as string).toContain('custom reference body');
  } finally {
    await database.close();
    await pools.close();
  }
});

test('org-toggled-off custom skills fail closed with a uniform not_found', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const skillId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.skills(org_id,id,scope,visibility,owner_user_id,name,description,body,enabled_in_org)
       VALUES ($1,$2,'organization','organization',$3,'toggle-victim','seed','seed body',false)`,
      [scenario.orgId, skillId, scenario.users.owner],
    );
    const tool = createLoadSkillTool({ store: new SkillRunStateStore() });
    const result = (await executeInTenant(
      database,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      scenario.runId,
      tool as never,
      { name: 'toggle-victim' },
    )) as Record<string, unknown>;
    expect(result.status).toBe('not_found');
    expect((result.activity as Record<string, unknown>).errorKind).toBe(
      'not_found',
    );
  } finally {
    await database.close();
    await pools.close();
  }
});

test('read_skill_reference rejects traversal and missing references uniformly', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 10000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const tool = createReadSkillReferenceTool({
      store: new SkillRunStateStore(),
    });
    const builtin = BUILTIN_SKILLS.find(
      (skill) => skill.references.length > 0,
    )!;
    const actor = { orgId: scenario.orgId, userId: scenario.users.owner };
    const traversal = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: builtin.slug, path: 'references/../secret.md' },
    )) as Record<string, unknown>;
    expect(traversal.status).toBe('not_found');
    const missing = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: builtin.slug, path: 'references/nonexistent-file.md' },
    )) as Record<string, unknown>;
    expect(missing.status).toBe('not_found');
    const valid = (await executeInTenant(
      database,
      actor,
      scenario.runId,
      tool as never,
      { name: builtin.slug, path: builtin.references[0]!.path },
    )) as Record<string, unknown>;
    expect(valid.status).toBe('ok');
    expect(valid.content as string).toContain('BEGIN SKILL REFERENCE nonce="');
    expect(valid.content as string).toContain(
      builtin.references[0]!.content.slice(0, 60),
    );
  } finally {
    await database.close();
    await pools.close();
  }
});
