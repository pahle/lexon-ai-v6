import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { addinSessionSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { securityHarness, responseCookies } from '../setup/security-harness.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';
import { AddinSessionService } from '../../src/modules/word-addin/addin-session.service.js';
import { IdentityError } from '../../src/modules/identity-access/index.js';

// F19 task 6: refresh rotation proofs. Rotation succeeds exactly once per
// grant; reuse of a rotated secret revokes the whole family (theft detection)
// so neither copy can continue; dead bindings fail uniformly.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

async function establishSession(services: {
  appUrl?: string;
  authUrl: string;
  migratorUrl: string;
}) {
  if (!services.appUrl) throw new Error('appUrl required');
  const urls = { ...services, appUrl: services.appUrl };
  const proof = await createAuthFixture(urls);
  const database = new TenantDatabase({
    appUrl: urls.appUrl,
    poolMax: 2,
    statementTimeoutMs: 5000,
  });
  const handoff = new AddinHandoffService(database, {
    targetOrigin: TARGET_ORIGIN,
  });
  const sessions = new AddinSessionService(database, proof.integration, {
    targetOrigin: TARGET_ORIGIN,
  });
  const security = securityHarness(proof);
  const email = `${randomUUID()}@example.test`;
  const password = 'Refresh-password-42!';
  await proof.signIn({ body: { name: 'Refresh user', email, password } });
  const cookieHeaders = responseCookies(
    await security.run('/sign-in/email', { email, password }, new Headers()),
  );
  let ticket!: { ticket: string; state: string };
  await security.identity(cookieHeaders, async (identity) => {
    const state = validState();
    const result = await handoff.issueTicket(identity, { state });
    ticket = { ticket: result.ticket, state };
  });
  const session = await sessions.exchange({
    ticket: ticket.ticket,
    state: ticket.state,
    addinVersion: '0.1.0',
  });
  return { database, sessions, session, proof };
}

test('refresh rotates exactly once: new bearer and refresh secret, old secret dead', async ({
  services,
}) => {
  const env = await establishSession(services);
  try {
    const rotated = await env.sessions.refresh({
      refreshToken: env.session.refreshToken,
    });
    const parsed = addinSessionSchema.parse(rotated);
    expect(parsed.refreshToken).not.toBe(env.session.refreshToken);
    expect(parsed.bearerToken).not.toBe(env.session.bearerToken);
    // The rotated-out secret now fails uniformly.
    const replay = await env.sessions
      .refresh({ refreshToken: env.session.refreshToken })
      .catch((error: unknown) => error);
    expect(replay).toBeInstanceOf(IdentityError);
    expect((replay as IdentityError).code).toBe('AUTH_REQUIRED');
    expect((replay as IdentityError).status).toBe(401);
  } finally {
    await env.database.close();
  }
});

test('reuse of a rotated secret revokes the whole family so the successor dies too', async ({
  services,
}) => {
  const env = await establishSession(services);
  try {
    const rotated = await env.sessions.refresh({
      refreshToken: env.session.refreshToken,
    });
    // Attacker (or confused client) replays the rotated-out secret.
    await env.sessions
      .refresh({ refreshToken: env.session.refreshToken })
      .catch(() => undefined);
    // Theft detection: the legitimate successor is now dead as well.
    const successor = await env.sessions
      .refresh({ refreshToken: rotated.refreshToken })
      .catch((error: unknown) => error);
    expect(successor).toBeInstanceOf(IdentityError);
    expect((successor as IdentityError).code).toBe('AUTH_REQUIRED');
  } finally {
    await env.database.close();
  }
});

test('unknown and malformed refresh secrets fail with the identical rejection', async ({
  services,
}) => {
  const env = await establishSession(services);
  try {
    const failures: { code?: string; message?: string }[] = [];
    for (const input of [
      { refreshToken: validState() },
      { refreshToken: 'short' },
      { wrongKey: validState() },
    ]) {
      const failure = await env.sessions
        .refresh(input)
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(IdentityError);
      failures.push(failure as IdentityError);
    }
    expect(failures[0]!.code).toBe('AUTH_REQUIRED');
    expect(failures[1]!.code).toBe(failures[0]!.code);
    expect(failures[2]!.code).toBe(failures[0]!.code);
    expect(failures[1]!.message).toBe(failures[0]!.message);
    expect(failures[2]!.message).toBe(failures[0]!.message);
  } finally {
    await env.database.close();
  }
});

test('sign-out revokes the refresh family and repeated sign-out is uniform success', async ({
  services,
}) => {
  const env = await establishSession(services);
  try {
    const first = await env.sessions.signOut(
      {
        orgId: env.session.organizationId,
        userId: env.session.userId,
        sessionId: 'irrelevant',
      },
      { refreshToken: env.session.refreshToken },
    );
    expect(first).toEqual({ revoked: true });
    // Family dead: refresh fails uniformly.
    const after = await env.sessions
      .refresh({ refreshToken: env.session.refreshToken })
      .catch((error: unknown) => error);
    expect(after).toBeInstanceOf(IdentityError);
    expect((after as IdentityError).code).toBe('AUTH_REQUIRED');
    // Repeated sign-out returns the same success.
    const second = await env.sessions.signOut(
      {
        orgId: env.session.organizationId,
        userId: env.session.userId,
        sessionId: 'irrelevant',
      },
      { refreshToken: env.session.refreshToken },
    );
    expect(second).toEqual({ revoked: true });
  } finally {
    await env.database.close();
  }
});
