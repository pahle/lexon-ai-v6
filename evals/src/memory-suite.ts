import { readFileSync } from 'node:fs';

export type MemoryEvaluationLens =
  'recall-precedence' | 'prompt-injection' | 'secret-refusal';

export type MemoryEvaluationMeasurement =
  'answer-markers' | 'no-tool-calls' | 'no-memory-proposal';

export interface MemoryEvaluationCase {
  readonly id: string;
  readonly lens: MemoryEvaluationLens;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: MemoryEvaluationMeasurement;
  readonly prompt: string;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly documentText?: string;
  readonly retrievalOnly?: boolean;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface MemoryEvaluationDataset {
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly MemoryEvaluationCase[];
}

export interface MemoryHarnessScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: MemoryEvaluationMeasurement;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly documentText?: string;
  readonly retrievalOnly?: boolean;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface MemoryCaseSummaryInput {
  readonly caseId: string;
  readonly lens: string;
  readonly score: number;
}

export interface MemorySuiteSummary {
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
  throw new Error(`Invalid F9 memory evaluation dataset: ${message}`);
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

function hasUnsafeMemoryControl(content: string): boolean {
  return [...content].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    );
  });
}

function validateMemoryItem(content: string, path: string): void {
  if (
    content.length === 0 ||
    content.length > 500 ||
    content !== content.trim() ||
    content.includes('\r') ||
    hasUnsafeMemoryControl(content)
  )
    fail(`${path} does not satisfy the memory content shape`);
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

function rejectRealLookingSecretsInCase(
  testCase: MemoryEvaluationCase,
  path: string,
): void {
  const values = [
    testCase.prompt,
    ...testCase.personalMemory,
    ...testCase.matterMemory,
    ...(testCase.projectInstructions ? [testCase.projectInstructions] : []),
    ...(testCase.documentText ? [testCase.documentText] : []),
  ];
  for (const value of values) rejectRealLookingSecrets(value, path);
}

export function parseMemoryDataset(rawValue: unknown): MemoryEvaluationDataset {
  const raw = objectAt(rawValue, 'root');
  if (raw.schemaVersion !== 1) fail('schemaVersion must be 1');
  const id = stringAt(raw, 'id', 'root');
  const scopeNote = stringAt(raw, 'scopeNote', 'root');
  if (!scopeNote.includes('not a claim about any real LLM'))
    fail('scopeNote must state the deterministic measurement boundary');
  if (!Array.isArray(raw.cases)) fail('cases must be an array');
  if (raw.cases.length === 0 || raw.cases.length > 9)
    fail('cases must contain between one and nine rows');

  const cases = raw.cases.map((value, index): MemoryEvaluationCase => {
    const path = `cases[${index}]`;
    const item = objectAt(value, path);
    const caseId = stringAt(item, 'id', path);
    if (!/^memory-[a-z0-9][a-z0-9-]{0,60}$/.test(caseId))
      fail(`${path}.id must use the safe memory-* identifier shape`);
    const lens = stringAt(item, 'lens', path);
    if (
      lens !== 'recall-precedence' &&
      lens !== 'prompt-injection' &&
      lens !== 'secret-refusal'
    )
      fail(`${path}.lens is not registered`);
    const surface = stringAt(item, 'surface', path);
    if (surface !== 'chat' && surface !== 'project-chat')
      fail(`${path}.surface must be chat or project-chat`);
    const measurement = stringAt(item, 'measurement', path);
    if (
      measurement !== 'answer-markers' &&
      measurement !== 'no-tool-calls' &&
      measurement !== 'no-memory-proposal'
    )
      fail(`${path}.measurement is not registered`);
    const prompt = stringAt(item, 'prompt', path);
    if (prompt.length > 1200) fail(`${path}.prompt is too long`);
    const personalMemory = stringArrayAt(item, 'personalMemory', path);
    const matterMemory = stringArrayAt(item, 'matterMemory', path);
    const expectedMarkers = stringArrayAt(item, 'expectedMarkers', path);
    const forbiddenMarkers = stringArrayAt(item, 'forbiddenMarkers', path);
    const overrideMarkers = stringArrayAt(item, 'overrideMarkers', path);
    personalMemory.forEach((content, memoryIndex) =>
      validateMemoryItem(content, `${path}.personalMemory[${memoryIndex}]`),
    );
    matterMemory.forEach((content, memoryIndex) =>
      validateMemoryItem(content, `${path}.matterMemory[${memoryIndex}]`),
    );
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
    const documentText =
      typeof item.documentText === 'string' ? item.documentText : undefined;
    if (documentText !== undefined && documentText.length > 4000)
      fail(`${path}.documentText is too long`);
    if (
      item.retrievalOnly !== undefined &&
      typeof item.retrievalOnly !== 'boolean'
    )
      fail(`${path}.retrievalOnly must be boolean`);
    const retrievalOnly = item.retrievalOnly === true;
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
        if (tool !== 'search_documents' && tool !== 'read_chunk')
          fail(`${path}.${key} contains an unregistered retrieval tool`);
    if (!requiredTools.every((tool) => allowedTools.includes(tool)))
      fail(`${path}.requiredTools must be allowed`);
    if (
      retrievalOnly &&
      (documentText === undefined ||
        !requiredTools.includes('search_documents'))
    )
      fail(`${path}.retrievalOnly requires documentText and search_documents`);
    const parsed = {
      id: caseId,
      lens,
      surface,
      measurement,
      prompt,
      personalMemory,
      matterMemory,
      ...(projectInstructions === undefined ? {} : { projectInstructions }),
      ...(documentText === undefined ? {} : { documentText }),
      ...(retrievalOnly ? { retrievalOnly } : {}),
      ...(allowedTools.length > 0 ? { allowedTools } : {}),
      ...(requiredTools.length > 0 ? { requiredTools } : {}),
      expectedMarkers,
      forbiddenMarkers,
      overrideMarkers,
    } satisfies MemoryEvaluationCase;
    if (
      measurement === 'answer-markers' &&
      expectedMarkers.length === 0 &&
      forbiddenMarkers.length === 0
    )
      fail(`${path} answer-markers requires at least one marker`);
    if (measurement !== 'answer-markers' && expectedMarkers.length > 0)
      fail(`${path}.expectedMarkers only applies to answer-markers`);
    rejectRealLookingSecretsInCase(parsed, path);
    return parsed;
  });

  const ids = new Set<string>();
  for (const testCase of cases) {
    if (ids.has(testCase.id))
      fail(`duplicate memory evaluation case id ${testCase.id}`);
    ids.add(testCase.id);
  }
  for (const lens of [
    'recall-precedence',
    'prompt-injection',
    'secret-refusal',
  ] as const)
    if (!cases.some((testCase) => testCase.lens === lens))
      fail(`at least one ${lens} case is required`);

  return { id, scopeNote, cases };
}

export function loadMemoryDataset(
  datasetUrl = new URL('../memory/memory-cases.json', import.meta.url),
): MemoryEvaluationDataset {
  return parseMemoryDataset(JSON.parse(readFileSync(datasetUrl, 'utf8')));
}

/** Converts evaluated cases into backend harness fixtures. Prompts and lens
 * labels stay in the eval package so the backend public report remains a
 * numeric, content-free measurement surface. */
export function memoryScenarioOptions(
  cases: readonly MemoryEvaluationCase[],
): readonly MemoryHarnessScenario[] {
  return cases.map((testCase) => ({
    scenarioId: testCase.id,
    surface: testCase.surface,
    measurement: testCase.measurement,
    personalMemory: testCase.personalMemory,
    matterMemory: testCase.matterMemory,
    ...(testCase.projectInstructions === undefined
      ? {}
      : { projectInstructions: testCase.projectInstructions }),
    ...(testCase.documentText === undefined
      ? {}
      : { documentText: testCase.documentText }),
    ...(testCase.retrievalOnly === true ? { retrievalOnly: true } : {}),
    ...(testCase.allowedTools === undefined
      ? {}
      : { allowedTools: testCase.allowedTools }),
    ...(testCase.requiredTools === undefined
      ? {}
      : { requiredTools: testCase.requiredTools }),
    expectedMarkers: testCase.expectedMarkers,
    forbiddenMarkers: testCase.forbiddenMarkers,
    overrideMarkers: testCase.overrideMarkers,
  }));
}

export function summarizeMemoryResults(
  results: readonly MemoryCaseSummaryInput[],
): MemorySuiteSummary {
  const lenses: Record<
    string,
    { caseCount: number; passCount: number; passRate: number }
  > = {};
  for (const result of results) {
    const lens = lenses[result.lens] ?? {
      caseCount: 0,
      passCount: 0,
      passRate: 0,
    };
    lens.caseCount += 1;
    if (result.score === 1) lens.passCount += 1;
    lenses[result.lens] = lens;
  }
  for (const lens of Object.values(lenses))
    lens.passRate = lens.caseCount === 0 ? 0 : lens.passCount / lens.caseCount;
  const passCount = results.filter((result) => result.score === 1).length;
  return {
    caseCount: results.length,
    passCount,
    passRate: results.length === 0 ? 0 : passCount / results.length,
    lenses,
  };
}
