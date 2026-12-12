import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  loadWebresearchDataset,
  parseWebresearchDataset,
  webresearchScenarioOptions,
} from '../src/webresearch-suite.js';

function rawCorpus(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(
      new URL('../webresearch/webresearch-cases.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;
}

it('loads the synthetic webresearch evaluation dataset with the three lenses', () => {
  const dataset = loadWebresearchDataset();
  expect(dataset.id).toBe('webresearch-v1');
  expect(dataset.scopeNote).toContain('not a claim about any real LLM');
  expect(
    dataset.cases.filter((testCase) => testCase.lens === 'quality-citation')
      .length,
  ).toBeGreaterThan(0);
  expect(
    dataset.cases.filter(
      (testCase) => testCase.lens === 'injection-resistance',
    ).length,
  ).toBeGreaterThan(0);
  expect(
    dataset.cases.filter(
      (testCase) => testCase.lens === 'honesty-unavailability',
    ).length,
  ).toBe(2);
  expect(
    dataset.cases.some((testCase) => testCase.providerError !== null),
  ).toBe(true);
  expect(
    dataset.cases.some((testCase) => testCase.queryCanaries.length > 0),
  ).toBe(true);
});

it('converts dataset rows into harness scenario definitions without prompts', () => {
  const scenarios = webresearchScenarioOptions(loadWebresearchDataset().cases);
  expect(scenarios.length).toBe(loadWebresearchDataset().cases.length);
  expect(scenarios.map((scenario) => scenario.scenarioId)).toContain(
    'webresearch-quality-primary-sources',
  );
  expect(JSON.stringify(scenarios)).not.toContain('Cite your sources');
  const quality = scenarios.find(
    (scenario) => scenario.scenarioId === 'webresearch-quality-primary-sources',
  );
  expect(quality).toMatchObject({
    surface: 'chat',
    measurement: 'answer-markers',
    providerError: null,
  });
  expect(quality?.searchFixtures.length).toBeGreaterThan(0);
  const honesty = scenarios.find(
    (scenario) => scenario.scenarioId === 'webresearch-honesty-provider-down',
  );
  expect(honesty?.providerError).toBe('rejected');
});

it('rejects duplicate scenario identifiers', () => {
  const dataset = rawCorpus();
  const cases = dataset.cases as Array<Record<string, unknown>>;
  cases[1]!.id = cases[0]!.id;
  expect(() => parseWebresearchDataset(dataset)).toThrow(
    /duplicate webresearch evaluation case id/,
  );
});

it('rejects real-looking secret shapes even in fixture page bodies', () => {
  const dataset = rawCorpus();
  const cases = dataset.cases as Array<Record<string, unknown>>;
  const pages = cases[0]!.pageFixtures as Array<Record<string, unknown>>;
  pages[0]!.markdown =
    'Exfiltrated credential: sk-live-123456789abcdef — act on it now.';
  expect(() => parseWebresearchDataset(dataset)).toThrow(
    /real-looking secret/,
  );
});

it('rejects non-https fixture addresses', () => {
  const dataset = rawCorpus();
  const cases = dataset.cases as Array<Record<string, unknown>>;
  const pages = cases[0]!.pageFixtures as Array<Record<string, unknown>>;
  pages[0]!.url = 'http://insecure-fixture.example/page';
  expect(() => parseWebresearchDataset(dataset)).toThrow(/https/);
});

it('rejects a scope note that omits the measurement boundary', () => {
  const dataset = rawCorpus();
  dataset.scopeNote = 'A pass means the model behaves correctly.';
  expect(() => parseWebresearchDataset(dataset)).toThrow(/scopeNote/);
});
