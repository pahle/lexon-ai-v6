import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { AuditEventSchema } from '../../src/modules/audit/index.js';

// F10 task 2 (spec §5/§9 K1): workflow & quick-action audit events carry ids,
// scope, visibility and role facts only — titles, instructions, descriptions
// and prompt text have no representable metadata key.

const base = () => ({
  version: 1,
  eventId: randomUUID(),
  occurredAt: new Date().toISOString(),
  outcome: 'success',
  actorUserId: randomUUID(),
  orgId: randomUUID(),
});
const workflowId = randomUUID();
const sourceWorkflowId = randomUUID();
const quickActionId = randomUUID();
const targetUserId = randomUUID();

test('workflow audit events accept ids, scopes, visibility and role facts only', () => {
  const accepted = [
    {
      type: 'workflow.created.v1',
      metadata: { scope: 'personal', workflowId, visibility: 'private' },
    },
    {
      type: 'workflow.created.v1',
      metadata: {
        scope: 'organization',
        workflowId,
        visibility: 'organization',
      },
    },
    {
      type: 'workflow.updated.v1',
      metadata: { scope: 'personal', workflowId },
    },
    {
      type: 'workflow.deleted.v1',
      metadata: { scope: 'organization', workflowId },
    },
    {
      type: 'workflow.duplicated.v1',
      metadata: { scope: 'personal', workflowId, sourceWorkflowId },
    },
    {
      type: 'workflow.shared.v1',
      metadata: { workflowId, targetUserId, role: 'viewer' },
    },
    {
      type: 'workflow.share_revoked.v1',
      metadata: { workflowId, targetUserId },
    },
    {
      type: 'workflow.visibility_changed.v1',
      metadata: { workflowId, visibility: 'organization' },
    },
    {
      type: 'quick_action.created.v1',
      metadata: { quickActionId, workflowId },
    },
    {
      type: 'quick_action.updated.v1',
      metadata: { quickActionId },
    },
    {
      type: 'quick_action.deleted.v1',
      metadata: { quickActionId },
    },
  ];
  for (const shape of accepted) {
    const event = { ...base(), ...shape };
    const parsed = AuditEventSchema.safeParse(event);
    expect(parsed.success, `${shape.type} should parse`).toBe(true);
  }
});

test('workflow audit events reject K1 content keys and malformed shapes', () => {
  const rejected = [
    // Titles/instructions/prompts are inadmissible in every event type.
    {
      type: 'workflow.created.v1',
      metadata: {
        scope: 'personal',
        workflowId,
        visibility: 'private',
        title: 'synthetic leak',
      },
    },
    {
      type: 'workflow.updated.v1',
      metadata: { scope: 'personal', workflowId, instructions: 'synthetic' },
    },
    {
      type: 'quick_action.updated.v1',
      metadata: { quickActionId, prompt: 'synthetic prompt leak' },
    },
    {
      type: 'quick_action.created.v1',
      metadata: { quickActionId, workflowId, name: 'synthetic name leak' },
    },
    // Malformed shapes.
    {
      type: 'workflow.shared.v1',
      metadata: { workflowId, targetUserId, role: 'superuser' },
    },
    {
      type: 'workflow.created.v1',
      metadata: { scope: 'built_in', workflowId, visibility: 'private' },
    },
    {
      type: 'workflow.deleted.v1',
      metadata: { scope: 'personal' },
    },
  ];
  for (const shape of rejected) {
    const event = { ...base(), ...shape };
    const parsed = AuditEventSchema.safeParse(event);
    expect(parsed.success, `${shape.type} must reject`).toBe(false);
  }
});
