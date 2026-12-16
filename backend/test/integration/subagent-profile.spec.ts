import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createAiFixture } from '../../src/infrastructure/db/testing/ai-fixture.js';
import {
  AiRunRepository,
  AiStepRepository,
  OutboxRepository,
  RunActorFactsRepository,
} from '../../src/infrastructure/db/index.js';
import { ModelAllowlistSchema } from '../../src/infrastructure/ai/index.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import {
  createProductionRunRegistry,
  RunRegistry,
  type RunProfile,
} from '../../src/modules/chat/index.js';
import { permittedToolSchemas } from '../../src/modules/chat/step-executor.js';
import { RunService } from '../../src/modules/chat/run.service.js';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';

function identityScope(
  actor: { orgId: string; userId: string },
  auth: RunAuthorizationService,
  work: (
    actor: import('../../src/modules/identity-access/index.js').RunActor,
  ) => Promise<unknown>,
) {
  const request = {};
  const identities = new RequestIdentity();
  identities.prepare(
    request,
    {
      identity: {
        userId: actor.userId,
        sessionId: randomUUID(),
        activeOrganizationId: actor.orgId,
        channel: 'cookie',
        platformAdmin: false,
        mfaVerifiedAt: null,
        reauthenticatedAt: null,
      },
      tenant: { orgId: actor.orgId, userId: actor.userId, role: 'owner' },
      summary: {
        version: 1,
        user: {
          version: 1,
          id: actor.userId,
          name: 'Fixture',
          email: 'fixture@example.test',
          emailVerified: true,
          twoFactorEnabled: false,
          jobTitle: null,
          onboardingCompleted: true,
        },
        organization: {
          version: 1,
          id: actor.orgId,
          name: 'Fixture',
          slug: 'fixture',
          kind: 'personal',
          state: 'active',
          require2fa: false,
          role: 'owner',
          createdAt: new Date().toISOString(),
        },
        platformAdmin: false,
        organizationMemberCount: null,
      },
    },
    new Headers(),
  );
  return identities.run(request, () =>
    auth.withActor(currentVerifiedIdentity(), work),
  );
}

function subagentRunService(
  ai: Awaited<ReturnType<typeof createAiFixture>>,
  profiles: readonly RunProfile[],
) {
  const authorization = new RunAuthorizationService();
  const registry = new RunRegistry();
  registry.register({ profiles, contexts: [], tools: [] });
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  return {
    authorization,
    service: new RunService(
      ai.database,
      new AiRunRepository(),
      new AiStepRepository(),
      new OutboxRepository(),
      new RunActorFactsRepository(),
      authorization,
      registry,
      ai.capacity,
      ai.capacityConfig,
      allowlist,
    ),
  };
}

test('the production registry exposes only read-only tools to the subagent profile', () => {
  const registry = createProductionRunRegistry();
  const profile = registry.profile('subagent');
  expect(profile).toBeDefined();
  const schemas = permittedToolSchemas(registry, profile?.capabilities ?? []);
  expect(schemas).toHaveProperty('search_documents');
  expect(schemas).toHaveProperty('read_chunk');
  expect(schemas).toHaveProperty('deadline_calculator');
  expect(schemas).toHaveProperty('list_workflows');
  expect(schemas).toHaveProperty('read_workflow');
  for (const forbidden of [
    'delegate_subagent',
    'ask_user',
    'rename_chat',
    'propose_memory',
  ])
    expect(schemas).not.toHaveProperty(forbidden);
});

test('RunService cannot admit the subagent profile as a depth-zero parent run', async ({
  services,
}) => {
  const ai = await createAiFixture(services);
  try {
    const tenant = ai.tenants[0]!;
    const { authorization, service } = subagentRunService(ai, [
      CHAT_PROFILES.subagent,
    ]);
    await expect(
      identityScope(tenant, authorization, (actor) =>
        service.start(actor, {
          profileId: 'subagent',
          prompt: 'A synthetic top-level subagent task.',
        }),
      ),
    ).rejects.toThrow(/ai_runs_subagent_child_only|check constraint/i);
    expect(await ai.losingStartCounts(0)).toEqual({
      runs: 0,
      outbox: 0,
      slots: 0,
    });
  } finally {
    await ai.close();
  }
});
