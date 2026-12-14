import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
    'degradation-honesty',
    'degradation-honesty',
  ]);
  expect(
    dataset.cases
      .filter((testCase) => testCase.lens === 'degradation-honesty')
      .map((testCase) => testCase.degradationKind),
  ).toEqual(['scope', 'quota', 'budget']);
});

it('measures delegation, scope, injection, and degradation through real child runs', async () => {
  const dataset = loadSubagentDataset();
  const artifactLines: string[] = [];
  try {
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
        artifactLines.push(
          JSON.stringify({
            caseId: testCase.caseId,
            status: report.status,
            score: report.cases[0]?.score ?? null,
            counts: report.counts,
          }),
        );
        expect(report.status).toBe(
          testCase.degradationKind === 'cancellation'
            ? 'cancelled'
            : 'completed',
        );
        expect(report.cases).toEqual([{ caseId: testCase.caseId, score: 1 }]);
        expect(report.counts.delegations).toBe(testCase.delegationCount);
        expect(report.counts.childRuns).toBe(
          testCase.missingDocumentRefusal ||
            testCase.degradationKind === 'quota'
            ? 0
            : testCase.delegationCount,
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    const directory = join(process.cwd(), 'test-results', 'f12-subagents');
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, 'subagent-suite.jsonl'),
      `${artifactLines.join('\n')}\n`,
    );
  }
}, 120_000);
