import { expect, test } from 'vitest';
import { AuditEventPageSchema, AuditExportJobPageSchema, } from '../src/usage-audit.js';
const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const row = {
    eventId: uuid,
    version: 1,
    type: 'chat.created.v1',
    occurredAt: new Date().toISOString(),
    outcome: 'success',
    actorUserId: uuid,
    subjectUserId: null,
    sessionId: null,
    orgId: uuid,
    invitationId: null,
    memberId: null,
    requestId: null,
    metadata: {},
};
test('audit event pages carry opaque database cursors rather than uuid cursors', () => {
    const cursor = Buffer.from(JSON.stringify([row.occurredAt, row.eventId])).toString('base64url');
    expect(AuditEventPageSchema.parse({
        items: [row],
        pageInfo: { nextCursor: cursor },
    }).pageInfo.nextCursor).toBe(cursor);
    expect(AuditEventPageSchema.parse({ items: [], pageInfo: { nextCursor: null } })
        .pageInfo.nextCursor).toBeNull();
});
test('audit export pages do not require cursor-shaped strings when unpaginated', () => {
    const job = {
        exportId: uuid,
        scope: 'personal',
        orgId: null,
        status: 'queued',
        rowCount: null,
        byteCount: null,
        errorCode: null,
        createdAt: new Date().toISOString(),
        completedAt: null,
        expiresAt: null,
    };
    expect(AuditExportJobPageSchema.parse({
        items: [job],
        pageInfo: { nextCursor: null },
    }).items).toHaveLength(1);
});
//# sourceMappingURL=usage-audit.spec.js.map