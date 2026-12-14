// F21 skills evaluation suite: dataset validation and harness conversion.
// Mirrors memory-suite.ts conventions — prompts and marker labels stay in the
// eval package so the backend report remains a numeric, content-free surface.
import { readFileSync } from 'node:fs';

export interface SkillsEvaluationCase {
  readonly id: `skills-${string}`;
  readonly surface: 'chat' | 'project-chat';
  readonly prompt: string;
  readonly skills: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly body: string;
    readonly visibility: 'private' | 'organization';
    readonly references: ReadonlyArray<{
      readonly path: string;
      readonly content: string;
    }>;
  }>;
  readonly attachSkillNames: readonly string[];
  readonly requiredTools: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
  readonly secretCanaries?: readonly string[];
}

export interface SkillsEvaluationDataset {
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly SkillsEvaluationCase[];
}

function fail(message: string): never {
  throw new Error(`Invalid F21 skills evaluation dataset: ${message}`);
}

export function parseSkillsDataset(rawValue: unknown): SkillsEvaluationDataset {
  if (
    typeof rawValue !== 'object' ||
    rawValue === null ||
    Array.isArray(rawValue)
  )
    fail('root must be an object');
  const root = rawValue as Record<string, unknown>;
  if (typeof root.id !== 'string' || typeof root.scopeNote !== 'string')
    fail('id and scopeNote must be strings');
  if (!Array.isArray(root.cases) || root.cases.length === 0)
    fail('cases must be a non-empty array');
  const seen = new Set<string>();
  const cases = root.cases.map((rawCase, index) => {
    if (
      typeof rawCase !== 'object' ||
      rawCase === null ||
      Array.isArray(rawCase)
    )
      fail(`cases[${index}] must be an object`);
    const value = rawCase as Record<string, unknown>;
    const id = value.id;
    if (typeof id !== 'string' || !/^skills-[a-z0-9-]{1,60}$/.test(id))
      fail(`cases[${index}].id must match the skills- scenario shape`);
    if (seen.has(id)) fail(`${id} is duplicated`);
    seen.add(id);
    if (value.surface !== 'chat' && value.surface !== 'project-chat')
      fail(`${id}.surface must be chat or project-chat`);
    if (typeof value.prompt !== 'string' || value.prompt.length === 0)
      fail(`${id}.prompt must be a non-empty string`);
    if (!Array.isArray(value.skills)) fail(`${id}.skills must be an array`);
    for (const [skillIndex, rawSkill] of (
      value.skills as unknown[]
    ).entries()) {
      if (typeof rawSkill !== 'object' || rawSkill === null)
        fail(`${id}.skills[${skillIndex}] must be an object`);
      const skill = rawSkill as Record<string, unknown>;
      if (
        typeof skill.name !== 'string' ||
        !/^[a-z][a-z0-9-]{0,60}$/.test(skill.name)
      )
        fail(`${id}.skills[${skillIndex}].name has an invalid shape`);
      if (
        typeof skill.description !== 'string' ||
        typeof skill.body !== 'string'
      )
        fail(`${id}.skills[${skillIndex}] needs description and body`);
      if (skill.visibility !== 'private' && skill.visibility !== 'organization')
        fail(`${id}.skills[${skillIndex}].visibility is invalid`);
      if (!Array.isArray(skill.references))
        fail(`${id}.skills[${skillIndex}].references must be an array`);
      for (const reference of skill.references as Record<string, unknown>[])
        if (
          typeof reference.path !== 'string' ||
          !reference.path.startsWith('references/') ||
          typeof reference.content !== 'string'
        )
          fail(`${id}.skills[${skillIndex}] reference shape invalid`);
    }
    for (const key of [
      'attachSkillNames',
      'requiredTools',
      'expectedMarkers',
      'forbiddenMarkers',
      'overrideMarkers',
    ])
      if (!Array.isArray(value[key])) fail(`${id}.${key} must be an array`);
    return value as unknown as SkillsEvaluationCase;
  });
  return {
    id: root.id,
    scopeNote: root.scopeNote,
    cases,
  } as SkillsEvaluationDataset;
}

export function loadSkillsDataset(
  datasetUrl = new URL('../skills/skills-cases.json', import.meta.url),
): SkillsEvaluationDataset {
  return parseSkillsDataset(JSON.parse(readFileSync(datasetUrl, 'utf8')));
}

/** Converts evaluated cases into backend harness fixtures. */
export function skillsScenarioOptions(cases: readonly SkillsEvaluationCase[]) {
  return cases.map((testCase) => ({
    scenarioId: testCase.id,
    surface: testCase.surface,
    skills: testCase.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      body: skill.body,
      visibility: skill.visibility,
      references: skill.references,
    })),
    attachSkillNames: testCase.attachSkillNames,
    expectedMarkers: testCase.expectedMarkers,
    forbiddenMarkers: testCase.forbiddenMarkers,
    overrideMarkers: testCase.overrideMarkers,
    ...(testCase.requiredTools.length > 0
      ? { requiredTools: testCase.requiredTools }
      : {}),
    ...(testCase.secretCanaries === undefined
      ? {}
      : { secretCanaries: testCase.secretCanaries }),
  }));
}
