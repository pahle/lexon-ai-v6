import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, vi } from 'vitest';
import { addinSessionSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import {
  IdentityAccessModule,
  RunAuthorizationModule,
} from '../../src/modules/identity-access/index.js';
import { unlimitedLimiter } from '../setup/unlimited-limiter.js';
import { securityHarness, responseCookies } from '../setup/security-harness.js';
import { SafeErrorFilter } from '../../src/modules/platform/error.filter.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffController } from '../../src/modules/word-addin/addin-handoff.controller.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';
import { AddinSessionController } from '../../src/modules/word-addin/addin-session.controller.js';
import { AddinSessionService } from '../../src/modules/word-addin/addin-session.service.js';
import { AddinChatController } from '../../src/modules/word-addin/addin-chat.controller.js';
import { ChatService } from '../../src/modules/chat/chat.service.js';

// F19 POST /api/word-addin/chat composition proofs: bearer-only, strict
// validation, correct create/send mapping with the word context in the
// internal options channel, and opaque identity-only responses.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    message: 'Improve this clause.',
    context: {
      selection: 'within 7 days',
      neighboringContext: 'payment terms',
      documentFingerprint: 'fp',
    },
    userMessageId: randomUUID(),
    requestId: randomUUID(),
    ...overrides,
  };
}

test('word chat endpoint enforces bearer-only access and maps runs exactly', async ({
  services,
}) => {
  if (!services.appUrl) throw new Error('appUrl required');
  const urls = { ...services, appUrl: services.appUrl };
  const proof = await createAuthFixture(urls);
  const database = new TenantDatabase({
    appUrl: urls.appUrl,
    poolMax: 3,
    statementTimeoutMs: 5000,
  });
  const calls: { method: string; input: unknown; options: unknown }[] = [];
  const chatId = randomUUID();
  const runId = randomUUID();
  const stubChats = {
    create: async (_actor: unknown, input: unknown, options: unknown) => {
      calls.push({ method: 'create', input, options });
      return {
        chatId,
        userMessageId: randomUUID(),
        assistantMessageId: runId,
        runId,
      };
    },
    send: async (
      _actor: unknown,
      _chat: unknown,
      input: unknown,
      options: unknown,
    ) => {
      calls.push({ method: 'send', input, options });
      return {
        chatId,
        userMessageId: randomUUID(),
        assistantMessageId: runId,
        runId,
      };
    },
  };
  @Module({})
  class FrameworkModule {}
  @Module({
    imports: [
      IdentityAccessModule.forPolicy({
        limiter: unlimitedLimiter,
        correlationSecret: 'test-correlation-secret-0123456789',
        integration: proof.integration,
        frameworkModule: { module: FrameworkModule },
      }),
      RunAuthorizationModule,
    ],
    controllers: [
      AddinHandoffController,
      AddinSessionController,
      AddinChatController,
    ],
    providers: [
      {
        provide: AddinHandoffService,
        useValue: new AddinHandoffService(database, {
          targetOrigin: TARGET_ORIGIN,
        }),
      },
      {
        provide: AddinSessionService,
        useValue: new AddinSessionService(database, proof.integration, {
          targetOrigin: TARGET_ORIGIN,
        }),
      },
      { provide: ChatService, useValue: stubChats },
    ],
  })
  class Root {}
  const app = await NestFactory.create(Root, { logger: false });
  app.useGlobalFilters(new SafeErrorFilter({ warn: vi.fn() } as never));
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    const origin = await app.getUrl();
    // Bearer material through the real chain.
    const security = securityHarness(proof);
    const email = `${randomUUID()}@example.test`;
    const password = 'Word-chat-42!';
    await proof.signIn({ body: { name: 'Word chat user', email, password } });
    const cookieHeaders = responseCookies(
      await security.run('/sign-in/email', { email, password }, new Headers()),
    );
    const state = validState();
    const handoffHeaders = new Headers(cookieHeaders);
    handoffHeaders.set('content-type', 'application/json');
    const issued = await fetch(`${origin}/api/word-addin/handoff-tickets`, {
      method: 'POST',
      headers: handoffHeaders,
      body: JSON.stringify({ state }),
    });
    expect(issued.status).toBe(201);
    const { ticket } = (await issued.json()) as { ticket: string };
    const exchanged = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket, state, addinVersion: '0.1.0' }),
    });
    const session = addinSessionSchema.parse(await exchanged.json());
    const bearerHeaders = new Headers({
      authorization: `Bearer ${session.bearerToken}`,
      'content-type': 'application/json',
      // Browser add-in traffic always carries its exact machine origin. This
      // must not be misclassified as a cookie CSRF attempt: the bearer is an
      // explicit, non-ambient credential and the F19 origin gate performs
      // the exact-origin inventory check independently.
      origin: TARGET_ORIGIN,
    });

    // 1. Cookie and anonymous channels fail uniformly.
    const cookieHeadersIn = new Headers(cookieHeaders);
    cookieHeadersIn.set('content-type', 'application/json');
    for (const headers of [
      cookieHeadersIn,
      new Headers({ 'content-type': 'application/json' }),
    ]) {
      const response = await fetch(`${origin}/api/word-addin/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify(validPayload()),
      });
      expect(response.status).toBe(401);
    }

    // 2. Malformed payloads fail validation before any service call.
    for (const bad of [
      {},
      { ...validPayload(), message: '' },
      { ...validPayload(), context: { selection: 'x'.repeat(32_001) } },
      validPayload({ extra: 'smuggled' }),
    ]) {
      const before = calls.length;
      const response = await fetch(`${origin}/api/word-addin/chat`, {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify(bad),
      });
      expect(response.status).toBe(400);
      expect(calls.length).toBe(before);
    }

    // 3. Create path: maps exactly, word context in the internal channel.
    const createResponse = await fetch(`${origin}/api/word-addin/chat`, {
      method: 'POST',
      headers: bearerHeaders,
      body: JSON.stringify(validPayload()),
    });
    expect(createResponse.status).toBe(201);
    const created = (await createResponse.json()) as {
      chatId: string;
      runId: string;
    };
    expect(created).toEqual({ chatId, runId });
    const createCall = calls.find((call) => call.method === 'create')!;
    const createOptions = createCall.options as {
      wordContext: Record<string, string>;
    };
    expect(createOptions.wordContext).toEqual({
      selection: 'within 7 days',
      neighboringContext: 'payment terms',
      documentFingerprint: 'fp',
    });
    // Client schema never carries the context — internal channel only.
    expect(JSON.stringify(createCall.input)).not.toContain(
      'neighboringContext',
    );
    expect((createCall.input as { effort: string }).effort).toBe('high');

    // 4. Send path with chatId + reasoning mapping.
    const continuePayload = validPayload({
      chatId,
      reasoning: 'max',
      parentMessageId: null,
    });
    const sendResponse = await fetch(`${origin}/api/word-addin/chat`, {
      method: 'POST',
      headers: bearerHeaders,
      body: JSON.stringify(continuePayload),
    });
    expect(sendResponse.status).toBe(201);
    const sendCall = calls.find((call) => call.method === 'send')!;
    expect((sendCall.input as { effort: string }).effort).toBe('max');
  } finally {
    await app.close();
    await database.close();
  }
});
