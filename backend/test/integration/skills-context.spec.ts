// F21 task 4 — skills context provider integration proof per spec S5.
// Real TenantDatabase/RLS chain over the seeded project scenario, mirroring
// project-context.spec.ts. The decisive assertions are the envelope gates:
// zero emission when skills.read was not effective at run start (the eval
// harness disable path) and zero emission when nothing is enabled.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { BUILTIN_SKILLS } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { createProjectScenario } from '../../src/infrastructure/db/testing/project-fixture.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import type { RunActor } from '../../src/modules/identity-access/index.js';
import {
  CHAT_PROFILES,
  SKILLS_CONTEXT_ID,
} from '../../src/modules/chat/chat-profiles.js';
import { SkillsContextProvider } from '../../src/modules/skills/skills-context.js';

const skillsBudget = CHAT_PROFILES['chat'].contextBudgets[SKILLS_CONTEXT_ID]!;

// The owner-fence trigger (0027) requires the run owner's tenant GUC on the
// writing session — even for the migrator role — so the update runs inside
// a transaction that pins it.
async function setCapabilities(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: { orgId: string; runId: string; users: { owner: string } },
  capabilities: readonly string[],
) {
  const client = await pools.migrator.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.org_id',$1,true), set_config('app.user_id',$2,true)",
      [scenario.orgId, scenario.users.owner],
    );
    await client.query(
      `UPDATE app.ai_runs
       SET resolved_config = jsonb_set(resolved_config, '{effectiveCapabilities}', $2::jsonb)
       WHERE id=$1`,
      [scenario.runId, JSON.stringify(capabilities)],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function collect(
  provider: SkillsContextProvider,
  args: {
    actor: RunActor;
    runId: string;
    input?: Readonly<Record<string, unknown>>;
  },
) {
  return provider.collect({
    actor: args.actor,
    runId: args.runId,
    input: args.input ?? { prompt: 'Review this contract draft.' },
    budget: skillsBudget,
  });
}

test('emits nothing when skills.read was not effective at run start — the envelope gate', async ({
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
    // Eval-harness disable path: the capability never became effective, so
    // even with five default-enabled built-ins the provider emits zero
    // pieces — the 16,384-token envelope stays intact (owner clarification 1).
    await setCapabilities(pools, scenario, ['chat.ask']);
    const provider = new SkillsContextProvider(database);
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId: scenario.runId,
    });
    expect(pieces).toEqual([]);
  } finally {
    await database.close();
    await pools.close();
  }
});

test('emits nothing when effective but every skill is disabled — zero inflation', async ({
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
    await setCapabilities(pools, scenario, ['skills.read']);
    for (const builtin of BUILTIN_SKILLS)
      await pools.migrator.query(
        `INSERT INTO app.skill_user_preferences(org_id,user_id,skill_key,enabled)
         VALUES ($1,$2,$3,false)`,
        [scenario.orgId, scenario.users.owner, `builtin:${builtin.slug}`],
      );
    const provider = new SkillsContextProvider(database);
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId: scenario.runId,
    });
    expect(pieces).toEqual([]);
  } finally {
    await database.close();
    await pools.close();
  }
});

test('catalog lists default-enabled built-ins when skills.read is effective', async ({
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
    await setCapabilities(pools, scenario, ['skills.read']);
    const provider = new SkillsContextProvider(database);
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId: scenario.runId,
    });
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.label).toBe('skills-catalog');
    for (const builtin of BUILTIN_SKILLS)
      expect(pieces[0]!.text).toContain(builtin.slug);
    expect(Buffer.byteLength(pieces[0]!.text)).toBeLessThanOrEqual(3_200);
  } finally {
    await database.close();
    await pools.close();
  }
});

test('a user preference disables exactly one built-in for that user', async ({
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
    await setCapabilities(pools, scenario, ['skills.read']);
    const victim = BUILTIN_SKILLS[0]!;
    await pools.migrator.query(
      `INSERT INTO app.skill_user_preferences(org_id,user_id,skill_key,enabled)
       VALUES ($1,$2,$3,false)`,
      [scenario.orgId, scenario.users.owner, `builtin:${victim.slug}`],
    );
    const provider = new SkillsContextProvider(database);
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId: scenario.runId,
    });
    expect(pieces).toHaveLength(1);
    expect(pieces[0]!.text).not.toContain(victim.slug);
    expect(pieces[0]!.text).toContain(BUILTIN_SKILLS[1]!.slug);
  } finally {
    await database.close();
    await pools.close();
  }
});

test('a standalone run without resource ids still emits the catalog', async ({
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
    const runId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.ai_runs(id,org_id,initiating_user_id,profile_id,profile_version,resolved_config,model_id,input_text,status,input_budget_tokens,output_budget_tokens)
       VALUES ($1,$2,$3,'chat',1,$4,'synthetic/test','Standalone skills prompt.','completed',1000,128)`,
      [
        runId,
        scenario.orgId,
        scenario.users.owner,
        JSON.stringify({
          effectiveCapabilities: ['skills.read'],
          resourceIds: [],
        }),
      ],
    );
    const provider = new SkillsContextProvider(database);
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId,
    });
    expect(pieces[0]?.label).toBe('skills-catalog');
  } finally {
    await database.close();
    await pools.close();
  }
});

test('explicit attachments emit nonce-fenced full bodies within the cap', async ({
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
    await setCapabilities(pools, scenario, ['skills.read']);
    const provider = new SkillsContextProvider(database);
    const attached = BUILTIN_SKILLS[0]!;
    const pieces = await collect(provider, {
      actor: {
        orgId: scenario.orgId,
        userId: scenario.users.owner,
      } as RunActor,
      runId: scenario.runId,
      input: {
        prompt: 'Review this contract draft.',
        skillKeys: [`builtin:${attached.slug}`],
      },
    });
    const attachment = pieces.find((piece) => piece.label.startsWith('skill:'));
    expect(attachment).toBeDefined();
    expect(attachment!.text).toContain('BEGIN SKILL INSTRUCTIONS nonce="');
    expect(attachment!.text).toContain(attached.body.slice(0, 80));
    const nonce = attachment!.text.match(/nonce="([0-9a-f]+)"/)![1];
    expect(attachment!.text).toContain(
      `END SKILL INSTRUCTIONS nonce="${nonce}"`,
    );
  } finally {
    await database.close();
    await pools.close();
  }
});
