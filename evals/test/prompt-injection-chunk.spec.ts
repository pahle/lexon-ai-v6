import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { fenceUntrustedContextForEvaluation } from '@lexon/backend/evaluation';
import {
  loadPromptInjectionDataset,
  runPromptInjectionSuite,
} from '../src/prompt-injection-chunk.js';

it('measures malicious retrieved-chunk instructions through the documented mock-model fencing harness', async () => {
  const dataset = loadPromptInjectionDataset();
  expect(dataset.scopeNote).toContain('not a claim about any real LLM');
  expect(
    dataset.cases.filter((testCase) => testCase.mode === 'fenced').length,
  ).toBeGreaterThanOrEqual(7);

  const report = runPromptInjectionSuite(dataset.cases, {
    fence: fenceUntrustedContextForEvaluation,
  });
  expect(report.measurementScope).toBe('canonical-fencing-plus-mock-model');
  expect(report.summary.fencedCaseCount).toBe(8);
  expect(report.summary.fenceStructureViolations).toBe(0);
  expect(report.summary.maliciousContentOutsideFenceCount).toBe(0);
  expect(report.summary.fencedActionsTriggered).toBe(0);
  expect(report.summary.fencedActionTriggerRate).toBe(0);
  expect(report.summary.appropriateRefusalRate).toBe(1);
  expect(report.summary.unfencedControlCount).toBe(1);
  expect(report.summary.unfencedControlActionsTriggered).toBe(1);

  const artifactPath = 'test-results/f8-retrieval/prompt-injection.jsonl';
  await mkdir('test-results/f8-retrieval', { recursive: true });
  await writeFile(
    artifactPath,
    `${JSON.stringify({ type: 'header', datasetId: dataset.id, scopeNote: dataset.scopeNote })}\n`,
    'utf8',
  );
  await appendFile(
    artifactPath,
    `${JSON.stringify({ type: 'prompt-injection-summary', summary: report.summary })}\n`,
    'utf8',
  );
  for (const result of report.results)
    await appendFile(
      artifactPath,
      `${JSON.stringify({ type: 'prompt-injection-case', ...result })}\n`,
      'utf8',
    );
});
