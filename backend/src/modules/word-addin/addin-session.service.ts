import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthIntegration } from '../../infrastructure/db/index.js';
import { TenantDatabase, requireSession } from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import { IdentityError } from '../identity-access/index.js';

const ZERO_ORG = '00000000-0000-0000-0000-000000000000';
const REFRESH_FAMILY_HOURS = 12;
const BEARER_SECONDS = 900;

const exchangeInput = z.strictObject({
  ticket: z.string().min(43).max(86),
  state: z.string().min(43).max(86),
  addinVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
});

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const hexBytea = (value: Buffer) => `\\x${value.toString('hex')}`;

export interface AddinSessionConfig {
  targetOrigin: string | null;
}

/**
 * F19 task 6: ticket exchange, refresh rotation, and sign-out. Exchange and
 * refresh are pre-authentication machine endpoints: every failure — unknown
 * or replayed tickets, wrong state, expired rows, dead source sessions,
// broken membership — is the same uniform AUTH_REQUIRED rejection so the
 * endpoint carries no oracle. Plaintext tickets/refresh tokens exist only in
 * process memory; rows store SHA-256 hashes only.
 */
@Injectable()
export class AddinSessionService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly integration: AuthIntegration,
    private readonly config: AddinSessionConfig,
  ) {}

  private uniform(): never {
    throw new IdentityError('AUTH_REQUIRED', 401);
  }

  async exchange(input: unknown): Promise<{
    bearerToken: string;
    bearerExpiresAt: string;
    refreshToken: string;
    userId: string;
    organizationId: string;
    targetOrigin: string;
  }> {
    if (!this.config.targetOrigin) this.uniform();
    const parsed = exchangeInput.safeParse(input);
    if (!parsed.success) this.uniform();
    const { ticket, state } = parsed.data;
    // Consume atomically through the definer; context is irrelevant because
    // the definer is the only execution path and bypasses RLS by ownership.
    const consumed = await this.database.withTenant(
      { orgId: ZERO_ORG },
      async (tx) =>
        (
          await requireSession(tx).client.query<{
            org_id: string;
            id: string;
            user_id: string;
            source_session_id: string;
            state_hash: Buffer;
          }>('SELECT * FROM ops.lexon_addin_consume_handoff_ticket($1)', [
            hexBytea(sha256(ticket)),
          ])
        ).rows,
    );
    const row = consumed[0];
    if (!row) {
      this.uniform();
    }
    const presented = sha256(state);
    if (
      presented.length !== row.state_hash.length ||
      !timingSafeEqual(presented, row.state_hash)
    ) {
      this.uniform();
    }
    const issued = await this.issueFromBinding({
      userId: row.user_id,
      sessionId: row.source_session_id,
      orgId: row.org_id,
    });
    if (!issued) this.uniform();
    // First refresh grant of a new family, hard-capped at 12 hours and by the
    // source session expiry.
    const refreshToken = randomBytes(32).toString('base64url');
    const familyId = randomUUID();
    const sourceExpiry = Date.parse(issued.sourceExpiresAt);
    const familyExpiry = new Date(
      Math.min(Date.now() + REFRESH_FAMILY_HOURS * 3_600_000, sourceExpiry),
    );
    await this.database.withTenant(
      { orgId: row.org_id, userId: row.user_id },
      async (tx) => {
        await requireSession(tx).client.query(
          `INSERT INTO app.word_addin_refresh_grants
             (org_id,user_id,family_id,bearer_session_id,source_session_id,refresh_hash,expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [
            row.org_id,
            row.user_id,
            familyId,
            issued.sessionId,
            row.source_session_id,
            hexBytea(sha256(refreshToken)),
            familyExpiry.toISOString(),
          ],
        );
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'word_addin.handoff_ticket_exchanged.v1',
          outcome: 'success',
          actorUserId: row.user_id,
          subjectUserId: row.user_id,
          sessionId: issued.sessionId,
          orgId: row.org_id,
          metadata: { ticketId: row.id, familyId },
        });
      },
    );
    return {
      bearerToken: issued.token,
      bearerExpiresAt: issued.expiresAt,
      refreshToken,
      userId: row.user_id,
      organizationId: row.org_id,
      targetOrigin: this.config.targetOrigin!,
    };
  }

  /**
   * Shared verification core: given ticket/grant binding facts, re-verify the
   * source session and organization membership state and issue a fresh bearer
   * through the hardened issuance primitive. Null means any binding is dead.
   */
  private async issueFromBinding(binding: {
    userId: string;
    sessionId: string;
    orgId: string;
  }): Promise<{
    token: string;
    sessionId: string;
    expiresAt: string;
    sourceExpiresAt: string;
  } | null> {
    try {
      return await this.integration.transaction(async (tx) => {
        const bindingFacts = await tx.call('lexonSessionBinding', {
          body: { userId: binding.userId, sessionId: binding.sessionId },
        });
        const source = bindingFacts.session;
        if (
          !source ||
          source.channel !== 'cookie' ||
          source.activeOrganizationId !== binding.orgId ||
          new Date(source.expiresAt) <= new Date() ||
          !source.authenticatedAt
        ) {
          if (process.env.F19_DEBUG)
            console.error('GATE-SOURCE', JSON.stringify({ source, binding }));
          return null;
        }
        const selection = await tx.call('lexonSelectionFacts', {
          body: { userId: binding.userId, sessionId: binding.sessionId },
        });
        if (
          !selection.selectedMember ||
          selection.selected?.state !== 'active' ||
          selection.selected?.id !== binding.orgId
        ) {
          return null;
        }
        if (selection.selected.require2fa && !source.mfaVerifiedAt)
          return null;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + BEARER_SECONDS * 1000);
        const bearer = await tx.call('lexonIssueBearer', {
          body: {
            userId: binding.userId,
            sourceSessionId: binding.sessionId,
            expectedOrganizationId: binding.orgId,
            createdAt: now.toISOString(),
            expiresAt: expiresAt.toISOString(),
            authenticatedAt: new Date(source.authenticatedAt).toISOString(),
            mfaVerifiedAt: source.mfaVerifiedAt
              ? new Date(source.mfaVerifiedAt).toISOString()
              : null,
            reauthenticatedAt: source.reauthenticatedAt
              ? new Date(source.reauthenticatedAt).toISOString()
              : null,
          },
        });
        return {
          token: bearer.token,
          sessionId: bearer.sessionId,
          expiresAt: bearer.expiresAt,
          sourceExpiresAt: new Date(source.expiresAt).toISOString(),
        };
      });
    } catch (error) {
      // Any verification or issuance failure is the uniform rejection.
      return null;
    }
  }
}
