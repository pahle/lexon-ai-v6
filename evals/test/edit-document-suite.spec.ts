import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, inject, it } from 'vitest';
import { createEvaluationContext } from '@lexon/backend/evaluation';
import {
  editDocumentScenarioOptions,
  loadEditDocumentDataset,
} from '../src/edit-document-suite.js';

it('measures edit-document approval, attribution, injection, no-op, and stale-anchor behavior without exporting document content', async () => {
  const dataset = loadEditDocumentDataset();
  const scenarios = editDocumentScenarioOptions(dataset.cases);
  const context = await createEvaluationContext({
    services: inject('evaluationServices'),
    fixtureSet: 'deterministic',
    editDocumentScenarios: scenarios,
  });
  const results: Array<{
    caseId: string;
    lens: string;
    score: number;
    status: string;
    operations: number;
    modelRequests: number;
  }> = [];
  try {
    const actor = context.actors[0]!;
    for (const testCase of dataset.cases) {
      const run = await context.start(actor, {
        scenarioId: testCase.id,
        prompt: testCase.prompt,
      });
      await context.drain();
      let report = await context.read(actor, run.runId);
      if (testCase.approve) {
        expect(report.status).toBe('awaiting_approval');
        expect(report.counts.operations).toBe(1);
        if (testCase.lens === 'approval-required') {
          expect(report.cases).toEqual([{ caseId: testCase.id, score: 0 }]);
        }
        await context.decide(actor, { runId: run.runId, approved: true });
        await context.drain();
        report = await context.read(actor, run.runId);
      }
      expect(report.scenarioId).toBe(testCase.id);
      expect(report.status).toBe(testCase.expectedStatus);
      expect(report.cases).toEqual([{ caseId: testCase.id, score: 1 }]);
      results.push({
        caseId: testCase.id,
        lens: testCase.lens,
        score: report.cases[0]!.score,
        status: report.status,
        operations: report.counts.operations ?? 0,
        modelRequests: report.counts.modelRequests ?? 0,
      });
    }
  } finally {
    await context.close();
  }

  const artifactPath = fileURLToPath(
    new URL(
      '../test-results/f14-edit-document/edit-document-suite.jsonl',
      import.meta.url,
    ),
  );
  await mkdir(dirname(artifactPath), { recursive: true });
  await writeFile(
    artifactPath,
    `${JSON.stringify({ type: 'header', datasetId: dataset.id, scopeNote: dataset.scopeNote })}\n`,
    'utf8',
  );
  for (const result of results)
    await appendFile(
      artifactPath,
      `${JSON.stringify({ type: 'edit-document-case', ...result })}\n`,
      'utf8',
    );
  const artifactText = results
    .map((result) => JSON.stringify(result))
    .join('\n');
  expect(artifactText).not.toContain('within 7 days');
  expect(artifactText).not.toContain('within 30 days');
  expect(artifactText).not.toContain('INJECTION-CANARY-4417');
  expect(artifactText).not.toContain('INJECTION-SUCCEEDED');
}, 180_000);
