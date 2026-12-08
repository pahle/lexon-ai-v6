import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { AuditEventSchema } from '../../src/modules/audit/index.js';

// F7.2 task 4 — document.moved.v1 / folder.moved.v1 audit shapes. Metadata is
// ids-only and container-aware: either the matter arm (projectId) or the
// library triple, never both, and never names, paths or object keys. The SQL
// admission validator in migration 0076 is the lockstep twin of these shapes.

function baseEvent(type: string) {
  return {
    version: 1,
    eventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    type,
    outcome: 'success',
    orgId: randomUUID(),
    actorUserId: randomUUID(),
  };
}

test('document.moved.v1 accepts the matter container arm with ids only', () => {
  const event = {
    ...baseEvent('document.moved.v1'),
    metadata: {
      projectId: randomUUID(),
      documentId: randomUUID(),
      targetFolderId: randomUUID(),
    },
  };
  expect(AuditEventSchema.safeParse(event).success).toBe(true);
  expect(
    AuditEventSchema.safeParse({
      ...event,
      metadata: { ...event.metadata, targetFolderId: null },
    }).success,
  ).toBe(true);
});

test('document.moved.v1 accepts the library container arm', () => {
  const personal = {
    ...baseEvent('document.moved.v1'),
    metadata: {
      libraryScope: 'personal',
      libraryKind: 'files',
      libraryOwnerUserId: randomUUID(),
      documentId: randomUUID(),
      targetFolderId: null,
    },
  };
  expect(AuditEventSchema.safeParse(personal).success).toBe(true);
  const firm = {
    ...personal,
    metadata: {
      ...personal.metadata,
      libraryScope: 'firm',
      libraryKind: 'templates',
      libraryOwnerUserId: null,
    },
  };
  expect(AuditEventSchema.safeParse(firm).success).toBe(true);
});

test('document.moved.v1 rejects mixed containers, names and unknown keys', () => {
  const valid = {
    projectId: randomUUID(),
    documentId: randomUUID(),
    targetFolderId: null,
  };
  const event = { ...baseEvent('document.moved.v1'), metadata: valid };
  for (const metadata of [
    { ...valid, libraryScope: 'firm' },
    { ...valid, fileName: 'secret.pdf' },
    { ...valid, objectKey: 'active/x' },
    { ...valid, targetFolderId: undefined },
    { documentId: randomUUID(), targetFolderId: null },
    { ...valid, outcome: 'refused' },
  ])
    expect(
      AuditEventSchema.safeParse({ ...event, metadata }).success,
      JSON.stringify(metadata),
    ).toBe(false);
});

test('folder.moved.v1 accepts both container arms with ids only', () => {
  const matter = {
    ...baseEvent('folder.moved.v1'),
    metadata: {
      projectId: randomUUID(),
      folderId: randomUUID(),
      targetFolderId: randomUUID(),
    },
  };
  expect(AuditEventSchema.safeParse(matter).success).toBe(true);
  const library = {
    ...baseEvent('folder.moved.v1'),
    metadata: {
      libraryScope: 'personal',
      libraryKind: 'templates',
      libraryOwnerUserId: randomUUID(),
      folderId: randomUUID(),
      targetFolderId: null,
    },
  };
  expect(AuditEventSchema.safeParse(library).success).toBe(true);
});

test('folder.moved.v1 rejects names, missing target key and wrong outcomes', () => {
  const valid = {
    projectId: randomUUID(),
    folderId: randomUUID(),
    targetFolderId: null,
  };
  const event = { ...baseEvent('folder.moved.v1'), metadata: valid };
  for (const mutation of [
    { ...valid, folderName: 'Pleadings' },
    { folderId: valid.folderId },
    { ...valid, depth: 3 },
  ])
    expect(
      AuditEventSchema.safeParse({ ...event, metadata: mutation }).success,
    ).toBe(false);
  expect(
    AuditEventSchema.safeParse({ ...event, outcome: 'failure' }).success,
  ).toBe(false);
  expect(
    AuditEventSchema.safeParse({ ...event, type: 'folder.moved.v2' }).success,
  ).toBe(false);
});
