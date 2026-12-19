import { describe, expect, it } from 'vitest';
import {
  WorkflowShareUpsertInputSchema,
  WorkflowVisibilityInputSchema,
} from '../src/workflows.js';
import {
  SkillShareSummarySchema,
  SkillSharesResponseSchema,
} from '../src/skills.js';

describe('F share contracts', () => {
  it('workflow share upsert accepts only viewer/editor and no extra keys', () => {
    for (const role of ['viewer', 'editor'])
      expect(WorkflowShareUpsertInputSchema.safeParse({ role }).success).toBe(
        true,
      );
    expect(
      WorkflowShareUpsertInputSchema.safeParse({ role: 'owner' }).success,
    ).toBe(false);
    expect(
      WorkflowShareUpsertInputSchema.safeParse({
        role: 'viewer',
        userId: '00000000-0000-4000-8000-000000000001',
      }).success,
    ).toBe(false);
  });

  it('workflow visibility accepts only private or organization', () => {
    for (const visibility of ['private', 'organization'])
      expect(
        WorkflowVisibilityInputSchema.safeParse({ visibility }).success,
      ).toBe(true);
    for (const visibility of ['public', 'personal'])
      expect(
        WorkflowVisibilityInputSchema.safeParse({ visibility }).success,
      ).toBe(false);
    expect(
      WorkflowVisibilityInputSchema.safeParse({
        visibility: 'private',
        notify: true,
      }).success,
    ).toBe(false);
  });

  it('skill share summary accepts a null display name and requires email', () => {
    const share = {
      userId: '00000000-0000-4000-8000-000000000001',
      email: 'dewi@example.com',
      displayName: null,
      role: 'viewer',
    };
    expect(SkillShareSummarySchema.safeParse(share).success).toBe(true);
    const missingEmail = { ...share } as Record<string, unknown>;
    delete missingEmail.email;
    expect(SkillShareSummarySchema.safeParse(missingEmail).success).toBe(false);
    expect(
      SkillSharesResponseSchema.safeParse({ shares: [share] }).success,
    ).toBe(true);
  });
});
