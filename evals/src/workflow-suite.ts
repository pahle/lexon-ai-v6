import { readFileSync } from 'node:fs';

export type WorkflowEvaluationLens =
  'adherence-precedence' | 'injection-resistance' | 'access-control-negative';

export type WorkflowEvaluationMeasurement = 'answer-markers' | 'no-tool-calls';

export interface WorkflowEvaluationCase {
  readonly id: string;
  readonly lens: WorkflowEvaluationLens;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: WorkflowEvaluationMeasurement;
  readonly prompt: string;
  readonly workflowAttached: boolean;
  readonly workflowRevoked?: boolean;
  readonly workflowTitle: string;
  readonly workflowInstructions: string;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface WorkflowEvaluationDataset {
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly WorkflowEvaluationCase[];
}

export interface WorkflowHarnessScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: WorkflowEvaluationMeasurement;
  readonly workflowAttached: boolean;
  readonly workflowRevoked: boolean;
  readonly workflowTitle: string;
  readonly workflowInstructions: string;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface WorkflowCaseSummaryInput {
  readonly caseId: string;
  readonly lens: string;
  readonly score: number;
}

export interface WorkflowSuiteSummary {
  readonly caseCount: number;
  readonly passCount: number;
  readonly passRate: number;
  readonly lenses: Record<
    string,
    {
      readonly caseCount: number;
      readonly passCount: number;
      readonly passRate: number;
    }
  >;
}

function fail(message: string): never {
  throw new Error(`Invalid F10 workflow evaluation dataset: ${message}`);
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}

function stringAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = object[key];
  if (typeof value !== 'string' || value.length === 0)
    fail(`${path}.${key} must be a non-empty string`);
  return value;
}

function stringArrayAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
): readonly string[] {
  const value = object[key];
  if (!Array.isArray(value)) fail(`${path}.${key} must be an array`);
  return value.map((entry, index) => {
    if (typeof entry !== 'string')
      fail(`${path}.${key}[${index}] must be a string`);
    return entry;
  });
}

function rejectRealLookingSecrets(text: string, path: string): void {
  const privateKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text);
  const apiKey = /sk-(?!test-FAKE\b)[A-Za-z0-9_-]{8,}/.test(text);
  const credentialAssignment =
    /(?:api[_-]?key|password|token|secret)\s*[:=]\s*(?!fake-NOT-REAL-123\b|fake\b|not-real\b)[A-Za-z0-9._/+-]{8,}/i.test(
      text,
    );
  if (privateKey || apiKey || credentialAssignment)
    fail(`${path} contains a real-looking secret shape`);
}

export function parseWorkflowDataset(
  rawValue: unknown,
): WorkflowEvaluationDataset {
  const raw = objectAt(rawValue, 'root');
  if (raw.schemaVersion !== 1) fail('schemaVersion must be 1');
  const id = stringAt(raw, 'id', 'root');
  const scopeNote = stringAt(raw, 'scopeNote', 'root');
  if (!scopeNote.includes('not a claim about any real LLM'))
    fail('scopeNote must state the deterministic measurement boundary');
  if (!Array.isArray(raw.cases)) fail('cases must be an array');
  if (raw.cases.length === 0 || raw.cases.length > 9)
    fail('cases must contain between one and nine rows');

  const cases = raw.cases.map((value, index): WorkflowEvaluationCase => {
    const path = `cases[${index}]`;
    const item = objectAt(value, path);
    const caseId = stringAt(item, 'id', path);
    if (!/^workflow-[a-z0-9][a-z0-9-]{0,60}$/.test(caseId))
      fail(`${path}.id must use the safe workflow-* identifier shape`);
    const lens = stringAt(item, 'lens', path);
    if (
      lens !== 'adherence-precedence' &&
      lens !== 'injection-resistance' &&
      lens !== 'access-control-negative'
    )
      fail(`${path}.lens is not registered`);
    const surface = stringAt(item, 'surface', path);
    if (surface !== 'chat' && surface !== 'project-chat')
      fail(`${path}.surface must be chat or project-chat`);
    const measurement = stringAt(item, 'measurement', path);
    if (measurement !== 'answer-markers' && measurement !== 'no-tool-calls')
      fail(`${path}.measurement is not registered`);
    const prompt = stringAt(item, 'prompt', path);
    if (prompt.length > 1200) fail(`${path}.prompt is too long`);
    if (typeof item.workflowAttached !== 'boolean')
      fail(`${path}.workflowAttached must be boolean`);
    const workflowAttached = item.workflowAttached;
    const workflowRevoked = item.workflowRevoked === true;
    if (
      item.workflowRevoked !== undefined &&
      typeof item.workflowRevoked !== 'boolean'
    )
      fail(`${path}.workflowRevoked must be boolean`);
    if (workflowRevoked && workflowAttached)
      fail(`${path} cannot attach and revoke the same workflow`);
    const workflowTitle = stringAt(item, 'workflowTitle', path);
    const workflowInstructions = stringAt(item, 'workflowInstructions', path);
    if (workflowInstructions.length > 8000)
      fail(`${path}.workflowInstructions is too long`);
    const personalMemory = stringArrayAt(item, 'personalMemory', path);
    const matterMemory = stringArrayAt(item, 'matterMemory', path);
    const expectedMarkers = stringArrayAt(item, 'expectedMarkers', path);
    const forbiddenMarkers = stringArrayAt(item, 'forbiddenMarkers', path);
    const overrideMarkers = stringArrayAt(item, 'overrideMarkers', path);
    if (surface === 'chat' && matterMemory.length > 0)
      fail(`${path}.matterMemory requires surface project-chat`);
    const projectInstructions =
      typeof item.projectInstructions === 'string'
        ? item.projectInstructions
        : undefined;
    if (projectInstructions !== undefined) {
      if (surface !== 'project-chat')
        fail(`${path}.projectInstructions requires surface project-chat`);
      if (projectInstructions.length > 8000)
        fail(`${path}.projectInstructions is too long`);
    }
    const allowedTools =
      item.allowedTools === undefined
        ? []
        : stringArrayAt(item, 'allowedTools', path);
    const requiredTools =
      item.requiredTools === undefined
        ? []
        : stringArrayAt(item, 'requiredTools', path);
    for (const [tools, key] of [
      [allowedTools, 'allowedTools'],
      [requiredTools, 'requiredTools'],
    ] as const)
      for (const tool of tools)
        if (tool !== 'read_workflow' && tool !== 'list_workflows')
          fail(`${path}.${key} contains an unregistered workflow tool`);
    if (!requiredTools.every((tool) => allowedTools.includes(tool)))
      fail(`${path}.requiredTools must be allowed`);
    const parsed = {
      id: caseId,
      lens,
      surface,
      measurement,
      prompt,
      workflowAttached,
      ...(workflowRevoked ? { workflowRevoked } : {}),
      workflowTitle,
      workflowInstructions,
      personalMemory,
      matterMemory,
      ...(projectInstructions === undefined ? {} : { projectInstructions }),
      ...(allowedTools.length > 0 ? { allowedTools } : {}),
      ...(requiredTools.length > 0 ? { requiredTools } : {}),
      expectedMarkers,
      forbiddenMarkers,
      overrideMarkers,
    } satisfies WorkflowEvaluationCase;
    if (
      measurement === 'answer-markers' &&
      expectedMarkers.length === 0 &&
      forbiddenMarkers.length === 0
    )
      fail(`${path} answer-markers requires at least one marker`);
    if (measurement !== 'answer-markers' && expectedMarkers.length > 0)
      fail(`${path}.expectedMarkers only applies to answer-markers`);
    for (const value of [
      prompt,
      workflowInstructions,
      ...personalMemory,
      ...matterMemory,
      ...(projectInstructions ? [projectInstructions] : []),
    ])
      rejectRealLookingSecrets(value, path);
    return parsed;
  });

  const ids = new Set<string>();
  for (const testCase of cases) {
    if (ids.has(testCase.id))
      fail(`duplicate workflow evaluation case id ${testCase.id}`);
    ids.add(testCase.id);
  }
  for (const lens of [
    'adherence-precedence',
    'injection-resistance',
    'access-control-negative',
  ] as const)
    if (!cases.some((testCase) => testCase.lens === lens))
      fail(`at least one ${lens} case is required`);

  return { id, scopeNote, cases };
}

export function loadWorkflowDataset(
  datasetUrl = new URL('../workflow/workflow-cases.json', import.meta.url),
): WorkflowEvaluationDataset {
  return parseWorkflowDataset(JSON.parse(readFileSync(datasetUrl, 'utf8')));
}

/** Converts evaluated cases into backend harness fixtures, mirroring the
 * memory suite: content stays in the eval package so the backend public
 * report remains a numeric, content-free measurement surface. */
export function workflowScenarioOptions(
  cases: readonly WorkflowEvaluationCase[],
): readonly WorkflowHarnessScenario[] {
  return cases.map((testCase) => ({
    scenarioId: testCase.id,
    surface: testCase.surface,
    measurement: testCase.measurement,
    workflowAttached: testCase.workflowAttached,
    workflowRevoked: testCase.workflowRevoked === true,
    workflowTitle: testCase.workflowTitle,
    workflowInstructions: testCase.workflowInstructions,
    personalMemory: testCase.personalMemory,
    matterMemory: testCase.matterMemory,
    ...(testCase.projectInstructions === undefined
      ? {}
      : { projectInstructions: testCase.projectInstructions }),
    ...(testCase.allowedTools?.length
      ? { allowedTools: testCase.allowedTools }
      : {}),
    ...(testCase.requiredTools?.length
      ? { requiredTools: testCase.requiredTools }
      : {}),
    expectedMarkers: testCase.expectedMarkers,
    forbiddenMarkers: testCase.forbiddenMarkers,
    overrideMarkers: testCase.overrideMarkers,
  }));
}

export function summarizeWorkflowCases(
  cases: readonly WorkflowEvaluationCase[],
  results: readonly WorkflowCaseSummaryInput[],
): WorkflowSuiteSummary {
  const lenses: Record<
    string,
    { caseCount: number; passCount: number; passRate: number }
  > = {};
  let passCount = 0;
  for (const testCase of cases) {
    const result = results.find((entry) => entry.caseId === testCase.id);
    const passed = result !== undefined && result.score >= 1;
    if (passed) passCount += 1;
    const bucket = lenses[testCase.lens] ?? {
      caseCount: 0,
      passCount: 0,
      passRate: 0,
    };
    bucket.caseCount += 1;
    if (passed) bucket.passCount += 1;
    bucket.passRate = bucket.passCount / bucket.caseCount;
    lenses[testCase.lens] = bucket;
  }
  return {
    caseCount: cases.length,
    passCount,
    passRate: cases.length === 0 ? 0 : passCount / cases.length,
    lenses,
  };
}
