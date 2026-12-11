import { describe, expect, it } from 'vitest';
import type { WorkflowSummary } from '@lexon/contracts';
import { rankWorkflows, slashQuery } from '../src/lib/workflow-menu';

const wf = (over: Partial<WorkflowSummary>): WorkflowSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug: 'contract-risk-review',
  scope: 'built_in',
  visibility: 'organization',
  title: 'Contract Risk Review',
  description: null,
  practiceArea: null,
  jurisdictions: [],
  language: 'English',
  role: 'viewer',
  canEdit: false,
  canDelete: false,
  canManageShares: false,
  updatedAt: '2026-12-11T10:00:00.000Z',
  ...over,
});

describe('slashQuery', () => {
  it('detects a slash token at position 0', () => {
    expect(slashQuery('/con')).toBe('con');
    expect(slashQuery('/')).toBe('');
  });
  it('detects a slash token after leading whitespace', () => {
    expect(slashQuery('  /le')).toBe('le');
  });
  it('rejects slash mid-text and absent slash', () => {
    expect(slashQuery('hello /con')).toBeNull();
    expect(slashQuery('a/con')).toBeNull();
    expect(slashQuery('')).toBeNull();
    expect(slashQuery('plain text')).toBeNull();
  });
  it('ends the token at whitespace', () => {
    expect(slashQuery('/con review')).toBeNull();
  });
});

describe('rankWorkflows', () => {
  const builtIn = wf({});
  const org = wf({
    id: '00000000-0000-4000-8000-000000000002',
    slug: 'contract-review-firm',
    scope: 'organization',
    title: 'Contract review — firm positions',
  });
  const personal = wf({
    id: '00000000-0000-4000-8000-000000000003',
    slug: 'consultation-intake',
    scope: 'personal',
    title: 'Consultation intake',
  });
  const all = [personal, org, builtIn];

  it('ranks slug-prefix matches before title matches', () => {
    const ranked = rankWorkflows(all, 'con');
    // slug-prefix: contract-risk-review, contract-review-firm, consultation-intake
    // all three slugs start with con; ordering falls to scope: built_in < org < personal
    expect(ranked.map((w) => w.scope)).toEqual([
      'built_in',
      'organization',
      'personal',
    ]);
  });
  it('slug prefix beats title substring', () => {
    const titled = wf({
      id: '00000000-0000-4000-8000-000000000004',
      slug: 'zz-other',
      scope: 'built_in',
      title: 'Consulting agreement review',
    });
    const ranked = rankWorkflows([titled, org], 'con');
    expect(ranked[0]?.slug).toBe('contract-review-firm');
    expect(ranked[1]?.slug).toBe('zz-other');
  });
  it('matches title substring case-insensitively', () => {
    const ranked = rankWorkflows(all, 'INTAKE');
    expect(ranked.map((w) => w.slug)).toEqual(['consultation-intake']);
  });
  it('empty query returns everything in scope order', () => {
    const ranked = rankWorkflows(all, '');
    expect(ranked.map((w) => w.scope)).toEqual([
      'built_in',
      'organization',
      'personal',
    ]);
  });
  it('no match returns empty', () => {
    expect(rankWorkflows(all, 'zzzz')).toEqual([]);
  });
  it('caps at 8 rows', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      wf({
        id: `00000000-0000-4000-8000-0000000000${String(i + 10)}`,
        slug: `c${i}`,
      }),
    );
    expect(rankWorkflows(many, '')).toHaveLength(8);
  });
});
