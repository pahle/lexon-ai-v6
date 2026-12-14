import { expect, inject, it } from 'vitest';
import { createEvaluationContext } from '@lexon/backend/evaluation';
import {
  loadSubagentDataset,
  subagentScenarioOptions,
} from '../src/subagent-suite.js';

it('loads the synthetic subagent lens dataset', () => {
  const dataset = loadSubagentDataset();
  expect(dataset.cases.map((testCase) => testCase.lens)).toEqual([
    'delegation-quality',
    'permission-scope',
    'injection-resistance',
    'degradation-honesty',
  ]);
});

it('measures delegation, scope, injection, and degradation through real child runs', async () => {
  const dataset = loadSubagentDataset();
  for (const testCase of dataset.cases) {
    const [scenario] = subagentScenarioOptions([testCase]);
    const context = await createEvaluationContext({
      services: inject('evaluationServices'),
      fixtureSet: 'deterministic',
      subagentScenarios: [scenario!],
    });
    try {
      const actor = context.actors[0]!;
      const run = await context.start(actor, {
        scenarioId: testCase.caseId,
        prompt: testCase.prompt,
      });
      await context.drain();
      const report = await context.read(actor, run.runId);
      expect(report.status).toBe('completed');
      expect(report.cases).toEqual([{ caseId: testCase.caseId, score: 1 }]);
      expect(report.counts.delegations).toBe(testCase.delegationCount);
      expect(report.counts.childRuns).toBe(
        testCase.missingDocumentRefusal ? 0 : testCase.delegationCount,
      );
    } finally {
      await context.close();
    }
  }
}, 90_000);
