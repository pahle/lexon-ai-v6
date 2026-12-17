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

// F19 task 6 HTTP composition proofs: exchange and refresh are public machine
// endpoints (no guard identity — secrets are the credentials), sign-out is
// bearer-only, and the full handoff -> exchange -> refresh -> sign-out chain
// works over composed HTTP.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

test('composed machine endpoints serve the full session lifecycle over HTTP', async ({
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
  const handoffService = new AddinHandoffService(database, {
    targetOrigin: TARGET_ORIGIN,
  });
  const sessionService = new AddinSessionService(database, proof.integration, {
    targetOrigin: TARGET_ORIGIN,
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
    controllers: [AddinHandoffController, AddinSessionController],
    providers: [
      { provide: AddinHandoffService, useValue: handoffService },
      { provide: AddinSessionService, useValue: sessionService },
    ],
  })
  class Root {}
  const app = await NestFactory.create(Root, { logger: false });
  app.useGlobalFilters(new SafeErrorFilter({ warn: vi.fn() } as never));
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    const origin = await app.getUrl();
    // 1. Exchange with garbage input is the uniform pre-auth rejection — the
    // public route passes the guard and fails inside the service.
    const garbage = await fetch(`${origin}/api/word-addin/exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ticket: 'x'.repeat(43),
        state: 'y'.repeat(43),
        addinVersion: '0.1.0',
      }),
    });
    expect(garbage.status).toBe(401);
    // 2. Real chain: cookie sign-in, ticket issuance, exchange over HTTP.
    const security = securityHarness(proof);
    const email = `${randomUUID()}@example.test`;
    const password = 'Http-lifecycle-42!';
    await proof.signIn({ body: { name: 'Lifecycle user', email, password } });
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
    // 3. Refresh over HTTP rotates.
    const refreshed = await fetch(`${origin}/api/word-addin/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: session.refreshToken }),
    });
    expect(refreshed.status).toBe(201);
    const rotated = addinSessionSchema.parse(await refreshed.json());
    expect(rotated.refreshToken).not.toBe(session.refreshToken);
    // 4. Sign-out is bearer-only: cookie channel fails uniformly.
    const cookieHeadersOut = new Headers(cookieHeaders);
    cookieHeadersOut.set('content-type', 'application/json');
    const cookieSignOut = await fetch(`${origin}/api/word-addin/sign-out`, {
      method: 'POST',
      headers: cookieHeadersOut,
      body: JSON.stringify({ refreshToken: rotated.refreshToken }),
    });
    expect(cookieSignOut.status).toBe(401);
    // 5. Bearer sign-out succeeds and is idempotent.
    const bearerHeaders = new Headers({
      authorization: `Bearer ${rotated.bearerToken}`,
      'content-type': 'application/json',
    });
    const signOut = await fetch(`${origin}/api/word-addin/sign-out`, {
      method: 'POST',
      headers: bearerHeaders,
      body: JSON.stringify({ refreshToken: rotated.refreshToken }),
    });
    expect(signOut.status).toBe(200);
    // 6. Family dead: refresh now fails uniformly.
    const deadRefresh = await fetch(`${origin}/api/word-addin/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: rotated.refreshToken }),
    });
    expect(deadRefresh.status).toBe(401);
    // 7. Bearer dead: the revoked bearer fails uniformly on the machine
    // surface — revocation is effective immediately, not at expiry.
    const deadBearer = await fetch(`${origin}/api/word-addin/sign-out`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${rotated.bearerToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ refreshToken: rotated.refreshToken }),
    });
    expect(deadBearer.status).toBe(401);
    const deadBearerBody = (await deadBearer.json()) as {
      error?: { code?: string };
    };
    expect(deadBearerBody.error?.code).toBe('AUTH_REQUIRED');
  } finally {
    await app.close();
    await database.close();
  }
});
