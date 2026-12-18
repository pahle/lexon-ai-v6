import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { addinTicketIssueResponseSchema } from '@lexon/contracts';
import { test } from '../setup/file-services.js';
import { createAuthFixture } from '../../src/infrastructure/db/testing/auth-fixture.js';
import { createAuditInspector } from '../../src/infrastructure/db/testing/audit-fixture.js';
import { createPlatformPools } from '../../src/infrastructure/db/testing/platform-console-fixture.js';
import { securityHarness } from '../setup/security-harness.js';
import { withVerifiedIdentity } from '../../src/modules/identity-access/identity.types.js';
import { TenantDatabase } from '../../src/infrastructure/db/index.js';
import { AddinHandoffService } from '../../src/modules/word-addin/addin-handoff.service.js';

// F19 task 4: handoff ticket issuance behind cookie identity enforcement.
// Failures are uniform: bearer channel, invalid input, and override attempts
// must not produce distinguishable authentication oracles. Rows carry SHA-256
// hashes only — never plaintext ticket or state material.

const TARGET_ORIGIN = 'https://addin.lexon.example';
const sha256hex = (value: string) =>
  createHash('sha256').update(value).digest('hex');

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
  const service = new AddinHandoffService(database, {
    targetOrigin: TARGET_ORIGIN,
  });
  const security = securityHarness(proof);
  return { proof, audit, database, service, security };
}

const validState = () =>
  Buffer.from(randomUUID()).toString('base64url').padEnd(43, 'a').slice(0, 43);

test('active cookie user in active organization receives a ticket and expiry, never a bearer token', async ({
  services,
}) => {
  const { proof, database, service, security } = await setup(services);
  try {
    const user = await proof.signIn({
      body: {
        name: 'Ticket user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-password-42!',
      },
    });
    await security.identity(user.cookieHeaders, async (identity) => {
      const state = validState();
      const result = await service.issueTicket(identity, { state });
      const parsed = addinTicketIssueResponseSchema.parse(result);
      expect('bearerToken' in parsed).toBe(false);
      expect('bearer' in parsed).toBe(false);
      expect(parsed.targetOrigin).toBe(TARGET_ORIGIN);
      expect(parsed.ticket.length).toBeGreaterThanOrEqual(43);
      const skew = Date.parse(parsed.expiresAt) - Date.now();
      expect(skew).toBeGreaterThan(40_000);
      expect(skew).toBeLessThanOrEqual(60_500);
    });
  } finally {
    await database.close();
  }
});

test('ticket row stores the SHA-256 hash and binding facts, never plaintext', async ({
  services,
}) => {
  const { proof, database, service, security } = await setup(services);
  const pools = createPlatformPools(services);
  try {
    const user = await proof.signIn({
      body: {
        name: 'Hash user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-password-42!',
      },
    });
    await security.identity(user.cookieHeaders, async (identity) => {
      const state = validState();
      const result = await service.issueTicket(identity, { state });
      const rows = await pools.migrator.query(
        `SELECT org_id,user_id,source_session_id,ticket_hash,state_hash,consumed_at,
                expires_at>clock_timestamp() AS unexpired
           FROM app.word_addin_handoff_tickets WHERE user_id=$1`,
        [identity.userId],
      );
      expect(rows.rows).toHaveLength(1);
      const row = rows.rows[0];
      expect(Buffer.from(row.ticket_hash).toString('hex')).toBe(
        sha256hex(result.ticket),
      );
      expect(Buffer.from(row.state_hash).toString('hex')).toBe(
        sha256hex(state),
      );
      expect(row.org_id).toBe(identity.activeOrganizationId);
      expect(row.consumed_at).toBeNull();
      expect(row.unexpired).toBe(true);
      expect(row.source_session_id).toBe(identity.sessionId);
      // No column carries plaintext material.
      const serialized = JSON.stringify(row);
      expect(serialized).not.toContain(result.ticket);
      expect(serialized).not.toContain(state);
    });
  } finally {
    await database.close();
    await pools.close();
  }
});

test('bearer-channel identity fails uniformly as unauthenticated', async ({
  services,
}) => {
  const { proof, database, service, security } = await setup(services);
  try {
    const user = await proof.signIn({
      body: {
        name: 'Bearer user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-password-42!',
      },
    });
    await security.identity(user.cookieHeaders, async (identity) => {
      const bearer = { ...identity, channel: 'bearer' as const };
      const attempt = withVerifiedIdentity(bearer, (forged) =>
        service.issueTicket(forged, { state: validState() }),
      );
      await expect(attempt).rejects.toMatchObject({
        code: 'AUTH_REQUIRED',
        status: 401,
      });
    });
  } finally {
    await database.close();
  }
});

test('override attempts and invalid state values fail validation uniformly', async ({
  services,
}) => {
  const { proof, database, service, security } = await setup(services);
  try {
    const user = await proof.signIn({
      body: {
        name: 'Override user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-password-42!',
      },
    });
    await security.identity(user.cookieHeaders, async (identity) => {
      await expect(
        service.issueTicket(identity, {
          state: validState(),
          organizationId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      await expect(
        service.issueTicket(identity, { state: 'short' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });
  } finally {
    await database.close();
  }
});

test('issuance writes an audit event carrying no credential material', async ({
  services,
}) => {
  const { proof, audit, database, service, security } = await setup(services);
  try {
    const user = await proof.signIn({
      body: {
        name: 'Audit user',
        email: `${randomUUID()}@example.test`,
        password: 'Handoff-password-42!',
      },
    });
    await security.identity(user.cookieHeaders, async (identity) => {
      const before = await audit.count('word_addin.handoff_ticket_issued.v1');
      const result = await service.issueTicket(identity, {
        state: validState(),
      });
      expect(await audit.count('word_addin.handoff_ticket_issued.v1')).toBe(
        before + 1,
      );
      const serialized = await audit.serializedEvents();
      expect(serialized).not.toContain(result.ticket);
      expect(serialized).toContain(identity.activeOrganizationId);
      expect(serialized).toContain('word_addin.handoff_ticket_issued.v1');
    });
  } finally {
    await database.close();
  }
});
