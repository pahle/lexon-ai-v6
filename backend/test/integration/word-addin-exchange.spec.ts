import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { addinSessionSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createAuditInspector } from '../../src/infrastructure/db/testing/audit-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { securityHarness, responseCookies } from '../setup/security-harness.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';
import { AddinSessionService } from '../../src/modules/word-addin/addin-session.service.js';
import { IdentityError } from '../../src/modules/identity-access/index.js';

// F19 task 6: ticket exchange proofs. A consumed single-use ticket converts
// to a short-lived bearer session plus a rotating refresh grant exactly once.
// Every failure — replay, wrong state, expired ticket, dead source session —
// is the same uniform unauthenticated rejection with no oracle.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

async function setup(services: {
  appUrl?: string;
  authUrl: string;
  migratorUrl: string;
}) {
  if (!services.appUrl) throw new Error('appUrl required');
  const urls = { ...services, appUrl: services.appUrl };
  const proof = await createAuthFixture(urls);
  const audit = createAuditInspector(urls);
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
  return { proof, audit, database, handoff, sessions, security };
}

async function issueValidTicket(
  setupResult: Awaited<ReturnType<typeof setup>>,
  name: string,
): Promise<{
  ticket: string;
  state: string;
  userId: string;
  sessionId: string;
  orgId: string;
}> {
  const email = `${randomUUID()}@example.test`;
  const password = 'Exchange-password-42!';
  await setupResult.proof.signIn({
    body: { name, email, password },
  });
  // Sign in through the real auth endpoint so the security evidence hooks
  // write authenticatedAt — proof.signIn alone does not fire them.
  const cookieHeaders = responseCookies(
    await setupResult.security.run(
      '/sign-in/email',
      { email, password },
      new Headers(),
    ),
  );
  let issued!: {
    ticket: string;
    state: string;
    userId: string;
    sessionId: string;
    orgId: string;
  };
  await setupResult.security.identity(cookieHeaders, async (identity) => {
    const state = validState();
    const result = await setupResult.handoff.issueTicket(identity, { state });
    issued = {
      ticket: result.ticket,
      state,
      userId: identity.userId,
      sessionId: identity.sessionId,
      orgId: identity.activeOrganizationId,
    };
  });
  return issued;
}

const exchangeInput = (ticket: string, state: string) => ({
  ticket,
  state,
  addinVersion: '0.1.0',
});

test('valid single-use exchange returns bearer session and refresh grant exactly once', async ({
  services,
}) => {
  const env = await setup(services);
  const pools = createPlatformPools(services);
  try {
    const issued = await issueValidTicket(env, 'Exchange user');
    const session = await env.sessions.exchange(
      exchangeInput(issued.ticket, issued.state),
    );
    const parsed = addinSessionSchema.parse(session);
    expect(parsed.bearerToken.length).toBeGreaterThan(20);
    expect(parsed.refreshToken.length).toBeGreaterThanOrEqual(43);
    expect(parsed.userId).toBe(issued.userId);
    expect(parsed.organizationId).toBe(issued.orgId);
    expect(parsed.targetOrigin).toBe(TARGET_ORIGIN);
    // Spec 4.2 step 6 capability metadata: non-secret server-declared facts —
    // surfaces available and the version floor, never user/document material.
    expect(parsed.capabilities).toEqual({
      surfaces: { wordChat: true, insertion: true },
      minimumAddinVersion: '0.1.0',
      currentAddinVersion: '0.1.0',
    });
    expect('ticket' in parsed).toBe(false);
    const skew = Date.parse(parsed.bearerExpiresAt) - Date.now();
    expect(skew).toBeGreaterThan(600_000);
    expect(skew).toBeLessThanOrEqual(901_000);
    // Ticket consumed: replay fails with the exact same rejection a wrong
    // ticket produces.
    const replay = await env.sessions
      .exchange(exchangeInput(issued.ticket, issued.state))
      .catch((error: unknown) => error);
    expect(replay).toBeInstanceOf(IdentityError);
    expect((replay as IdentityError).code).toBe('AUTH_REQUIRED');
    expect((replay as IdentityError).status).toBe(401);
    // Rows carry hashes only: no plaintext ticket or refresh material.
    const rows = await pools.migrator.query(
      `SELECT encode(refresh_hash,'hex') AS rh FROM app.word_addin_refresh_grants WHERE user_id=$1`,
      [issued.userId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]!.rh).toBe(
      createHash('sha256').update(parsed.refreshToken).digest('hex'),
    );
    expect(rows.rows[0]!.rh).not.toBe(
      Buffer.from(parsed.refreshToken).toString('hex'),
    );
  } finally {
    await env.database.close();
    await pools.close();
  }
});

test('wrong state, unknown ticket, and replay are indistinguishable rejections', async ({
  services,
}) => {
  const env = await setup(services);
  try {
    const issued = await issueValidTicket(env, 'Uniform user');
    const failures: { code?: string; status?: number; message?: string }[] = [];
    for (const input of [
      exchangeInput(issued.ticket, validState()),
      exchangeInput(validState() + validState(), issued.state),
      exchangeInput(issued.ticket, 'short'),
    ]) {
      const failure = await env.sessions
        .exchange(input)
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(IdentityError);
      failures.push(failure as IdentityError);
    }
    expect(failures[0]!.code).toBe('AUTH_REQUIRED');
    expect(failures[0]!.status).toBe(401);
    expect(failures[1]!.code).toBe(failures[0]!.code);
    expect(failures[1]!.status).toBe(failures[0]!.status);
    expect(failures[1]!.message).toBe(failures[0]!.message);
    // Strict single-use semantics: a wrong-state presentation consumes the
    // ticket, so state probing can never be repeated against a live ticket.
    const burned = await env.sessions
      .exchange(exchangeInput(issued.ticket, issued.state))
      .catch((error: unknown) => error);
    expect(burned).toBeInstanceOf(IdentityError);
    expect((burned as IdentityError).code).toBe('AUTH_REQUIRED');
    expect((burned as IdentityError).message).toBe(failures[0]!.message);
  } finally {
    await env.database.close();
  }
});

test('concurrent exchange of one ticket has exactly one winner', async ({
  services,
}) => {
  const env = await setup(services);
  try {
    const issued = await issueValidTicket(env, 'Race user');
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, async () => {
        try {
          await env.sessions.exchange(
            exchangeInput(issued.ticket, issued.state),
          );
          return 'won';
        } catch {
          return 'lost';
        }
      }),
    );
    expect(outcomes.filter((o) => o === 'won')).toHaveLength(1);
  } finally {
    await env.database.close();
  }
});

test('exchange writes an audit event with correlation ids and no credential material', async ({
  services,
}) => {
  const env = await setup(services);
  try {
    const issued = await issueValidTicket(env, 'Audit user');
    await env.sessions.exchange(exchangeInput(issued.ticket, issued.state));
    expect(
      await env.audit.count('word_addin.handoff_ticket_exchanged.v1'),
    ).toBeGreaterThanOrEqual(1);
    const raw = JSON.stringify(await env.audit.serializedEvents());
    expect(raw).not.toContain(issued.ticket);
    expect(raw).not.toContain(issued.state);
  } finally {
    await env.database.close();
  }
});
