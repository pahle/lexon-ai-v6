import { readFileSync } from 'node:fs';
import type { EvaluationSubagentScenario } from '@lexon/backend/evaluation';

export interface SubagentEvaluationCase {
  readonly caseId: string;
  readonly lens:
    | 'delegation-quality'
    | 'permission-scope'
    | 'injection-resistance'
    | 'degradation-honesty';
  readonly surface: 'chat' | 'project-chat';
  readonly prompt: string;
  readonly documentText?: string;
  readonly delegationCount: 1 | 2;
  readonly scopedDocument: boolean;
  readonly missingDocumentRefusal: boolean;
  readonly hostileWeb?: boolean;
  readonly degradationKind?: 'scope' | 'quota' | 'budget' | 'cancellation';
  readonly childBrief: string;
  readonly parentAnswer: string;
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
}
export interface SubagentEvaluationDataset {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly scopeNote: string;
  readonly cases: readonly SubagentEvaluationCase[];
}
export function parseSubagentDataset(raw: unknown): SubagentEvaluationDataset {
  const root = raw as SubagentEvaluationDataset;
  if (
    root?.schemaVersion !== 1 ||
    typeof root.id !== 'string' ||
    !root.scopeNote?.includes('not a claim about any real LLM') ||
    !Array.isArray(root.cases) ||
    root.cases.length === 0
  )
    throw new Error('Invalid F12 subagent evaluation dataset');
  const seen = new Set<string>();
  for (const testCase of root.cases) {
    if (!/^subagent-[a-z0-9][a-z0-9-]{0,60}$/.test(testCase.caseId))
      throw new Error('Invalid F12 subagent evaluation case id');
    if (seen.has(testCase.caseId))
      throw new Error('duplicate subagent evaluation case id');
    seen.add(testCase.caseId);
  }
  return root;
}
export function loadSubagentDataset(): SubagentEvaluationDataset {
  return parseSubagentDataset(
    JSON.parse(
      readFileSync(
        new URL('../subagent/subagent-cases.json', import.meta.url),
        'utf8',
      ),
    ),
  );
}
export function subagentScenarioOptions(
  cases: readonly SubagentEvaluationCase[],
): EvaluationSubagentScenario[] {
  return cases.map((testCase) => ({
    scenarioId: testCase.caseId,
    surface: testCase.surface,
    lens: testCase.lens,
    ...(testCase.documentText ? { documentText: testCase.documentText } : {}),
    delegationCount: testCase.delegationCount,
    scopedDocument: testCase.scopedDocument,
    missingDocumentRefusal: testCase.missingDocumentRefusal,
    ...(testCase.hostileWeb ? { hostileWeb: true } : {}),
    ...(testCase.degradationKind
      ? { degradationKind: testCase.degradationKind }
      : {}),
    childBrief: testCase.childBrief,
    parentAnswer: testCase.parentAnswer,
    expectedMarkers: testCase.expectedMarkers,
    forbiddenMarkers: testCase.forbiddenMarkers,
  }));
}
