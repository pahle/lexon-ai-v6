import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  AuditEventSchema,
  correlateEmail,
} from '../../src/modules/audit/index.js';

const event = () => ({
  version: 1,
  eventId: randomUUID(),
  type: 'identity.sign_in_failed.v1',
  occurredAt: new Date().toISOString(),
  outcome: 'failure',
  metadata: {
    subjectHmac: 'a'.repeat(64),
    keyId: 'test-v1',
    reason: 'invalid_credentials',
  },
});

test('security audits contain only the verified actor, session IDs and a closed action', () => {
  const security = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type: 'identity.security_changed.v1',
    outcome: 'success',
    subjectUserId: randomUUID(),
    actorUserId: randomUUID(),
    sessionId: randomUUID(),
    metadata: { action: 'mfa_verified' },
  };
  expect(AuditEventSchema.safeParse(security).success).toBe(true);
  for (const metadata of [
    { action: 'unknown' },
    { action: 'mfa_verified', code: '123456' },
    { action: 'mfa_verified', secret: 'private' },
    { action: 'mfa_verified', backupCodes: ['private'] },
  ])
    expect(AuditEventSchema.safeParse({ ...security, metadata }).success).toBe(
      false,
    );
});

test('strict audit schema accepts only versioned events, IDs and event-specific metadata', () => {
  expect(AuditEventSchema.safeParse(event()).success).toBe(true);
  for (const invalid of [
    { ...event(), type: 'unknown.v1' },
    { ...event(), version: 2 },
    { ...event(), eventId: 'bad-id' },
    { ...event(), actorUserId: 'not-a-uuid' },
    { ...event(), occurredAt: 'yesterday' },
    { ...event(), email: 'person@example.test' },
    { ...event(), metadata: { email: 'person@example.test' } },
    { ...event(), metadata: { ip: '127.0.0.1' } },
    {
      ...event(),
      metadata: { url: 'https://example.test/reset?token=secret' },
    },
    { ...event(), metadata: { error: 'secret-sentinel' } },
    { ...event(), metadata: { reason: 'secret-sentinel' } },
    { ...event(), subjectUserId: randomUUID() },
  ])
    expect(AuditEventSchema.safeParse(invalid).success).toBe(false);
});

test('known failed subjects use user IDs and never retain email correlation', () => {
  expect(
    AuditEventSchema.safeParse({
      ...event(),
      subjectUserId: randomUUID(),
      metadata: { reason: 'invalid_credentials' },
    }).success,
  ).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...event(),
      metadata: { reason: 'invalid_credentials' },
    }).success,
  ).toBe(false);
});

test('email correlation uses domain-separated keyed SHA256 and safe key identifiers', () => {
  const first = correlateEmail('person@example.test', 'a'.repeat(48), 'key-v1');
  expect(first).toEqual(
    correlateEmail('person@example.test', 'a'.repeat(48), 'key-v1'),
  );
  expect(first.subjectHmac).toMatch(/^[a-f0-9]{64}$/);
  expect(first.subjectHmac).not.toBe(
    correlateEmail('person@example.test', 'b'.repeat(48), 'key-v1').subjectHmac,
  );
  expect(JSON.stringify(first).includes('person@example.test')).toBe(false);
  expect(() =>
    correlateEmail(
      'person@example.test',
      'a'.repeat(48),
      'person@example.test',
    ),
  ).toThrow();
});

test('email correlation ignores surrounding whitespace and letter case', () => {
  expect(
    correlateEmail('  Person@Example.TEST\n', 'a'.repeat(48), 'key-v1'),
  ).toEqual(correlateEmail('person@example.test', 'a'.repeat(48), 'key-v1'));
});

test('departure audit accepts fixed reasons and rejects recipient email metadata', () => {
  const departure = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type: 'organization.member_departed.v1',
    outcome: 'success',
    actorUserId: randomUUID(),
    subjectUserId: randomUUID(),
    orgId: randomUUID(),
    memberId: randomUUID(),
    metadata: { reason: 'leave' },
  };
  expect(AuditEventSchema.safeParse(departure).success).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...departure,
      metadata: { reason: 'leave', email: 'private@example.test' },
    }).success,
  ).toBe(false);
});

test('session lifecycle audit metadata cannot contain Bearer tokens', () => {
  const event = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type: 'identity.session_changed.v1',
    outcome: 'success',
    actorUserId: randomUUID(),
    subjectUserId: randomUUID(),
    sessionId: randomUUID(),
    metadata: { action: 'bearer_issued' },
  };
  expect(AuditEventSchema.safeParse(event).success).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...event,
      metadata: { ...event.metadata, token: 'secret' },
    }).success,
  ).toBe(false);
});

test('document audit events carry ids, counts, and reason codes only', () => {
  const base = () => ({
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    outcome: 'success',
    actorUserId: randomUUID(),
    orgId: randomUUID(),
  });
  const documentId = randomUUID();
  const documentVersionId = randomUUID();
  const projectId = randomUUID();
  const accepted = [
    {
      type: 'document.uploaded.v1',
      metadata: {
        projectId,
        documentId,
        documentVersionId,
        versionNumber: 1,
        sizeBytes: 1024,
      },
    },
    {
      type: 'document.upload_refused.v1',
      outcome: 'refused',
      metadata: { projectId, reason: 'batch_too_large' },
    },
    {
      type: 'document.blocked.v1',
      outcome: 'failure',
      metadata: {
        projectId,
        documentId,
        documentVersionId,
        reason: 'malware_detected',
      },
    },
    {
      type: 'document.processing_failed.v1',
      outcome: 'failure',
      metadata: {
        projectId,
        documentId,
        documentVersionId,
        reason: 'parser_timeout',
      },
    },
    {
      type: 'document.version_created.v1',
      metadata: { projectId, documentId, documentVersionId, versionNumber: 2 },
    },
    {
      type: 'document.renamed.v1',
      metadata: { projectId, documentId },
    },
    {
      type: 'document.downloaded.v1',
      metadata: { projectId, documentId, documentVersionId },
    },
    {
      type: 'document.viewed.v1',
      sessionId: randomUUID(),
      metadata: { projectId, documentId, documentVersionId },
    },
    {
      type: 'document.deleted.v1',
      metadata: { projectId, documentId, versionCount: 3 },
    },
    {
      type: 'document.dek_created.v1',
      metadata: { dekId: randomUUID() },
    },
    {
      type: 'document.kek_rewrapped.v1',
      metadata: { dekId: randomUUID() },
    },
  ];
  for (const shape of accepted) {
    const { type, metadata, ...rest } = shape;
    expect(
      AuditEventSchema.safeParse({ ...base(), type, metadata, ...rest })
        .success,
      type,
    ).toBe(true);
  }
});

test('document audit metadata never carries names, object keys, checksums, or parser output', () => {
  const base = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type: 'document.uploaded.v1',
    outcome: 'success',
    actorUserId: randomUUID(),
    orgId: randomUUID(),
    metadata: {
      projectId: randomUUID(),
      documentId: randomUUID(),
      documentVersionId: randomUUID(),
      versionNumber: 1,
      sizeBytes: 1024,
    },
  };
  for (const metadata of [
    { ...base.metadata, fileName: 'secret.pdf' },
    { ...base.metadata, originalFileName: 'secret.pdf' },
    { ...base.metadata, objectKey: 'quarantine/secret' },
    { ...base.metadata, sha256: 'a'.repeat(64) },
    { ...base.metadata, parserMessage: 'secret' },
    { ...base.metadata, text: 'secret' },
  ])
    expect(AuditEventSchema.safeParse({ ...base, metadata }).success).toBe(
      false,
    );
  const refused = {
    ...base,
    type: 'document.upload_refused.v1',
    outcome: 'refused',
    metadata: { projectId: randomUUID(), reason: 'file_too_large' },
  };
  expect(AuditEventSchema.safeParse(refused).success).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...refused,
      metadata: { ...refused.metadata, reason: 'virus_found' },
    }).success,
  ).toBe(false);
});

test('F18 legal-hold audits admit note presence/length but never note text', () => {
  const baseEvent = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    outcome: 'success',
    orgId: randomUUID(),
    actorUserId: randomUUID(),
  };
  for (const [type, action] of [
    ['legal_hold.set.v1', 'set'],
    ['legal_hold.lifted.v1', 'lifted'],
    ['legal_hold.override_lifted.v1', 'override'],
  ] as const) {
    expect(
      AuditEventSchema.safeParse({
        ...baseEvent,
        type,
        metadata: {
          legalHoldId: randomUUID(),
          resourceType: 'document',
          resourceId: randomUUID(),
          action,
          basisNotePresent: true,
          basisNoteLength: 42,
        },
      }).success,
    ).toBe(true);
    for (const metadata of [
      {
        legalHoldId: randomUUID(),
        resourceType: 'document',
        resourceId: randomUUID(),
        action,
        basisNotePresent: true,
        basisNoteLength: 42,
        basisNote: 'secret note',
      },
      {
        legalHoldId: randomUUID(),
        resourceType: 'document',
        resourceId: randomUUID(),
        action,
        note: 'secret note',
      },
    ])
      expect(
        AuditEventSchema.safeParse({ ...baseEvent, type, metadata }).success,
      ).toBe(false);
  }
});

test('F18 retention policy audits carry category action and days only', () => {
  const baseEvent = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    outcome: 'success',
    orgId: randomUUID(),
    actorUserId: randomUUID(),
    type: 'retention.policy_changed.v1',
  };
  expect(
    AuditEventSchema.safeParse({
      ...baseEvent,
      metadata: {
        category: 'documents',
        action: 'set',
        retentionDays: 365,
      },
    }).success,
  ).toBe(true);
  for (const metadata of [
    {
      category: 'documents',
      action: 'set',
      retentionDays: 365,
      title: 'secret',
    },
    {
      category: 'documents',
      action: 'set',
      retentionDays: 365,
      documentId: randomUUID(),
    },
  ])
    expect(AuditEventSchema.safeParse({ ...baseEvent, metadata }).success).toBe(
      false,
    );
});

test('generic deletion completion and failure audits are metadata-only and outcome-consistent', () => {
  const baseEvent = {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    metadata: { deletionJobId: randomUUID() },
  };
  expect(
    AuditEventSchema.safeParse({
      ...baseEvent,
      type: 'deletion.completed.v1',
      outcome: 'success',
      orgId: randomUUID(),
    }).success,
  ).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...baseEvent,
      type: 'deletion.failed.v1',
      outcome: 'failure',
      metadata: { ...baseEvent.metadata, errorCode: 'object_delete_failed' },
    }).success,
  ).toBe(true);
  for (const invalid of [
    { ...baseEvent, type: 'deletion.completed.v1', outcome: 'failure' },
    { ...baseEvent, type: 'deletion.failed.v1', outcome: 'failure' },
    {
      ...baseEvent,
      type: 'deletion.failed.v1',
      outcome: 'failure',
      metadata: { ...baseEvent.metadata, errorCode: 'x', title: 'secret' },
    },
  ])
    expect(AuditEventSchema.safeParse(invalid).success).toBe(false);
});
