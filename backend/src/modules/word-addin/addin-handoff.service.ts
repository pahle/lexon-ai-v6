import { randomBytes } from 'node:crypto';
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  TenantDatabase,
  requireSession,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import {
  IdentityError,
  type VerifiedIdentity,
} from '../identity-access/index.js';

const issueInput = z
  .strictObject({ state: z.string().min(43).max(86) })
  // org/user override attempts are validation failures, never honored input.
  .refine(
    (value) =>
      !('organizationId' in value || 'orgId' in value || 'userId' in value),
  );

const sha256 = (value: string) => createHash('sha256').update(value).digest();

export interface AddinHandoffConfig {
  /** Server-configured exact add-in origin returned as non-secret bootstrap
   * metadata; client-supplied target origins are never trusted. Null means
   * the deployment has no add-in host configured and issuance fails closed. */
  targetOrigin: string | null;
  ticketTtlSeconds?: number;
}

/**
 * F19 task 4: single-use handoff ticket issuance. Cookie-only web endpoint
 * backing the dialog handoff (spec §4.2): the bearer channel must fail
 * uniformly as unauthenticated so an add-in bearer can never mint further
 * tickets. Rows store SHA-256 hashes only; plaintext exists solely in process
 * memory for the response and is never logged.
 */
@Injectable()
export class AddinHandoffService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly config: AddinHandoffConfig,
  ) {}

  async issueTicket(
    identity: VerifiedIdentity,
    input: unknown,
  ): Promise<{ ticket: string; expiresAt: string; targetOrigin: string }> {
    // Uniform failure: the bearer channel is unauthenticated for issuance.
    if (identity.channel !== 'cookie')
      throw new IdentityError('AUTH_REQUIRED', 401);
    if (!this.config.targetOrigin)
      throw new IdentityError('AUTH_UNAVAILABLE', 503);
    const parsed = issueInput.safeParse(input);
    if (!parsed.success) throw new IdentityError('VALIDATION_ERROR', 400);
    const ttl = this.config.ticketTtlSeconds ?? 60;
    const ticket = randomBytes(32).toString('base64url');
    const orgId = identity.activeOrganizationId;
    const expiresAt = await this.database.withTenant(
      { orgId, userId: identity.userId },
      async (tx) => {
        const inserted = await requireSession(tx).client.query<{
          expires_at: Date;
          id: string;
        }>(
          `INSERT INTO app.word_addin_handoff_tickets
             (org_id,user_id,source_session_id,ticket_hash,state_hash,created_at,expires_at)
           SELECT $1,$2,$3,$4,$5, stamp, stamp+make_interval(secs=>$6)
             FROM (SELECT clock_timestamp() AS stamp) seed
           RETURNING id,expires_at`,
          [
            orgId,
            identity.userId,
            identity.sessionId,
            sha256(ticket),
            sha256(parsed.data.state),
            ttl,
          ],
        );
        const row = inserted.rows[0];
        if (!row) throw new IdentityError('AUTH_UNAVAILABLE', 503);
        await this.audit.append(tx, {
          version: 1,
          type: 'word_addin.handoff_ticket_issued.v1',
          outcome: 'success',
          eventId: crypto.randomUUID(),
          occurredAt: new Date().toISOString(),
          actorUserId: identity.userId,
          subjectUserId: identity.userId,
          sessionId: identity.sessionId,
          orgId,
          metadata: { ticketId: row.id },
        });
        return row.expires_at;
      },
    );
    return {
      ticket,
      expiresAt: expiresAt.toISOString(),
      targetOrigin: this.config.targetOrigin,
    };
  }
}
