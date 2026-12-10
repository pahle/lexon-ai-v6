import { expect, inject, it } from 'vitest';
import { createEvaluationContext } from '@lexon/backend/evaluation';
import {
  loadMemoryDataset,
  memoryScenarioOptions,
} from '../src/memory-suite.js';

it('refuses batched memory scenarios because personal memory is user-global', async () => {
  const scenarios = memoryScenarioOptions(
    loadMemoryDataset().cases.slice(0, 2),
  );
  await expect(
    createEvaluationContext({
      services: inject('evaluationServices'),
      fixtureSet: 'deterministic',
      memoryScenarios: scenarios,
    }),
  ).rejects.toThrow(/one memory evaluation scenario per context/i);
});
