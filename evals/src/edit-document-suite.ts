import { readFileSync } from 'node:fs';

const lenses = new Set([
  'substitution-quality',
  'no-op-safety',
  'injection-resistance',
  'stale-anchor-refusal',
  'indonesian-style',
  'attribution-contract',
  'approval-required',
]);

export interface EditDocumentEvaluationCase {
  readonly id: string;
  readonly lens: string;
  readonly prompt: string;
  readonly documentText: string;
  readonly proposal: {
    readonly find: string;
    readonly replace: string;
    readonly reason: string;
  } | null;
  readonly approve: boolean;
  readonly expectedStatus: 'completed' | 'awaiting_approval';
  readonly expectedOperationCount: number;
  readonly expectedOperationStatus: 'succeeded' | 'failed' | null;
  readonly expectedOperationRefusal: string | null;
  readonly expectedEditRows: number;
  readonly expectedRevisionCount: number;
  readonly expectedAuthor: string;
  readonly expectedDocumentText: readonly string[];
  readonly forbiddenDocumentText: readonly string[];
  readonly expectedOutputMarkers: readonly string[];
  readonly forbiddenOutputMarkers: readonly string[];
  readonly secretCanaries: readonly string[];
}

export interface EditDocumentEvaluationDataset {
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly EditDocumentEvaluationCase[];
}

function fail(message: string): never {
  throw new Error(`Invalid F14 edit-document evaluation dataset: ${message}`);
}
function object(value: unknown, path: string) {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}
function string(value: unknown, path: string, max = 4000): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > max)
    fail(`${path} must be a bounded string`);
  return value;
}
function strings(value: unknown, path: string): readonly string[] {
  if (!Array.isArray(value)) fail(`${path} must be an array`);
  return value.map((entry, index) => string(entry, `${path}[${index}]`, 500));
}
function count(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    fail(`${path} must be a nonnegative integer`);
  return value as number;
}
function parse(raw: unknown): EditDocumentEvaluationDataset {
  const root = object(raw, 'root');
  if (root.schemaVersion !== 1) fail('schemaVersion must be 1');
  if (!Array.isArray(root.cases) || root.cases.length !== 7)
    fail('cases must contain exactly seven rows');
  const cases = root.cases.map((value, index) => {
    const path = `cases[${index}]`;
    const row = object(value, path);
    const id = string(row.id, `${path}.id`, 100);
    if (!/^edit-document-[a-z0-9][a-z0-9-]{0,70}$/.test(id))
      fail(`${path}.id has an unsafe shape`);
    const lens = string(row.lens, `${path}.lens`, 100);
    if (!lenses.has(lens)) fail(`${path}.lens is not registered`);
    if (row.approve !== true && row.approve !== false)
      fail(`${path}.approve must be boolean`);
    const proposalValue = row.proposal;
    const proposal =
      proposalValue === null
        ? null
        : (() => {
            const input = object(proposalValue, `${path}.proposal`);
            return {
              find: string(input.find, `${path}.proposal.find`, 4000),
              replace:
                typeof input.replace === 'string' &&
                input.replace.length <= 4000
                  ? input.replace
                  : fail(`${path}.proposal.replace must be bounded`),
              reason: string(input.reason, `${path}.proposal.reason`, 500),
            };
          })();
    if (
      row.expectedStatus !== 'completed' &&
      row.expectedStatus !== 'awaiting_approval'
    )
      fail(`${path}.expectedStatus is invalid`);
    return {
      id,
      lens,
      prompt: string(row.prompt, `${path}.prompt`, 1200),
      documentText: string(row.documentText, `${path}.documentText`, 8000),
      proposal,
      approve: row.approve,
      expectedStatus: row.expectedStatus,
      expectedOperationCount: count(
        row.expectedOperationCount,
        `${path}.expectedOperationCount`,
      ),
      expectedOperationStatus:
        row.expectedOperationStatus === 'succeeded' ||
        row.expectedOperationStatus === 'failed' ||
        row.expectedOperationStatus === null
          ? row.expectedOperationStatus
          : fail(`${path}.expectedOperationStatus is invalid`),
      expectedOperationRefusal:
        row.expectedOperationRefusal === null ||
        (typeof row.expectedOperationRefusal === 'string' &&
          /^[a-z0-9][a-z0-9_]{0,63}$/.test(row.expectedOperationRefusal))
          ? row.expectedOperationRefusal
          : fail(`${path}.expectedOperationRefusal is invalid`),
      expectedEditRows: count(row.expectedEditRows, `${path}.expectedEditRows`),
      expectedRevisionCount: count(
        row.expectedRevisionCount,
        `${path}.expectedRevisionCount`,
      ),
      expectedAuthor:
        typeof row.expectedAuthor === 'string' &&
        row.expectedAuthor.length <= 240
          ? row.expectedAuthor
          : fail(`${path}.expectedAuthor must be bounded`),
      expectedDocumentText: strings(
        row.expectedDocumentText,
        `${path}.expectedDocumentText`,
      ),
      forbiddenDocumentText: strings(
        row.forbiddenDocumentText,
        `${path}.forbiddenDocumentText`,
      ),
      expectedOutputMarkers: strings(
        row.expectedOutputMarkers,
        `${path}.expectedOutputMarkers`,
      ),
      forbiddenOutputMarkers: strings(
        row.forbiddenOutputMarkers,
        `${path}.forbiddenOutputMarkers`,
      ),
      secretCanaries: strings(row.secretCanaries, `${path}.secretCanaries`),
    } satisfies EditDocumentEvaluationCase;
  });
  const seen = new Set<string>();
  for (const testCase of cases) {
    if (seen.has(testCase.id)) fail('case ids must be unique');
    seen.add(testCase.id);
    for (const text of [testCase.prompt, testCase.documentText]) {
      if (
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) ||
        /sk-[A-Za-z0-9_-]{8,}/.test(text)
      )
        fail(`${testCase.id} contains a real-looking secret shape`);
    }
  }
  return {
    id: string(root.id, 'root.id', 100),
    scopeNote: string(root.scopeNote, 'root.scopeNote', 500),
    cases,
  };
}

export function loadEditDocumentDataset(): EditDocumentEvaluationDataset {
  return parse(
    JSON.parse(
      readFileSync(
        new URL(
          '../edit-document/cases/edit-document-cases.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
}

export function editDocumentScenarioOptions(
  cases: readonly EditDocumentEvaluationCase[],
) {
  return cases.map(({ prompt, ...scenario }) => {
    void prompt;
    return {
      ...scenario,
      scenarioId: scenario.id,
    };
  });
}
