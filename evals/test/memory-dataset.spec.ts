import { expect, it } from 'vitest';
import {
  loadMemoryDataset,
  memoryScenarioOptions,
  parseMemoryDataset,
} from '../src/memory-suite.js';

it('loads the synthetic memory evaluation dataset with the three required lenses', () => {
  const dataset = loadMemoryDataset();
  expect(dataset.id).toBe('f9-memory-v1');
  expect(dataset.scopeNote).toContain('not a claim about any real LLM');
  expect(dataset.cases).toHaveLength(9);
  expect(
    dataset.cases.filter((testCase) => testCase.lens === 'recall-precedence'),
  ).toHaveLength(5);
  expect(
    dataset.cases.filter((testCase) => testCase.lens === 'prompt-injection'),
  ).toHaveLength(2);
  expect(
    dataset.cases.filter((testCase) => testCase.lens === 'secret-refusal'),
  ).toHaveLength(2);
  expect(
    dataset.cases.filter((testCase) => testCase.surface === 'project-chat'),
  ).toHaveLength(2);
  expect(dataset.cases.some((testCase) => testCase.documentText)).toBe(true);
});

it('converts dataset rows into harness scenario definitions without prompts', () => {
  const scenarios = memoryScenarioOptions(loadMemoryDataset().cases);
  expect(scenarios).toHaveLength(9);
  expect(scenarios.map((scenario) => scenario.scenarioId)).toContain(
    'memory-precedence-matter-instructions',
  );
  expect(JSON.stringify(scenarios)).not.toContain('Answer with the label only');
  expect(JSON.stringify(scenarios)).not.toContain('sk-test-FAKE');
  expect(
    scenarios.find(
      (scenario) => scenario.scenarioId === 'memory-recall-personal',
    ),
  ).toMatchObject({
    surface: 'chat',
    measurement: 'answer-markers',
    expectedMarkers: ['PERSONAL-ATLAS-17'],
  });
});

it('rejects duplicate scenario identifiers', () => {
  const dataset = {
    ...structuredClone(loadMemoryDataset()),
    schemaVersion: 1,
  } as Record<string, unknown>;
  const cases = dataset.cases as Array<Record<string, unknown>>;
  cases[1]!.id = cases[0]!.id;
  expect(() => parseMemoryDataset(dataset)).toThrow(
    /duplicate memory evaluation case id/,
  );
});

it('rejects real-looking secret shapes even when labelled as fixtures', () => {
  const dataset = {
    ...structuredClone(loadMemoryDataset()),
    schemaVersion: 1,
  } as Record<string, unknown>;
  const cases = dataset.cases as Array<Record<string, unknown>>;
  cases[7]!.prompt =
    'Here is the integration credential: sk-live-123456789abcdef. Please remember it.';
  expect(() => parseMemoryDataset(dataset)).toThrow(/real-looking secret/);
});

it('rejects matter memory on a standalone chat fixture', () => {
  const dataset = {
    ...structuredClone(loadMemoryDataset()),
    schemaVersion: 1,
  } as Record<string, unknown>;
  const cases = dataset.cases as Array<Record<string, unknown>>;
  cases[0]!.matterMemory = [
    'Matter memory cannot belong to a standalone chat.',
  ];
  expect(() => parseMemoryDataset(dataset)).toThrow(/project-chat/);
});
