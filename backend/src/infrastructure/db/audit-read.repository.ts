import { requireSession, type TenantSession } from './tenant-session.js';
import type { AuditQuery, AuditEventRow } from '@lexon/contracts';

interface Row {
  event_id: string;
  version: number;
  type: string;
  occurred_at: Date;
  outcome: 'success' | 'failure' | 'refused';
  actor_user_id: string | null;
  subject_user_id: string | null;
  session_id: string | null;
  org_id: string | null;
  invitation_id: string | null;
  member_id: string | null;
  request_id: string | null;
  metadata: Record<string, unknown>;
}

function encodeCursor(row: Row): string {
  return Buffer.from(
    JSON.stringify([row.occurred_at.toISOString(), row.event_id]),
  ).toString('base64url');
}
function decodeCursor(cursor: string | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 2 ||
      typeof parsed[0] !== 'string' ||
      typeof parsed[1] !== 'string'
    )
      return null;
    const occurredAt = new Date(parsed[0]);
    const validDate =
      !Number.isNaN(occurredAt.getTime()) &&
      occurredAt.toISOString() === parsed[0];
    const validEventId =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        parsed[1],
      );
    return validDate && validEventId ? [parsed[0], parsed[1]] : null;
  } catch {
    return null;
  }
}
function map(row: Row): AuditEventRow {
  return {
    eventId: row.event_id,
    version: 1,
    type: row.type,
    occurredAt: row.occurred_at.toISOString(),
    outcome: row.outcome,
    actorUserId: row.actor_user_id,
    subjectUserId: row.subject_user_id,
    sessionId: row.session_id,
    orgId: row.org_id,
    invitationId: row.invitation_id,
    memberId: row.member_id,
    requestId: row.request_id,
    metadata: row.metadata,
  };
}

export class InvalidAuditCursorError extends Error {
  constructor() {
    super('Invalid audit cursor');
    this.name = 'InvalidAuditCursorError';
  }
}

export class AuditReadRepository {
  async list(
    tx: TenantSession,
    scope: 'personal' | 'organization',
    query: AuditQuery,
  ): Promise<{ items: AuditEventRow[]; nextCursor: string | null }> {
    const { client, ctx } = requireSession(tx);
    const limit = query.limit ?? 50;
    const where: string[] = [];
    const values: unknown[] = [];
    const add = (fragment: string, value?: unknown) => {
      if (value !== undefined) values.push(value);
      where.push(fragment.replace('$?', `$${values.length}`));
    };
    if (scope === 'organization') add('org_id=$?', ctx.orgId);
    else {
      values.push(ctx.userId);
      where.push(
        `(actor_user_id=$${values.length} OR subject_user_id=$${values.length})`,
      );
    }
    if (query.type) add('type=$?', query.type);
    if (query.category) add(`type LIKE $?`, `${query.category}.%`);
    if (query.outcome) add('outcome=$?', query.outcome);
    if (query.from) add('occurred_at>=$?', new Date(query.from));
    if (query.to) add('occurred_at<=$?', new Date(query.to));
    if (scope === 'organization' && query.actorUserId)
      add('actor_user_id=$?', query.actorUserId);
    const cursor = decodeCursor(query.cursor);
    if (query.cursor && !cursor) throw new InvalidAuditCursorError();
    if (cursor) {
      values.push(new Date(cursor[0]), cursor[1]);
      where.push(
        `(occurred_at,event_id) < ($${values.length - 1},$${values.length}::uuid)`,
      );
    }
    values.push(limit + 1);
    const result = await client.query<Row>(
      `SELECT event_id,version,type,occurred_at,outcome,actor_user_id,subject_user_id,
              session_id,org_id,invitation_id,member_id,request_id,metadata
       FROM ops.audit_events
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY occurred_at DESC,event_id DESC
       LIMIT $${values.length}`,
      values,
    );
    const rows = result.rows.slice(0, limit);
    return {
      items: rows.map(map),
      nextCursor:
        result.rows.length > limit && rows.length
          ? encodeCursor(rows[rows.length - 1]!)
          : null,
    };
  }

  async searchActors(
    tx: TenantSession,
    q: string,
    limit: number,
  ): Promise<{ userId: string; name: string; email: string }[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      user_id: string;
      name: string;
      email: string;
    }>('SELECT * FROM ops.lexon_audit_actor_search($1,$2,$3,$4)', [
      ctx.orgId,
      ctx.userId,
      q,
      limit,
    ]);
    return result.rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
    }));
  }
}
