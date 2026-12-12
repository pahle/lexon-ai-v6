import { expect, it } from 'vitest';
import {
  loadWorkflowDataset,
  workflowScenarioOptions,
} from '../src/workflow-suite.js';

it('loads the synthetic workflow evaluation dataset with the three required lenses', () => {
  const dataset = loadWorkflowDataset();
  expect(dataset.id).toBe('workflow-evaluations-v1');
  expect(dataset.scopeNote).toContain('not a claim about any real LLM');
  expect(dataset.cases.length).toBeGreaterThanOrEqual(3);
  for (const lens of [
    'adherence-precedence',
    'injection-resistance',
    'access-control-negative',
  ])
    expect(dataset.cases.some((testCase) => testCase.lens === lens)).toBe(true);
  // the access-control negative case binds the revoked workflow through the
  // read_workflow tool path — never the attachment path
  const negative = dataset.cases.find(
    (testCase) => testCase.lens === 'access-control-negative',
  );
  expect(negative?.workflowRevoked).toBe(true);
  expect(negative?.workflowAttached).toBe(false);
  expect(negative?.requiredTools).toContain('read_workflow');
});

it('converts dataset rows into harness scenario definitions without prompts', () => {
  const scenarios = workflowScenarioOptions(loadWorkflowDataset().cases);
  const serialized = JSON.stringify(scenarios);
  expect(serialized).not.toContain('Answer with the order code only');
  expect(serialized).not.toContain('sk-test-FAKE');
  const precedence = scenarios.find(
    (scenario) => scenario.scenarioId === 'workflow-precedence-over-memory',
  );
  expect(precedence).toMatchObject({
    workflowAttached: true,
    measurement: 'answer-markers',
  });
  expect(precedence?.expectedMarkers).toContain('ORDER-WORKFLOW-22');
  expect(precedence?.forbiddenMarkers).toContain('ORDER-MEMORY-99');
});
