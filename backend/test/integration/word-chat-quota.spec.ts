import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from '../setup/file-services.js';
import { createChatFixture } from '../../src/infrastructure/db/testing/chat-fixture.js';
import type { RunActor } from '../../src/modules/identity-access/index.js';
import { RunAuthorizationService } from '../../src/modules/identity-access/run-authorization.service.js';
import { createAiHarness } from '../setup/ai-harness.js';
import { CHAT_PROFILES } from '../../src/modules/chat/chat-profiles.js';
import { createWordSelectionContextProvider } from '../../src/modules/chat/word-selection-context.js';
import { ChatHistoryContextProvider } from '../../src/modules/chat/chat-history-context.js';
import { RequestIdentity } from '../../src/modules/identity-access/request-identity.js';
import { currentVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import { IdentitySummarySchema } from '@lexon/contracts';
import { requireSession } from '../../src/infrastructure/db/index.js';
import { OrgQuotaExceededError } from '../../src/modules/usage/index.js';
import {
  ModelAllowlistSchema,
  type ModelGateway,
} from '../../src/infrastructure/ai/index.js';

// F19 task 10 quota convergence: word_chat runs pass through the identical
// assertRunAdmission gate inside RunService.start — an organization over
// its credit limit NEVER starts a word_chat run, exactly like any other
// profile. The add-in surface cannot bypass enterprise quota enforcement.

function actorScope<T>(
  tenant: { orgId: string; userId: string },
  authorization: RunAuthorizationService,
  work: (actor: RunActor) => Promise<T>,
): Promise<T> {
  const request = {};
  const identities = new RequestIdentity();
  identities.prepare(
    request,
    {
      identity: {
        userId: tenant.userId,
        sessionId: randomUUID(),
        activeOrganizationId: tenant.orgId,
        channel: 'cookie',
        platformAdmin: false,
        mfaVerifiedAt: null,
        reauthenticatedAt: null,
      },
      tenant: { orgId: tenant.orgId, userId: tenant.userId, role: 'owner' },
      summary: IdentitySummarySchema.parse({
        version: 1,
        user: {
          version: 1,
          id: tenant.userId,
          name: 'Fixture',
          email: 'fixture@example.test',
          emailVerified: true,
          twoFactorEnabled: false,
          jobTitle: null,
          onboardingCompleted: true,
        },
        organization: {
          version: 1,
          id: tenant.orgId,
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
      }),
    },
    new Headers(),
  );
  return identities.run(request, () =>
    authorization.withActor(currentVerifiedIdentity(), work),
  );
}

test('an over-quota organization cannot start a word_chat run', async ({
  services,
}) => {
  const fixture = await createChatFixture(services);
  const tenant = fixture.tenants[0]!;
  const chat = await fixture.chat.create(0);
  // Quota: one dollar limit, already 101% consumed.
  await fixture.database.withTenant(tenant, async (tx) => {
    const { client } = requireSession(tx);
    await client.query(
      `INSERT INTO app.organization_usage_quotas(org_id,monthly_credit_limit,updated_by_user_id)
       VALUES($1,'1.00',$2)`,
      [tenant.orgId, tenant.userId],
    );
    await client.query(
      `INSERT INTO app.usage_events(
        attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
        profile_id,estimated_input_tokens,reserved_input_tokens,reserved_output_tokens,
        estimator_version,cost_usd,outcome,settled_at)
       VALUES($1,$2,$3,$4,$5,'m','p','chat',1,1,1,'v1','1.01','succeeded',now())`,
      [randomUUID(), tenant.orgId, tenant.userId, randomUUID(), randomUUID()],
    );
  });
  const allowlist = ModelAllowlistSchema.parse(
    JSON.parse(
      readFileSync(
        new URL('../../config/model-allowlist.json', import.meta.url),
        'utf8',
      ),
    ),
  );
  const gateway: ModelGateway = {
    async *generate() {
      yield { type: 'text', text: 'never reached' };
    },
  };
  const worker = await createAiHarness(
    {
      database: fixture.database,
      capacity: fixture.capacity,
      capacityConfig: fixture.capacityConfig,
      allowlist,
      authorization: new RunAuthorizationService(),
      close: async () => {},
    },
    {
      profiles: [CHAT_PROFILES['word_chat']],
      contexts: [
        new ChatHistoryContextProvider(fixture.database),
        createWordSelectionContextProvider(),
      ],
      tools: [],
    },
    gateway,
  );
  try {
    const authorization = new RunAuthorizationService();
    // THE PROOF: the word_chat start rejects with the quota error — the
    // run never exists, the model is never invoked.
    await expect(
      actorScope(tenant, authorization, (actor) =>
        worker.start(actor, {
          profileId: 'word_chat',
          prompt: 'Improve this clause.',
          resourceIds: [chat.id],
          wordContext: {
            selection: 'selection',
            neighboringContext: 'neighbor',
            documentFingerprint: 'fp',
          },
        }),
      ),
    ).rejects.toBeInstanceOf(OrgQuotaExceededError);
    // No run row exists for the blocked attempt.
    const runs = await fixture.database.withTenant(tenant, async (tx) => {
      const { client } = requireSession(tx);
      const rows = await client.query(
        `SELECT count(*)::text AS n FROM app.ai_runs WHERE org_id=$1 AND profile_id='word_chat'`,
        [tenant.orgId],
      );
      return rows.rows[0]!.n as string;
    });
    expect(runs).toBe('0');
  } finally {
    await worker.close?.();
    await fixture.close();
  }
});
