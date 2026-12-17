import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { expect, vi } from 'vitest';
import { addinTicketIssueResponseSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { IdentityAccessModule } from '../../src/modules/identity-access/index.js';
import { unlimitedLimiter } from '../setup/unlimited-limiter.js';
import { SafeErrorFilter } from '../../src/modules/platform/error.filter.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffController } from '../../src/modules/word-addin/addin-handoff.controller.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';

// F19 task 4 HTTP composition proof: the guarded endpoint is wired through
// the shared tenant guard — unauthenticated and cookie-less callers fail
// uniformly, active cookie users receive the contract response.

test('composed handoff endpoint fails unauthenticated callers uniformly and issues for cookie users', async ({
  services,
}) => {
  const proof = await createAuthFixture(services);
  const database = new TenantDatabase({
    appUrl: services.appUrl!,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  const service = new AddinHandoffService(database, {
    targetOrigin: 'https://addin.lexon.example',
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
    controllers: [AddinHandoffController],
    providers: [{ provide: AddinHandoffService, useValue: service }],
  })
  class Root {}
  const app = await NestFactory.create(Root, { logger: false });
  app.useGlobalFilters(new SafeErrorFilter({ warn: vi.fn() } as never));
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  try {
    const origin = await app.getUrl();
    const url = `${origin}/api/word-addin/handoff-tickets`;
    // Unauthenticated: no cookies at all.
    const anonymous = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state: 'a'.repeat(43) }),
    });
    expect(anonymous.status).toBe(401);
    const anonymousBody = await anonymous.json();
    // Active cookie user.
    const user = await proof.signIn({
      body: {
        name: 'HTTP ticket user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-http-42!',
      },
    });
    const headers = new Headers(user.cookieHeaders);
    headers.set('content-type', 'application/json');
    const issued = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ state: 'a'.repeat(43) }),
    });
    expect(issued.status).toBe(201);
    const parsed = addinTicketIssueResponseSchema.parse(await issued.json());
    expect('bearerToken' in parsed).toBe(false);
    // Uniform shape: the unauthenticated failure must not oracle which
    // property failed — the safe envelope carries no internal detail.
    expect(JSON.stringify(anonymousBody)).not.toMatch(
      /password|session|cookie/i,
    );
    // Bearer-channel callers fail identically to anonymous callers.
    const bearer = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${randomUUID()}${randomUUID()}`.replaceAll(
          '-',
          '',
        ),
      },
      body: JSON.stringify({ state: 'a'.repeat(43) }),
    });
    expect(bearer.status).toBe(anonymous.status);
  } finally {
    await app.close();
    await database.close();
  }
});
