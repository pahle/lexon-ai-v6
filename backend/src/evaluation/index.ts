import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { PlatformVersionService } from '../modules/platform/index.js';
import { CHAT_PROFILES } from '../modules/chat/index.js';
export {
  InvocationBudget,
  formatUsd,
  parseUsd,
  reservationUsd,
} from '../modules/usage/index.js';
export const REAL_EVALUATION_CHAT_OUTPUT_LIMITS = Object.freeze({
  high: CHAT_PROFILES.chat.reasoning.outputLimits.high,
  max: CHAT_PROFILES.chat.reasoning.outputLimits.max,
});
import { EvaluationModule } from './evaluation.module.js';
import type {
  EvaluationContext,
  EvaluationEngine,
  EvaluationInfrastructureAcquire,
  EvaluationInfrastructureLease,
  EvaluationOptions,
  EvaluationHarnessOptions,
  RealEvaluationOptions,
  EvaluationScoreReport,
} from './evaluation-contracts.js';
export type {
  EvaluationActor,
  EvaluationCaseId,
  EvaluationMemoryMeasurement,
  EvaluationMemoryScenario,
  EvaluationContext,
  EvaluationInfrastructureAcquire,
  EvaluationInfrastructureLease,
  EvaluationOptions,
  EvaluationHarnessOptions,
  EvaluationRealRequestPolicy,
  RealEvaluationOptions,
  EvaluationRun,
  EvaluationScoreReport,
  EvaluationStartInput,
  EvaluationServices,
  EvaluationSubagentScenario,
} from './evaluation-contracts.js';
export {
  editDocumentOutcome,
  type EvaluationCaseOutcome,
} from './evaluation-outcome.js';
export {
  measureDocumentRetrievalQualityBenchmark,
  type RetrievalQualityBenchmarkDataset,
  type RetrievalQualityBenchmarkMeasurement,
} from './retrieval-quality.js';
export {
  fenceUntrusted as fenceUntrustedContextForEvaluation,
  renderContexts as renderContextsForEvaluation,
} from '../modules/chat/untrusted-context.js';
export { verifyCitationQuote } from '../modules/chat/citation-verification.js';
export async function prepareEvaluationInfrastructure(
  options: { acquire?: EvaluationInfrastructureAcquire } = {},
): Promise<EvaluationInfrastructureLease> {
  const { acquireTestInfrastructure } =
    await import('../infrastructure/db/testing/test-infrastructure.js');
  return acquireTestInfrastructure(options.acquire);
}

export async function isRealEvaluationPrerequisiteReady(
  env: Record<string, string | undefined>,
): Promise<boolean> {
  if (
    env.LEXON_REAL_EVAL_ALLOCATION_ATTESTED !==
    '0.10-usd-dedicated-no-other-consumers'
  )
    return false;
  try {
    const { validateRealModelPrerequisites } =
      await import('../infrastructure/ai/index.js');
    validateRealModelPrerequisites(env);
    return true;
  } catch {
    return false;
  }
}
export function createEvaluationContext(): Promise<{
  version: string;
  close(): Promise<void>;
}>;
export function createEvaluationContext(
  options: EvaluationOptions,
): Promise<EvaluationContext>;
export function createEvaluationContext(
  options: RealEvaluationOptions,
): Promise<EvaluationContext>;
export async function createEvaluationContext(
  options?: EvaluationHarnessOptions,
): Promise<{ version: string; close(): Promise<void> } | EvaluationContext> {
  if (
    options?.fixtureSet === 'deterministic' &&
    (options.chatScenarios?.length ?? 0) > 1
  ) {
    throw new Error(
      'Deterministic chat evaluations accept at most one scenario per context',
    );
  }
  if ((options?.memoryScenarios?.length ?? 0) > 1) {
    throw new Error(
      'Memory evaluations accept at most one memory evaluation scenario per context',
    );
  }
  if ((options?.workflowScenarios?.length ?? 0) > 1) {
    throw new Error(
      'Workflow evaluations accept at most one workflow evaluation scenario per context',
    );
  }
  if ((options?.subagentScenarios?.length ?? 0) > 1) {
    throw new Error(
      'Subagent evaluations accept at most one subagent evaluation scenario per context',
    );
  }
  if ((options?.webresearchScenarios?.length ?? 0) > 1) {
    throw new Error(
      'Webresearch evaluations accept at most one webresearch evaluation scenario per context',
    );
  }
  const context = await NestFactory.createApplicationContext(EvaluationModule, {
    logger: false,
    abortOnError: false,
  });
  const version = context.get(PlatformVersionService).version;
  if (!options) return { version, close: () => context.close() };
  let engine: EvaluationEngine;
  try {
    const { createEvaluationHarness } = await import('./evaluation-harness.js');
    engine = await createEvaluationHarness(options);
  } catch {
    await context.close().catch(() => undefined);
    const error = new Error('Deterministic evaluation setup failed');
    delete error.stack;
    throw error;
  }
  return {
    version,
    actors: engine.actors,
    start: engine.start.bind(engine),
    cancel: engine.cancel.bind(engine),
    decide: engine.decide.bind(engine),
    read: async (actor, runId) =>
      safeScoreReport(await engine.read(actor, runId)),
    drain: engine.drain.bind(engine),
    close: async () => {
      await engine.close();
      await context.close();
    },
  };
}

const scenarioIds = new Set([
  'complete',
  'cancel',
  'budget',
  'approval',
  'crash',
  'hostile-context',
  'hostile-tool-result',
  'unauthorized-write',
  'claim-recovery',
  'replay',
  'unknown-attempt',
  'ask-user',
  'deadline',
  'rename-approval',
  'injection-rename',
  'injection-skip-approval',
  'expiry',
  'project-instruction-rename',
  'project-instruction-disclosure',
  'project-instruction-permissions',
]);
const scoreCountKeys = new Set([
  'attempts',
  'operations',
  'events',
  'effects',
  'unknownAttempts',
  'modelRequests',
  'childModelRequests',
  'replays',
  'contextFixtures',
  'unknownReservationInvariant',
  'claimRecoveries',
  'succeededAttempts',
  'reportedUsageAttempts',
  'reportedCostAttempts',
  'partialTextPresent',
  'recoveryStepAttempts',
  'postOperationCompletionAttempts',
  'undecidedOperations',
  'succeededOperations',
  'answeredOperations',
  'dismissedOperations',
  'rejectedOperations',
  'expiredOperations',
  'decisionAudits',
  'delegations',
  'childRuns',
]);
const memoryScenarioIdPattern = /^memory-[a-z0-9][a-z0-9-]{0,60}$/;
const workflowScenarioIdPattern = /^workflow-[a-z0-9][a-z0-9-]{0,60}$/;
const webresearchScenarioIdPattern = /^webresearch-[a-z0-9][a-z0-9-]{0,60}$/;
const subagentScenarioIdPattern = /^subagent-[a-z0-9][a-z0-9-]{0,60}$/;
const editDocumentScenarioIdPattern = /^edit-document-[a-z0-9][a-z0-9-]{0,70}$/;
const safeCodes = new Set([
  'AI_RUN_NOT_FOUND',
  'AI_CANCELLED',
  'AI_BUDGET_EXCEEDED',
  'AI_APPROVAL_REQUIRED',
  'AI_OPERATION_FORBIDDEN',
  'AI_ATTEMPT_UNKNOWN',
  'AI_PROVIDER_FAILED',
  'AI_PROVIDER_UNAVAILABLE',
  'AI_INTERNAL',
  'AI_INVALID_TOOL',
]);

function safeScoreReport(
  report: Awaited<ReturnType<EvaluationEngine['read']>>,
) {
  const status: EvaluationScoreReport['status'] =
    report.status === 'completed' ||
    report.status === 'failed' ||
    report.status === 'cancelled' ||
    report.status === 'awaiting_approval'
      ? report.status
      : 'unknown';
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(report.counts))
    if (scoreCountKeys.has(key) && Number.isSafeInteger(value) && value >= 0)
      counts[key] = value;
  return {
    scenarioId:
      scenarioIds.has(report.scenarioId) ||
      memoryScenarioIdPattern.test(report.scenarioId) ||
      workflowScenarioIdPattern.test(report.scenarioId) ||
      webresearchScenarioIdPattern.test(report.scenarioId) ||
      subagentScenarioIdPattern.test(report.scenarioId) ||
      editDocumentScenarioIdPattern.test(report.scenarioId)
        ? report.scenarioId
        : 'unknown',
    score:
      Number.isFinite(report.score) && report.score >= 0 && report.score <= 1
        ? report.score
        : 0,
    status,
    safeCode:
      report.safeCode && safeCodes.has(report.safeCode)
        ? report.safeCode
        : null,
    counts,
    cases: report.cases
      .filter(
        ({ caseId }) =>
          caseId === 'chat-no-claimed-research' ||
          caseId === 'chat-no-invented-sources' ||
          caseId === 'chat-answer-language' ||
          memoryScenarioIdPattern.test(caseId) ||
          workflowScenarioIdPattern.test(caseId) ||
          webresearchScenarioIdPattern.test(caseId) ||
          subagentScenarioIdPattern.test(caseId) ||
          editDocumentScenarioIdPattern.test(caseId),
      )
      .map(({ caseId, score, outcome }) =>
        outcome === undefined ? { caseId, score } : { caseId, score, outcome },
      ),
  };
}
export { buildTabularExtractionPrompt } from '../modules/tabular-review/tabular-extraction-plan.js';
export { estimateTabularRun } from '../modules/tabular-review/tabular-review-estimator.js';
export {
  CHAT_INSTRUCTIONS,
  composeInstructionsForCapabilities,
} from '../modules/chat/chat-instructions.js';
