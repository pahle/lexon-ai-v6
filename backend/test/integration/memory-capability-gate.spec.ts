import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import {
  chatShare,
  createProjectScenario,
  withAppTenantSession,
} from '../../src/infrastructure/db/testing/project-fixture.js';
import { RunActorFactsRepository } from '../../src/infrastructure/db/index.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';

async function memoryDecision(
  pools: ReturnType<typeof createPlatformPools>,
  input: {
    orgId: string;
    userId: string;
    chatId: string;
    profileId: 'chat' | 'project-chat';
  },
) {
  return withAppTenantSession(
    pools.app,
    { orgId: input.orgId, userId: input.userId },
    async (tx) => {
      const facts = await new RunActorFactsRepository().read(tx, {
        orgId: input.orgId,
        userId: input.userId,
        chatId: input.chatId,
      });
      expect(facts).not.toBeNull();
      return new RunAuthorizationService().authorize(
        tx,
        facts!,
        {
          profileId: input.profileId,
          capabilities: ['chat.ask', 'memory.propose'],
        },
        'tool',
      );
    },
  );
}

test('RunAuthorizationService plumbs memory audience facts into the capability gate', async ({
  services,
}) => {
  const pools = createPlatformPools(services);
  try {
    const scenario = await createProjectScenario(pools);

    const privateStandalone = await memoryDecision(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      chatId: scenario.standaloneChatId,
      profileId: 'chat',
    });
    expect(privateStandalone.allowed).toBe(true);
    expect(privateStandalone.capabilities).toContain('memory.propose');

    await chatShare(pools.migrator, {
      orgId: scenario.orgId,
      chatId: scenario.standaloneChatId,
      userId: scenario.users.editor,
      grantedByUserId: scenario.users.owner,
    });
    const sharedStandalone = await memoryDecision(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      chatId: scenario.standaloneChatId,
      profileId: 'chat',
    });
    expect(sharedStandalone.allowed).toBe(true);
    expect(sharedStandalone.capabilities).toEqual(['chat.ask']);

    const teamMatter = await memoryDecision(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      chatId: scenario.projectChatId,
      profileId: 'project-chat',
    });
    expect(teamMatter.allowed).toBe(true);
    expect(teamMatter.capabilities).toContain('memory.propose');

    await pools.migrator.query(
      `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
       VALUES ($1,'project',NULL,$2,false)`,
      [scenario.orgId, scenario.projectId],
    );
    const disabledMatter = await memoryDecision(pools, {
      orgId: scenario.orgId,
      userId: scenario.users.owner,
      chatId: scenario.projectChatId,
      profileId: 'project-chat',
    });
    expect(disabledMatter.allowed).toBe(true);
    expect(disabledMatter.capabilities).toEqual(['chat.ask']);
  } finally {
    await pools.close();
  }
});
