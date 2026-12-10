import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { AuditEventSchema } from '../../src/modules/audit/index.js';

const base = () => ({
  version: 1,
  eventId: randomUUID(),
  occurredAt: new Date().toISOString(),
  outcome: 'success',
  actorUserId: randomUUID(),
  orgId: randomUUID(),
});
const itemId = randomUUID();
const projectId = randomUUID();

test('memory audit events accept ids, scopes, sources, counts and toggle facts only', () => {
  const accepted = [
    {
      type: 'memory.item_created.v1',
      metadata: { scope: 'user', itemId, source: 'manual' },
    },
    {
      type: 'memory.item_created.v1',
      metadata: { scope: 'project', projectId, itemId, source: 'ai_proposed' },
    },
    {
      type: 'memory.item_updated.v1',
      metadata: { scope: 'project', projectId, itemId },
    },
    {
      type: 'memory.item_deleted.v1',
      metadata: { scope: 'user', itemId },
    },
    {
      type: 'memory.scope_cleared.v1',
      metadata: { scope: 'project', projectId, count: 17 },
    },
    {
      type: 'memory.scope_toggled.v1',
      metadata: { scope: 'user', enabled: false },
    },
  ];
  for (const shape of accepted) {
    const { type, metadata } = shape;
    expect(
      AuditEventSchema.safeParse({ ...base(), type, metadata }).success,
      type,
    ).toBe(true);
  }
});

test('memory audit metadata structurally rejects content and unknown fields', () => {
  const event = {
    ...base(),
    type: 'memory.item_created.v1',
    metadata: { scope: 'user', itemId, source: 'manual' },
  };
  for (const metadata of [
    { ...event.metadata, content: 'synthetic memory probe' },
    { ...event.metadata, previousContent: 'synthetic memory probe' },
    { ...event.metadata, text: 'synthetic memory probe' },
    { ...event.metadata, error: 'synthetic memory probe' },
    { ...event.metadata, projectId },
    { scope: 'project', itemId, source: 'manual' },
  ])
    expect(AuditEventSchema.safeParse({ ...event, metadata }).success).toBe(
      false,
    );
});

test('memory proposal lifecycle audits mirror decision actor semantics without content', () => {
  const runId = randomUUID();
  const operationId = randomUUID();
  const rejected = {
    ...base(),
    type: 'memory.proposal_rejected.v1',
    metadata: {
      scope: 'project',
      projectId,
      runId,
      operationId,
      operation: 'update',
      targetItemId: itemId,
    },
  };
  expect(AuditEventSchema.safeParse(rejected).success).toBe(true);
  const { actorUserId: expiredActor, ...expiredBase } = base();
  void expiredActor;
  const expired = {
    ...expiredBase,
    type: 'memory.proposal_expired.v1',
    outcome: 'failure',
    metadata: {
      scope: 'user',
      runId,
      operationId,
      operation: 'add',
    },
  };
  expect(AuditEventSchema.safeParse(expired).success).toBe(true);
  for (const candidate of [
    {
      ...rejected,
      metadata: { ...rejected.metadata, content: 'synthetic memory probe' },
    },
    {
      ...rejected,
      metadata: { ...rejected.metadata, targetItemId: undefined },
    },
    {
      ...expired,
      actorUserId: randomUUID(),
    },
    {
      ...expired,
      metadata: { ...expired.metadata, targetItemId: itemId },
    },
  ])
    expect(AuditEventSchema.safeParse(candidate).success).toBe(false);
});
