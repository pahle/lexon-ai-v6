import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  createProjectScenario,
  errorCode,
  withAppTenant,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import {
  ChatMessageRepository,
  treeSql,
  buildAuthorizationPredicate,
} from '../../src/infrastructure/db/index.js';

// PR #141 review: the tree query joins app.chat_mutation_requests for the
// mutation requestId. The join column carried no uniqueness and no index —
// the unique index on (org_id,chat_id,assistant_message_id) must exist, the
// tree query must use it, and the owner-only RLS on the mutation table must
// leave members with a null requestId (only the owner cancels orphans).

async function seedMutationRow(
  pools: ReturnType<typeof createPlatformPools>,
  scenario: Awaited<ReturnType<typeof createProjectScenario>>,
) {
  const requestId = randomUUID();
  await pools.migrator.query(
    `INSERT INTO app.chat_mutation_requests(org_id,owner_user_id,request_id,mutation_kind,chat_id,user_message_id,assistant_message_id)
     VALUES ($1,$2,$3,'send',$4,$5,$6)`,
    [
      scenario.orgId,
      scenario.users.owner,
      requestId,
      scenario.projectChatId,
      scenario.userMessageId,
      scenario.assistantMessageId,
    ],
  );
  return {
    userMessageId: scenario.userMessageId,
    assistantMessageId: scenario.assistantMessageId,
    requestId,
  };
}

test('the owner sees the mutation requestId in the tree while a project member sees null', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedMutationRow(pools, scenario);
    const messages = new ChatMessageRepository();
    const ownerTree = await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      (session) => messages.tree(session, scenario.projectChatId),
    );
    const ownerAnswer = ownerTree?.messages.find(
      (message) => message.id === seeded.assistantMessageId,
    );
    expect(ownerAnswer?.requestId).toBe(seeded.requestId);
    const viewerTree = await withAppTenantSession(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.viewer },
      (session) => messages.tree(session, scenario.projectChatId),
    );
    // The member reads the same tree (project access) but the owner-only
    // mutation policy hides the idempotency key: members never cancel
    // orphans, so they must not see the key.
    const viewerAnswer = viewerTree?.messages.find(
      (message) => message.id === seeded.assistantMessageId,
    );
    expect(viewerAnswer).toBeDefined();
    expect(viewerAnswer?.requestId).toBeNull();
  } finally {
    await pools.close();
  }
});

test('a second mutation row for the same assistant message is refused', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    const seeded = await seedMutationRow(pools, scenario);
    const duplicate = await pools.migrator
      .query(
        `INSERT INTO app.chat_mutation_requests(org_id,owner_user_id,request_id,mutation_kind,chat_id,user_message_id,assistant_message_id)
         VALUES ($1,$2,$3,'regenerate',$4,$5,$6)`,
        [
          scenario.orgId,
          scenario.users.owner,
          randomUUID(),
          scenario.projectChatId,
          seeded.userMessageId,
          seeded.assistantMessageId,
        ],
      )
      .then(
        () => 'inserted',
        (error: unknown) => errorCode(error),
      );
    expect(duplicate).toBe('23505');
  } finally {
    await pools.close();
  }
});

test('the tree query joins the mutation table through the unique index', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);
    await seedMutationRow(pools, scenario);
    const scope = buildAuthorizationPredicate({
      scope: 'chat-read',
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      excludeDeleted: true,
    });
    const plan = await withAppTenant(
      pools.app,
      { orgId: scenario.orgId, userId: scenario.users.owner },
      async (client) =>
        (
          await client.query(`EXPLAIN (FORMAT JSON) ${treeSql(scope)}`, [
            scenario.orgId,
            scenario.users.owner,
            scenario.projectChatId,
          ])
        ).rows[0]['QUERY PLAN'] as string,
    );
    const serialized = JSON.stringify(plan);
    expect(serialized).toContain('chat_mutation_requests_assistant');
    expect(serialized).not.toMatch(
      /Seq Scan on (public\.)?chat_mutation_requests/,
    );
  } finally {
    await pools.close();
  }
});
