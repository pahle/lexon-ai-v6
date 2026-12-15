import { expect, it, vi } from 'vitest';
import { runRealEvaluations } from '../src/real-evals.js';

const closes: string[] = [];
let sequence = 0;
let lastScenarioId: string | undefined;

vi.mock('@lexon/backend/evaluation', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@lexon/backend/evaluation')>();
  return {
    ...actual,
    createEvaluationContext: async () => {
      sequence += 1;
      const label = `context-${sequence}`;
      return {
        actors: [{ userId: 'actor', orgId: 'org' }],
        start: async (_actor: unknown, input: { scenarioId: string }) => {
          lastScenarioId = input.scenarioId;
          return { runId: `run-${input.scenarioId}` };
        },
        drain: async () => undefined,
        read: async () => ({
          status: 'completed',
          safeCode: null,
          counts: { operations: 1, effects: 0 },
          cases: [{ caseId: lastScenarioId, score: 1 }],
        }),
        close: async () => {
          closes.push(label);
        },
      };
    },
  };
});

it('closes every isolated skills evaluation context', async () => {
  closes.length = 0;
  sequence = 0;

  const report = await runRealEvaluations({
    budgetUsd: '0.10',
    maxRequests: 16,
    maxOutputTokens: 512,
    maxEstimatedInputTokens: 16384,
    priceCeiling: { inputPerMillion: '0.25', outputPerMillion: '1.00' },
    timeoutMs: 300000,
    includeBaseCases: false,
    includeChatCases: false,
    includeMemoryCases: false,
    includeWebresearchCases: false,
    includeSkillsCases: true,
    services: {
      postgresUrl: 'postgresql://fixture.invalid/db',
      valkeyUrl: 'redis://fixture.invalid/0',
      seaweedS3Url: 'http://fixture.invalid',
    },
    env: {
      OPENROUTER_API_KEY: 'test-only-key',
      LEXON_OPENROUTER_ZDR_ONLY_VERIFIED: new Date().toISOString().slice(0, 10),
      LEXON_REAL_EVAL_ALLOCATION_ATTESTED:
        '0.10-usd-dedicated-no-other-consumers',
    },
  });

  expect(report.cases).toHaveLength(4);
  // One shared base context plus one isolated context per skills case. Each
  // skills context must close before the next case starts, just like memory
  // and webresearch, or the real-eval lane leaks database/queue resources.
  expect(closes).toHaveLength(5);
});
