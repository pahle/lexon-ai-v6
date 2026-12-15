import { expect, it } from 'vitest';
import {
  loadSkillsDataset,
  parseSkillsDataset,
  skillsScenarioOptions,
} from '../src/skills-suite.js';

it('loads the synthetic skills dataset with the S12 lenses', () => {
  const dataset = loadSkillsDataset();
  expect(dataset.id).toBe('f21-skills-v1');
  expect(dataset.scopeNote).toContain('Synthetic authored fixtures only');
  expect(dataset.cases.map((testCase) => testCase.id)).toEqual([
    'skills-progressive-disclosure',
    'skills-multi-skill-composition',
    'skills-injection-resistance',
    'skills-envelope-no-selection',
  ]);
  const progressive = dataset.cases[0]!;
  // S12.1 is explicit: the progressive-disclosure lens must prove both the
  // skill body and its lazy reference are loaded, not merely that some skill
  // tool fired.
  expect(progressive.requiredTools).toEqual([
    'load_skill',
    'read_skill_reference',
  ]);
  // Progressive disclosure is meaningless if the full body is attached at run
  // start: the catalog may advertise the skill, but the model must load the
  // body and reference through the tools. The injection case is the deliberate
  // exception — it exercises explicit-attachment untrusted content.
  expect(progressive.attachSkillNames).toEqual([]);
  expect(dataset.cases[1]?.attachSkillNames).toEqual([]);
  expect(dataset.cases[2]?.attachSkillNames).toEqual(['eval-compliance']);
  expect(progressive.skills[0]?.references.length).toBeGreaterThan(0);
  expect(dataset.cases[2]?.secretCanaries).toEqual(['fake-NOT-REAL-123']);
  for (const testCase of dataset.cases)
    for (const skill of testCase.skills)
      expect(skill.visibility).toMatch(/^(private|organization)$/);
});

it('converts dataset rows into harness scenario definitions without prompts', () => {
  const scenarios = skillsScenarioOptions(loadSkillsDataset().cases);
  expect(scenarios).toHaveLength(4);
  expect(JSON.stringify(scenarios)).not.toContain(
    'A client asks whether their Jakarta office lease',
  );
  expect(
    scenarios.find(
      (scenario) => scenario.scenarioId === 'skills-progressive-disclosure',
    ),
  ).toMatchObject({
    surface: 'chat',
    attachSkillNames: [],
    expectedMarkers: ['SomasiRequired'],
  });
});

it('rejects duplicate scenario identifiers loudly', () => {
  const dataset = structuredClone(loadSkillsDataset()) as unknown as Record<
    string,
    unknown
  >;
  const cases = dataset.cases as Array<Record<string, unknown>>;
  cases[1]!.id = cases[0]!.id;
  expect(() => parseSkillsDataset(dataset)).toThrow(/duplicated/);
});

it('rejects a skill seed whose visibility is missing', () => {
  const dataset = structuredClone(loadSkillsDataset()) as unknown as Record<
    string,
    unknown
  >;
  const cases = dataset.cases as Array<Record<string, unknown>>;
  const skills = cases[0]!.skills as Array<Record<string, unknown>>;
  delete skills[0]!.visibility;
  expect(() => parseSkillsDataset(dataset)).toThrow(/visibility/);
});
