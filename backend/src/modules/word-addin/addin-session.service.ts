import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AuthIntegration } from '../../infrastructure/db/index.js';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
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

const refreshInput = z.strictObject({
  refreshToken: z.string().min(43).max(86),
});

const sha256 = (value: string) => createHash('sha256').update(value).digest();
const hexBytea = (value: Buffer) => `\\x${value.toString('hex')}`;

export interface AddinSessionConfig {
  targetOrigin: string | null;
  minimumVersion?: string;
  currentVersion?: string;
}

// Spec 4.2 step 6: exchange/refresh return capability metadata — non-secret
// server-declared facts only. Both surfaces are unconditionally available in
// this deployment shape; the version fields let the task pane render upgrade
// state without a second round trip.
function capabilityMetadata(config: AddinSessionConfig) {
  return {
    surfaces: { wordChat: true, insertion: true },
    minimumAddinVersion: config.minimumVersion ?? '0.1.0',
    currentAddinVersion:
      config.currentVersion ?? config.minimumVersion ?? '0.1.0',
  };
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
    capabilities: ReturnType<typeof capabilityMetadata>;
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
      capabilities: capabilityMetadata(this.config),
    };
  }

  /**
   * Rotate a refresh grant exactly once and mint a fresh bearer session.
   * The replacement secret is generated here and only its hash ever reaches
   * the database. When post-rotation verification fails (dead source session
   * or broken membership) the family is revoked and the caller receives the
   * same uniform rejection as any other failure — the new secret dies with
   * the response and is never persisted in plaintext anywhere.
   */
  async refresh(input: unknown): Promise<{
    bearerToken: string;
    bearerExpiresAt: string;
    refreshToken: string;
    userId: string;
    organizationId: string;
    targetOrigin: string;
    capabilities: ReturnType<typeof capabilityMetadata>;
  }> {
    if (!this.config.targetOrigin) this.uniform();
    const parsed = refreshInput.safeParse(input);
    if (!parsed.success) this.uniform();
    const replacement = randomBytes(32).toString('base64url');
    const rotated = await this.database.withTenant(
      { orgId: ZERO_ORG },
      async (tx) =>
        (
          await requireSession(tx).client.query<{
            org_id: string;
            user_id: string;
            family_id: string;
            source_session_id: string;
          }>('SELECT * FROM ops.lexon_addin_rotate_refresh_grant($1,$2)', [
            hexBytea(sha256(parsed.data.refreshToken)),
            hexBytea(sha256(replacement)),
          ])
        ).rows,
    );
    const row = rotated[0];
    if (!row) this.uniform();
    const issued = await this.issueFromBinding({
      userId: row.user_id,
      sessionId: row.source_session_id,
      orgId: row.org_id,
    });
    if (!issued) {
      await this.revokeFamily(
        row.org_id,
        row.user_id,
        parsed.data.refreshToken,
      );
      this.uniform();
    }
    await this.database.withTenant(
      { orgId: row.org_id, userId: row.user_id },
      async (tx) => {
        await this.audit.append(tx, {
          version: 1,
          type: 'word_addin.refresh_rotated.v1',
          outcome: 'success',
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          actorUserId: row.user_id,
          subjectUserId: row.user_id,
          sessionId: issued.sessionId,
          orgId: row.org_id,
          metadata: { familyId: row.family_id },
        });
      },
    );
    return {
      bearerToken: issued.token,
      bearerExpiresAt: issued.expiresAt,
      refreshToken: replacement,
      userId: row.user_id,
      organizationId: row.org_id,
      targetOrigin: this.config.targetOrigin!,
      capabilities: capabilityMetadata(this.config),
    };
  }

  /**
   * Bearer-authenticated sign-out: revokes the refresh family keyed by the
   * held refresh secret and the bearer session itself. Repeated sign-out is
   * uniform success — revocation is idempotent by design.
   */
  async signOut(
    binding: { orgId: string; userId: string; sessionId: string },
    input: unknown,
  ): Promise<{ revoked: true }> {
    const parsed = refreshInput.safeParse(input);
    if (parsed.success)
      await this.revokeFamily(
        binding.orgId,
        binding.userId,
        parsed.data.refreshToken,
      );
    // The bearer itself dies too — without this the machine credential
    // would stay live for the remainder of its 15-minute TTL after an
    // explicit sign-out. Revocation is idempotent: a second sign-out of an
    // already-dead session is still uniform success.
    try {
      await this.integration.transaction(async (tx) => {
        await tx.call('lexonRevokeOwnSession', {
          body: { userId: binding.userId, sessionId: binding.sessionId },
        });
      });
    } catch {
      // Family revocation already landed; a bearer that cannot be found is
      // already dead — either way the sign-out outcome is achieved.
    }
    // Content-free revocation audit: the family identifier only, never
    // secret material. Idempotent sign-outs audit identically — the row
    // records the revocation intent, not whether material remained.
    if (parsed.success) {
      const familyId = await this.familyIdFor(
        binding.orgId,
        binding.userId,
        parsed.data.refreshToken,
      ).catch(() => null);
      if (familyId)
        try {
          await this.database.withTenant(binding, async (tx) => {
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type: 'word_addin.session_revoked.v1',
              outcome: 'success',
              actorUserId: binding.userId,
              subjectUserId: binding.userId,
              sessionId: binding.sessionId,
              orgId: binding.orgId,
              metadata: { familyId },
            });
          });
        } catch {
          // Audit failure never converts a completed revocation into noise.
        }
    }
    return { revoked: true };
  }

  private async revokeFamily(
    orgId: string,
    userId: string,
    refreshToken: string,
  ): Promise<void> {
    await this.database.withTenant({ orgId, userId }, async (tx) => {
      await requireSession(tx).client.query(
        'SELECT ops.lexon_addin_revoke_refresh_family($1,$2,$3)',
        [orgId, userId, hexBytea(sha256(refreshToken))],
      );
    });
  }

  private async familyIdFor(
    orgId: string,
    userId: string,
    refreshToken: string,
  ): Promise<string | null> {
    return this.database.withTenant({ orgId, userId }, async (tx) => {
      const row = await requireSession(tx).client.query<{
        family_id: string;
      }>(
        'SELECT family_id FROM app.word_addin_refresh_grants WHERE org_id=$1 AND user_id=$2 AND refresh_hash=$3 LIMIT 1',
        [orgId, userId, hexBytea(sha256(refreshToken))],
      );
      return row.rows[0]?.family_id ?? null;
    });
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
          new Date(source.expiresAt) <= new Date() ||
          !source.authenticatedAt
        ) {
          return null;
        }
        // Membership verification targets the grant/ticket-bound organization
        // explicitly: the source cookie session's current selection is not
        // authority here — it legitimately moves on during an organization
        // switch while the prior family must survive until cleanup.
        const selection = await tx.call('lexonSelectionFacts', {
          body: {
            userId: binding.userId,
            sessionId: binding.sessionId,
            targetOrganizationId: binding.orgId,
          },
        });
        if (
          !selection.targetMember ||
          selection.target?.state !== 'active' ||
          selection.target?.id !== binding.orgId
        ) {
          return null;
        }
        if (selection.target.require2fa && !source.mfaVerifiedAt) return null;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + BEARER_SECONDS * 1000);
        const bearer = await tx.call('lexonIssueAddinBearer', {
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
    } catch {
      // Any verification or issuance failure is the uniform rejection.
      return null;
    }
  }
}
