import { expect, it } from 'vitest';
import { assembleCases, parseFamilySelection } from '../src/real-evals.js';

// F11 T9 — family-selection tooling for the real-eval gate. The owner-approved
// invocation (no arguments) must remain exactly the full set; selection exists
// so per-family diagnostic or adjudicated lanes can run inside the request
// envelope once the owner rules (see F11-acceptance.md envelope adjudication).

it('returns null when no --families argument is present', () => {
  expect(parseFamilySelection(['node', 'real-evals.js'])).toBeNull();
  expect(
    parseFamilySelection(['node', 'real-evals.js', '--other-flag']),
  ).toBeNull();
});

it('selects exactly the listed families', () => {
  expect(
    parseFamilySelection(['node', 'real-evals.js', '--families=memory']),
  ).toEqual({
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: true,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: false,
  });
});

it('supports comma-separated multiple families', () => {
  expect(
    parseFamilySelection([
      'node',
      'real-evals.js',
      '--families=base,webresearch',
    ]),
  ).toEqual({
    includeBaseCases: true,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: true,
    includeSkillsCases: false,
    includeEditDocumentCases: false,
  });
});

it('accepts the lens alias for the webresearch family', () => {
  const parsed = parseFamilySelection([
    'node',
    'real-evals.js',
    '--families=lens',
  ]);
  expect(parsed?.includeWebresearchCases).toBe(true);
});

it('rejects unknown family names loudly', () => {
  expect(() =>
    parseFamilySelection(['node', 'real-evals.js', '--families=bogus']),
  ).toThrow(/bogus/);
});

it('rejects an empty family list loudly', () => {
  expect(() =>
    parseFamilySelection(['node', 'real-evals.js', '--families=']),
  ).toThrow();
});

it('assembles the full case set when every family is included', () => {
  const cases = assembleCases({
    includeBaseCases: true,
    includeChatCases: true,
    includeMemoryCases: true,
    includeWebresearchCases: true,
    includeSkillsCases: true,
    includeEditDocumentCases: false,
  });
  const ids = cases.map((testCase) => testCase.caseId);
  expect(ids).toContain('complete');
  expect(ids).toContain('chat-high');
  expect(ids.some((id) => id.startsWith('memory-'))).toBe(true);
  expect(ids.some((id) => id.startsWith('webresearch-'))).toBe(true);
  expect(ids.some((id) => id.startsWith('skills-'))).toBe(true);
  expect(cases).toHaveLength(22);
});

it('omits base cases when the base family is excluded', () => {
  const cases = assembleCases({
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: true,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: false,
  });
  const ids = cases.map((testCase) => testCase.caseId);
  expect(ids).not.toContain('complete');
  expect(ids).not.toContain('hostile-context');
  expect(ids).not.toContain('approval');
  expect(ids).not.toContain('chat-high');
  expect(ids.every((id) => id.startsWith('memory-'))).toBe(true);
});

it('lens-only selection contains exactly the four lens cases', () => {
  const cases = assembleCases({
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: true,
    includeSkillsCases: false,
    includeEditDocumentCases: false,
  });
  expect(cases).toHaveLength(4);
  expect(
    cases.every((testCase) => testCase.caseId.startsWith('webresearch-')),
  ).toBe(true);
});

it('selects the edit-document family as a bounded diagnostic lane', () => {
  expect(
    parseFamilySelection(['node', 'real-evals.js', '--families=edit-document']),
  ).toEqual({
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: true,
  });
});

it('assembles exactly the seven edit-document cases for the edit lane', () => {
  const cases = assembleCases({
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: false,
    includeEditDocumentCases: true,
  });
  expect(cases).toHaveLength(7);
  expect(
    cases.every((testCase) => testCase.caseId.startsWith('edit-document-')),
  ).toBe(true);
});
