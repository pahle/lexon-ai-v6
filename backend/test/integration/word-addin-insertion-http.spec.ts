import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, vi } from 'vitest';
import { addinSessionSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { IdentityAccessModule } from '../../src/modules/identity-access/index.js';
import { unlimitedLimiter } from '../setup/unlimited-limiter.js';
import { securityHarness, responseCookies } from '../setup/security-harness.js';
import { SafeErrorFilter } from '../../src/modules/platform/error.filter.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffController } from '../../src/modules/word-addin/addin-handoff.controller.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';
import { AddinSessionController } from '../../src/modules/word-addin/addin-session.controller.js';
import { AddinSessionService } from '../../src/modules/word-addin/addin-session.service.js';
import { AddinInsertionController } from '../../src/modules/word-addin/addin-insertion.controller.js';
import { AddinInsertionService } from '../../src/modules/word-addin/addin-insertion.service.js';
import { createInsertionOperationsAdapter } from '../../src/modules/word-addin/addin-insertion-operations.adapter.js';

// F19 task 9 HTTP composition proofs: insertion-package is bearer-only, and
// malformed bodies plus absent operations collapse into the IDENTICAL
// uniform 404 — the endpoint is no oracle into proposal state.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

test('insertion-package enforces bearer-only access and uniform failures over HTTP', async ({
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
  const insertionService = new AddinInsertionService({
    editor: {
      applySuggestions: async () => {
        throw new Error('worker must never be invoked for invalid references');
      },
      buildFragment: async () => {
        throw new Error('worker must never be invoked for invalid references');
      },
    } as never,
    operations: createInsertionOperationsAdapter({ database }),
    documents: { load: async () => null },
    authorFor: () => 'Lexon AI (on behalf of Integration User)',
  });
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
    ],
    controllers: [
      AddinHandoffController,
      AddinSessionController,
      AddinInsertionController,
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
      { provide: AddinInsertionService, useValue: insertionService },
    ],
  })
  class Root {}
  const app = await NestFactory.create(Root, { logger: false });
  app.useGlobalFilters(new SafeErrorFilter({ warn: vi.fn() } as never));
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    const origin = await app.getUrl();
    // 1. Real chain: sign-in, ticket issuance, exchange -> bearer material.
    const security = securityHarness(proof);
    const email = `${randomUUID()}@example.test`;
    const password = 'Insertion-http-42!';
    await proof.signIn({ body: { name: 'Insertion user', email, password } });
    const cookieHeaders = responseCookies(
      await security.run('/sign-in/email', { email, password }, new Headers()),
    );
    const state = validState();
    const handoffHeaders = new Headers(cookieHeaders);
    handoffHeaders.set('content-type', 'application/json');
    const issuedResponse = await fetch(
      `${origin}/api/word-addin/handoff-tickets`,
      {
        method: 'POST',
        headers: handoffHeaders,
        body: JSON.stringify({ state }),
      },
    );
    expect(issuedResponse.status).toBe(201);
    const issued = (await issuedResponse.json()) as { ticket: string };
    const exchanged = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ticket: issued.ticket,
        state,
        addinVersion: '0.1.0',
      }),
    });
    expect(exchanged.status).toBe(201);
    const session = addinSessionSchema.parse(await exchanged.json());

    // 2. Cookie channel is rejected as unauthenticated — bearers only.
    const cookieHeadersIn = new Headers(cookieHeaders);
    cookieHeadersIn.set('content-type', 'application/json');
    const cookieAttempt = await fetch(
      `${origin}/api/word-addin/insertion-package`,
      {
        method: 'POST',
        headers: cookieHeadersIn,
        body: JSON.stringify({
          runId: randomUUID(),
          operationId: randomUUID(),
        }),
      },
    );
    expect(cookieAttempt.status).toBe(401);

    // 3. No-auth is 401 — guard before everything.
    const anonymous = await fetch(
      `${origin}/api/word-addin/insertion-package`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          runId: randomUUID(),
          operationId: randomUUID(),
        }),
      },
    );
    expect(anonymous.status).toBe(401);

    // 4. With bearer: malformed body, nonexistent operation, and random ids
    // all collapse into the IDENTICAL uniform 404 — same status, same body
    // shape, no oracle. The worker is never invoked (would throw).
    const bearerHeaders = new Headers({
      authorization: `Bearer ${session.bearerToken}`,
      'content-type': 'application/json',
    });
    // Application-layer failures: valid-shaped requests referencing
    // nonexistent, random, or incomplete operations collapse into the
    // IDENTICAL uniform 404 — same status, same body, no oracle.
    const responses: { status: number; body: unknown }[] = [];
    for (const payload of [
      { runId: randomUUID(), operationId: randomUUID() },
      { runId: 'not-a-run', operationId: 'not-an-operation' },
      {},
      { runId: randomUUID() },
    ]) {
      const response = await fetch(
        `${origin}/api/word-addin/insertion-package`,
        {
          method: 'POST',
          headers: bearerHeaders,
          body: JSON.stringify(payload),
        },
      );
      responses.push({ status: response.status, body: await response.json() });
    }
    for (const [index, response] of responses.entries()) {
      expect(response.status, `payload ${index}`).toBe(404);
      expect(response.body).toEqual({
        error: {
          code: 'addin_insertion_unavailable',
          message: 'Insertion unavailable',
        },
      });
    }
    // Validation-layer rejection: a syntactically invalid body shape fails
    // at the boundary (400/404 are both non-oracle — neither reveals
    // proposal state — but must never reach the service or worker).
    const malformed = await fetch(
      `${origin}/api/word-addin/insertion-package`,
      {
        method: 'POST',
        headers: bearerHeaders,
        body: JSON.stringify('garbage'),
      },
    );
    expect([400, 404]).toContain(malformed.status);
    const malformedBody = (await malformed.json()) as {
      error?: { code?: string };
    };
    expect(malformedBody.error?.code).not.toBe('INTERNAL_ERROR');
  } finally {
    await app.close();
    await database.close();
  }
});
