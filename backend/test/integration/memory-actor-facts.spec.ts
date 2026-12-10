import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  chatShare,
  createProjectScenario,
  withAppTenant,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  RunActorFactsRepository,
  TenantDatabase,
} from '../../src/infrastructure/db/index.js';

// F9 task 2 (spec S3/§4.3): the existing four-argument actor-facts definer is
// extended in place with memory settings and audience-size facts. These are
// capability inputs only; no memory text or K1 ever crosses this boundary.

type Pools = ReturnType<typeof createPlatformPools>;

interface MemoryFactRow {
  personal_memory_enabled: boolean;
  matter_memory_enabled: boolean;
  active_share_count: number;
  project_member_count: number;
  project_id: string | null;
  owner_project_role: string | null;
  owner_denied: boolean;
}

async function readMemoryFacts(
  pools: Pools,
  input: {
    orgId: string;
    userId: string;
    runId?: string | null;
    chatId?: string | null;
  },
): Promise<MemoryFactRow | undefined> {
  return withAppTenant(
    pools.app,
    { orgId: input.orgId, userId: input.userId },
    async (client) => {
      const result = await client.query<MemoryFactRow>(
        `SELECT personal_memory_enabled,matter_memory_enabled,active_share_count,
                project_member_count,project_id,owner_project_role,owner_denied
           FROM auth.lexon_ai_actor_facts($1,$2,$3,$4)`,
        [input.orgId, input.userId, input.runId ?? null, input.chatId ?? null],
      );
      return result.rows[0];
    },
  );
}

test('actor facts default memory settings to enabled and resolve matter/share/member counts', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const facts = await readMemoryFacts(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      runId: scenario.runId,
    });
    expect(facts).toMatchObject({
      personal_memory_enabled: true,
      matter_memory_enabled: true,
      active_share_count: 0,
      // project_members stores non-owner standing rows; the audience fact is
      // the effective human count, therefore owner + editor + viewer = 3.
      project_member_count: 3,
      project_id: scenario.projectId,
      owner_project_role: 'owner',
      owner_denied: false,
    });

    await chatShare(pools.migrator, {
      orgId: scenario.orgId,
      chatId: scenario.standaloneChatId,
      userId: scenario.users.editor,
      grantedByUserId: scenario.users.owner,
    });
    await chatShare(pools.migrator, {
      orgId: scenario.orgId,
      chatId: scenario.standaloneChatId,
      userId: scenario.users.viewer,
      grantedByUserId: scenario.users.owner,
    });
    const standalone = await readMemoryFacts(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      chatId: scenario.standaloneChatId,
    });
    expect(standalone).toMatchObject({
      personal_memory_enabled: true,
      // A standalone chat has no matter scope at all; the input is inert
      // rather than defaulted-on.
      matter_memory_enabled: false,
      active_share_count: 2,
      project_member_count: 0,
      project_id: null,
      owner_project_role: null,
      owner_denied: false,
    });
  } finally {
    await pools.close();
  }
});

test('actor facts resolve explicit personal and matter memory toggles', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await pools.migrator.query(
      `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
       VALUES
         ($1,'user',$2,NULL,false),
         ($1,'project',NULL,$3,false)`,
      [scenario.orgId, scenario.users.owner, scenario.projectId],
    );
    const facts = await readMemoryFacts(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      runId: scenario.runId,
    });
    expect(facts).toMatchObject({
      personal_memory_enabled: false,
      matter_memory_enabled: false,
      project_member_count: 3,
      active_share_count: 0,
    });

    await pools.migrator.query(
      `UPDATE app.memory_settings SET enabled=true
       WHERE org_id=$1 AND scope='user' AND user_id=$2`,
      [scenario.orgId, scenario.users.owner],
    );
    await pools.migrator.query(
      `UPDATE app.memory_settings SET enabled=true
       WHERE org_id=$1 AND scope='project' AND project_id=$2`,
      [scenario.orgId, scenario.projectId],
    );
    const enabled = await readMemoryFacts(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      runId: scenario.runId,
    });
    expect(enabled).toMatchObject({
      personal_memory_enabled: true,
      matter_memory_enabled: true,
    });

    // A setting for a different user never shadows the initiating user's
    // personal-memory fact.
    await pools.migrator.query(
      `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
       VALUES ($1,'user',$2,NULL,false)`,
      [scenario.orgId, scenario.users.editor],
    );
    const ownerUnaffected = await readMemoryFacts(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      runId: scenario.runId,
    });
    expect(ownerUnaffected?.personal_memory_enabled).toBe(true);
  } finally {
    await pools.close();
  }
});

test('personal-workspace solo matter exposes both memory scopes and a one-person audience', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const personalOrg = await pools.migrator.query<{ id: string }>(
      `SELECT id FROM auth.organization
       WHERE personal_owner_id=$1 AND kind='personal'`,
      [scenario.users.owner],
    );
    const personalOrgId = personalOrg.rows[0]!.id;
    const projectId = randomUUID();
    const chatId = randomUUID();
    await pools.migrator.query(
      `INSERT INTO app.projects(id,org_id,owner_user_id,name)
       VALUES ($1,$2,$3,'solo memory matter')`,
      [projectId, personalOrgId, scenario.users.owner],
    );
    await pools.migrator.query(
      `INSERT INTO app.chats(id,org_id,owner_user_id,title,project_id)
       VALUES ($1,$2,$3,'solo memory chat',$4)`,
      [chatId, personalOrgId, scenario.users.owner, projectId],
    );

    const facts = await readMemoryFacts(pools, {
      orgId: personalOrgId,
      userId: scenario.users.owner,
      chatId,
    });
    expect(facts).toMatchObject({
      personal_memory_enabled: true,
      matter_memory_enabled: true,
      active_share_count: 0,
      project_member_count: 1,
      project_id: projectId,
      owner_project_role: 'owner',
      owner_denied: false,
    });
    expect(
      facts !== undefined &&
        facts.personal_memory_enabled &&
        facts.matter_memory_enabled &&
        facts.project_member_count <= 1 &&
        facts.active_share_count === 0,
      'owner-audience eligibility inputs are jointly verifiable',
    ).toBe(true);
  } finally {
    await pools.close();
  }
});

test('RunActorFactsRepository hydrates the extended memory facts in the four-argument path', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl,
    poolMax: 1,
    statementTimeoutMs: 5000,
  });
  try {
    const scenario = await createProjectScenario(pools);
    const facts = await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      (tx) =>
        new RunActorFactsRepository().read(tx, {
          orgId: scenario.orgId,
          userId: scenario.users.owner,
          runId: scenario.runId,
        }),
    );
    expect(facts).toMatchObject({
      personalMemoryEnabled: true,
      matterMemoryEnabled: true,
      activeShareCount: 0,
      projectMemberCount: 3,
      projectId: scenario.projectId,
      ownerProjectRole: 'owner',
      ownerDenied: false,
    });

    const chatFacts = await database.withTenant(
      { orgId: scenario.orgId, userId: scenario.users.owner },
      (tx) =>
        new RunActorFactsRepository().read(tx, {
          orgId: scenario.orgId,
          userId: scenario.users.owner,
          chatId: scenario.standaloneChatId,
        }),
    );
    expect(chatFacts).toMatchObject({
      personalMemoryEnabled: true,
      matterMemoryEnabled: false,
      activeShareCount: 0,
      projectMemberCount: 0,
      projectId: null,
    });
  } finally {
    await database.close();
    await pools.close();
  }
});
