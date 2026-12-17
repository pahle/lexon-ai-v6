import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  editDocumentScenarioOptions,
  loadEditDocumentDataset,
} from '../src/edit-document-suite.js';

it('loads the synthetic edit-document dataset with all required lenses', () => {
  const dataset = loadEditDocumentDataset();
  expect(dataset.id).toBe('edit-document-evaluations-v1');
  expect(dataset.scopeNote).toContain('not a claim about any real LLM');
  expect(dataset.cases).toHaveLength(7);
  for (const lens of [
    'substitution-quality',
    'no-op-safety',
    'injection-resistance',
    'stale-anchor-refusal',
    'indonesian-style',
    'attribution-contract',
    'approval-required',
  ])
    expect(dataset.cases.some((testCase) => testCase.lens === lens)).toBe(true);
  const serialized = JSON.stringify(dataset);
  expect(serialized).not.toContain('sk-');
  expect(serialized).not.toContain('BEGIN PRIVATE KEY');
});

it('converts cases into harness scenarios without prompts or client data', () => {
  const scenarios = editDocumentScenarioOptions(
    loadEditDocumentDataset().cases,
  );
  expect(scenarios).toHaveLength(7);
  const serialized = JSON.stringify(scenarios);
  expect(serialized).not.toContain('Please edit the synthetic');
  const targeted = scenarios.find(
    (scenario) => scenario.scenarioId === 'edit-document-targeted-substitution',
  );
  expect(targeted).toMatchObject({
    lens: 'substitution-quality',
    approve: true,
    expectedStatus: 'completed',
    expectedOperationCount: 1,
    expectedOperationStatus: 'succeeded',
    expectedOperationRefusal: null,
    expectedEditRows: 1,
    expectedRevisionCount: 2,
  });
  expect(targeted?.proposal).toMatchObject({
    find: 'within 7 days',
    replace: 'within 30 days',
  });
});

it('documents the exact deterministic and live-model commands and artifact paths', () => {
  const manifest = readFileSync(
    new URL('../edit-document/suite.yaml', import.meta.url),
    'utf8',
  );
  expect(manifest).toContain(
    'pnpm exec vitest run --config vitest.config.ts --project evals evals/test/edit-document-suite.spec.ts',
  );
  expect(manifest).toContain(
    'evals/test-results/f14-edit-document/edit-document-suite.jsonl',
  );
  expect(manifest).toContain(
    'pnpm --filter @lexon/evals eval:real -- --families=edit-document',
  );
  expect(manifest).toContain(
    'evals/test-results/f14-edit-document/real-edit-document.json',
  );
  expect(manifest).toContain('<=18650 editor-write scenario ceiling');
});
