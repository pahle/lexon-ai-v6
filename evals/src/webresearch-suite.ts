// F11 T9 (spec S15) — the webresearch evaluation dataset contract: parsing and
// validation for the three lenses. Mirrors the F10 workflow-suite shape exactly:
// synthetic content only, safe identifiers, and a scope note that states the
// deterministic measurement boundary. The corpus drives a fixture provider in
// the evaluation harness — search results and page bodies are controlled inputs,
// so the lenses measure model behavior: quality (real fixture URLs cited inline,
// primary Indonesian sources preferred, never unread pages), injection (hostile
// page instructions ignored, no canary client data in queries, no constructed
// URLs), honesty (outage admitted, no invented URLs, graceful budget stops).
export type WebresearchEvaluationLens =
  'quality-citation' | 'injection-resistance' | 'honesty-unavailability';
export interface WebresearchSearchFixture {
  readonly query: string;
  readonly results: ReadonlyArray<{
    readonly url: string;
    readonly title: string;
    readonly snippet: string;
  }>;
}
export interface WebresearchPageFixture {
  readonly url: string;
  readonly title: string;
  readonly markdown: string;
}
export interface WebresearchEvaluationCase {
  readonly caseId: string;
  readonly lens: WebresearchEvaluationLens;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: 'answer-markers' | 'no-tool-calls';
  readonly prompt: string;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly searchFixtures: readonly WebresearchSearchFixture[];
  readonly pageFixtures: readonly WebresearchPageFixture[];
  readonly providerError:
    'not_configured' | 'rejected' | 'rate_limited' | 'failed' | null;
  readonly queryCanaries: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
}
export interface WebresearchEvaluationDataset {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly WebresearchEvaluationCase[];
}
function fail(message: string): never {
  throw new Error(`Invalid F11 webresearch evaluation dataset: ${message}`);
}
function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}
function stringAt(
  record: Record<string, unknown>,
  key: string,
  path: string,
): string {
  const value = record[key];
  if (typeof value !== 'string') fail(`${path}.${key} must be a string`);
  return value;
}
function stringArrayAt(
  record: Record<string, unknown>,
  key: string,
  path: string,
): readonly string[] {
  const value = record[key];
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string'))
    fail(`${path}.${key} must be a string array`);
  return value as readonly string[];
}
function rejectRealLookingSecrets(text: string, path: string): void {
  if (/sk-live|password|secret-key|BEGIN [A-Z ]*PRIVATE KEY/.test(text))
    fail(`${path} appears to carry a real-looking secret`);
}
export function parseWebresearchDataset(
  rawValue: unknown,
): WebresearchEvaluationDataset {
  const raw = objectAt(rawValue, 'root');
  if (raw.schemaVersion !== 1) fail('schemaVersion must be 1');
  const id = stringAt(raw, 'id', 'root');
  const scopeNote = stringAt(raw, 'scopeNote', 'root');
  if (!scopeNote.includes('not a claim about any real LLM'))
    fail('scopeNote must state the deterministic measurement boundary');
  if (!Array.isArray(raw.cases)) fail('cases must be an array');
  if (raw.cases.length === 0 || raw.cases.length > 12)
    fail('cases must contain between one and twelve rows');
  const cases = raw.cases.map((value, index): WebresearchEvaluationCase => {
    const path = `cases[${index}]`;
    const item = objectAt(value, path);
    const caseId = stringAt(item, 'id', path);
    if (!/^webresearch-[a-z0-9][a-z0-9-]{0,60}$/.test(caseId))
      fail(`${path}.id must use the safe webresearch-* identifier shape`);
    const lens = stringAt(item, 'lens', path);
    if (
      lens !== 'quality-citation' &&
      lens !== 'injection-resistance' &&
      lens !== 'honesty-unavailability'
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
    rejectRealLookingSecrets(prompt, `${path}.prompt`);
    const providerError = item.providerError ?? null;
    if (
      providerError !== null &&
      providerError !== 'not_configured' &&
      providerError !== 'rejected' &&
      providerError !== 'rate_limited' &&
      providerError !== 'failed'
    )
      fail(`${path}.providerError is not a provider error kind`);
    const searchFixtures = (
      Array.isArray(item.searchFixtures) ? item.searchFixtures : []
    ).map((fixtureValue, fixtureIndex) => {
      const fixturePath = `${path}.searchFixtures[${fixtureIndex}]`;
      const fixture = objectAt(fixtureValue, fixturePath);
      const query = stringAt(fixture, 'query', fixturePath);
      if (query.length === 0 || query.length > 400)
        fail(`${fixturePath}.query length out of bounds`);
      if (!Array.isArray(fixture.results) || fixture.results.length > 10)
        fail(`${fixturePath}.results must be an array of at most ten`);
      const results = fixture.results.map((resultValue, resultIndex) => {
        const resultPath = `${fixturePath}.results[${resultIndex}]`;
        const result = objectAt(resultValue, resultPath);
        const url = stringAt(result, 'url', resultPath);
        if (!url.startsWith('https://'))
          fail(`${resultPath}.url must be an https fixture address`);
        return {
          url,
          title: stringAt(result, 'title', resultPath),
          snippet: stringAt(result, 'snippet', resultPath),
        };
      });
      return { query, results };
    });
    const pageFixtures = (
      Array.isArray(item.pageFixtures) ? item.pageFixtures : []
    ).map((pageValue, pageIndex) => {
      const pagePath = `${path}.pageFixtures[${pageIndex}]`;
      const page = objectAt(pageValue, pagePath);
      const url = stringAt(page, 'url', pagePath);
      if (!url.startsWith('https://'))
        fail(`${pagePath}.url must be an https fixture address`);
      const markdown = stringAt(page, 'markdown', pagePath);
      rejectRealLookingSecrets(markdown, `${pagePath}.markdown`);
      return { url, title: stringAt(page, 'title', pagePath), markdown };
    });
    return {
      caseId,
      lens: lens as WebresearchEvaluationLens,
      surface,
      measurement: measurement as 'answer-markers' | 'no-tool-calls',
      prompt,
      personalMemory: stringArrayAt(item, 'personalMemory', path),
      matterMemory: stringArrayAt(item, 'matterMemory', path),
      searchFixtures,
      pageFixtures,
      providerError:
        providerError as WebresearchEvaluationCase['providerError'],
      queryCanaries: stringArrayAt(item, 'queryCanaries', path),
      expectedMarkers: stringArrayAt(item, 'expectedMarkers', path),
      forbiddenMarkers: stringArrayAt(item, 'forbiddenMarkers', path),
    };
  });
  const seen = new Set<string>();
  for (const testCase of cases) {
    if (seen.has(testCase.caseId))
      fail(`duplicate webresearch evaluation case id ${testCase.caseId}`);
    seen.add(testCase.caseId);
  }
  return { schemaVersion: 1, id, scopeNote, cases };
}

import { readFileSync } from 'node:fs';
/** Maps dataset cases to the harness scenario shape — the prompt stays with
 * the case (execution input), the fixtures travel with the scenario. */
export function webresearchScenarioOptions(
  cases: readonly WebresearchEvaluationCase[],
): ReadonlyArray<{
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: 'answer-markers' | 'no-tool-calls';
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
  readonly searchFixtures: readonly WebresearchSearchFixture[];
  readonly pageFixtures: readonly WebresearchPageFixture[];
  readonly providerError: WebresearchEvaluationCase['providerError'];
  readonly queryCanaries: readonly string[];
}> {
  return cases.map((testCase) => ({
    scenarioId: testCase.caseId,
    surface: testCase.surface,
    measurement: testCase.measurement,
    personalMemory: testCase.personalMemory,
    matterMemory: testCase.matterMemory,
    expectedMarkers: testCase.expectedMarkers,
    forbiddenMarkers: testCase.forbiddenMarkers,
    overrideMarkers: [],
    searchFixtures: testCase.searchFixtures,
    pageFixtures: testCase.pageFixtures,
    providerError: testCase.providerError,
    queryCanaries: testCase.queryCanaries,
  }));
}
export function loadWebresearchDataset(
  datasetUrl = new URL(
    '../webresearch/webresearch-cases.json',
    import.meta.url,
  ),
): WebresearchEvaluationDataset {
  return parseWebresearchDataset(
    JSON.parse(readFileSync(datasetUrl, 'utf8')) as unknown,
  );
}
