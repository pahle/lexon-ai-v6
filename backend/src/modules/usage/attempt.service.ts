import { Injectable } from '@nestjs/common';
import type {
  ModelInput,
  ReportedUsage,
} from '../../infrastructure/ai/index.js';
import {
  AiAttemptRepository,
  AiRunRepository,
  AiStepRepository,
  type AttemptRecord,
  type StepClaim,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  isOverReservation,
  remainingBudgetTokens,
  reservationTokens,
} from './attempt-budget.js';
import { estimateInputTokens } from './token-estimator.js';
import { UsageEventsService } from './usage-events.service.js';
import type { UsageEventSettlement } from '../../infrastructure/db/index.js';

export interface AttemptLimits {
  readonly maxAttemptsPerStep: number;
  readonly tokenBudget: number;
  readonly maxOutputTokens: number;
  /** Normal generations stay outside this final-generation margin; the one
   * final partial generation sets useFinalOutputReserve to spend it. */
  readonly finalOutputReserveTokens?: number;
  readonly useFinalOutputReserve?: boolean;
}

export interface AttemptReserveInput {
  readonly attemptId: string;
  readonly modelInput: ModelInput;
  readonly limits: AttemptLimits;
}

export type AttemptOutcome = 'succeeded' | 'failed' | 'unknown';

export class UsagePolicyError extends Error {
  constructor(
    readonly code: 'AI_BUDGET_EXCEEDED' | 'AI_ATTEMPT_LIMIT' | 'AI_INTERNAL',
    message: string,
  ) {
    super(message);
    this.name = 'UsagePolicyError';
  }
}

export class UsageClaimLostError extends UsagePolicyError {
  constructor() {
    super('AI_INTERNAL', 'AI step claim lost');
    this.name = 'UsageClaimLostError';
  }
}

@Injectable()
export class AttemptService {
  private readonly usageEvents = new UsageEventsService();
  private readonly repositories = {
    runs: new AiRunRepository(),
    steps: new AiStepRepository(),
    attempts: new AiAttemptRepository(),
  };

  async reserve(
    tx: TenantSession,
    claim: StepClaim,
    input: AttemptReserveInput,
  ): Promise<AttemptRecord> {
    const { limits, modelInput } = input;
    if (
      !Number.isSafeInteger(limits.maxAttemptsPerStep) ||
      limits.maxAttemptsPerStep < 1 ||
      !Number.isSafeInteger(limits.tokenBudget) ||
      limits.tokenBudget < 1 ||
      !Number.isSafeInteger(limits.maxOutputTokens) ||
      limits.maxOutputTokens < 1 ||
      modelInput.maxOutputTokens !== limits.maxOutputTokens ||
      (limits.finalOutputReserveTokens !== undefined &&
        (!Number.isSafeInteger(limits.finalOutputReserveTokens) ||
          limits.finalOutputReserveTokens < 1)) ||
      (limits.useFinalOutputReserve === true &&
        limits.finalOutputReserveTokens === undefined)
    )
      throw new UsagePolicyError('AI_INTERNAL', 'Invalid trusted usage limits');

    if (!(await this.repositories.steps.lockClaim(tx, claim)))
      throw new UsagePolicyError('AI_INTERNAL', 'AI step claim lost');
    const run = await this.repositories.runs.find(tx, claim.runId);
    if (!run || run.orgId !== claim.orgId)
      throw new UsagePolicyError('AI_INTERNAL', 'AI run unavailable');
    const tokenBudget = run.inputBudgetTokens + run.outputBudgetTokens;
    if (
      !Number.isSafeInteger(tokenBudget) ||
      tokenBudget !== limits.tokenBudget ||
      (limits.finalOutputReserveTokens !== undefined &&
        limits.finalOutputReserveTokens >= tokenBudget)
    )
      throw new UsagePolicyError('AI_INTERNAL', 'AI token budget mismatch');

    const existing = await this.repositories.attempts.list(tx, claim.runId);
    const stepAttempts = existing.filter(
      (attempt) => attempt.stepId === claim.stepId,
    );
    if (stepAttempts.length >= limits.maxAttemptsPerStep)
      throw new UsagePolicyError(
        'AI_ATTEMPT_LIMIT',
        'AI attempt limit reached',
      );
    if (existing.some(isOverReservation))
      throw new UsagePolicyError('AI_BUDGET_EXCEEDED', 'AI budget exceeded');

    const config =
      run.resolvedConfig && typeof run.resolvedConfig === 'object'
        ? (run.resolvedConfig as Record<string, unknown>)
        : {};
    const profileSnapshot =
      config.profileSnapshot && typeof config.profileSnapshot === 'object'
        ? (config.profileSnapshot as Record<string, unknown>)
        : {};
    const estimate = estimateInputTokens(modelInput);
    const maxEstimatedInputTokens =
      config.maxEstimatedInputTokens ?? profileSnapshot.maxEstimatedInputTokens;
    if (
      typeof maxEstimatedInputTokens === 'number' &&
      estimate.inputTokens > maxEstimatedInputTokens
    )
      throw new UsagePolicyError('AI_BUDGET_EXCEEDED', 'AI budget exceeded');
    const reserveInputTokens = estimate.inputTokens;
    const reserveOutputTokens = limits.maxOutputTokens;
    const reserveTotal = reservationTokens(
      reserveInputTokens,
      reserveOutputTokens,
    );
    const normalReserve = limits.useFinalOutputReserve
      ? 0
      : (limits.finalOutputReserveTokens ?? 0);
    const remaining = remainingBudgetTokens(
      tokenBudget - normalReserve,
      existing,
    );
    if (remaining < reserveTotal)
      throw new UsagePolicyError('AI_BUDGET_EXCEEDED', 'AI budget exceeded');

    const record: AttemptRecord = {
      attemptId: input.attemptId,
      orgId: claim.orgId,
      runId: claim.runId,
      stepId: claim.stepId,
      ordinal: stepAttempts.length + 1,
      modelId: modelInput.model,
      estimatorVersion: String(estimate.version),
      estimatedInputTokens: estimate.inputTokens,
      reservedInputTokens: reserveInputTokens,
      reservedOutputTokens: reserveOutputTokens,
      generationId: null,
      provider: null,
      reportedInputTokens: null,
      reportedOutputTokens: null,
      cachedInputTokens: null,
      reasoningOutputTokens: null,
      costUsd: null,
      active: true,
      outcome: null,
      createdAt: new Date(),
      settledAt: null,
    };
    await this.repositories.attempts.insert(tx, claim, record);
    const effort = config.resolvedEffort ?? profileSnapshot.resolvedEffort;
    const instructionVersion = config.instructionVersion;
    await this.usageEvents.reserve(tx, claim, record, {
      profileId: run.profileId,
      requestedProvider: modelInput.provider,
      resolvedEffort:
        typeof effort === 'string' &&
        ['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)
          ? effort
          : null,
      instructionVersion:
        typeof instructionVersion === 'string' ? instructionVersion : null,
    });
    return record;
  }

  async metadata(
    tx: TenantSession,
    claim: StepClaim,
    input: { attemptId: string; generationId: string; provider?: string },
  ): Promise<void> {
    const updated = await this.repositories.attempts.updateMetadata(
      tx,
      claim,
      input,
    );
    try {
      await this.usageEvents.metadata(tx, input.attemptId, input);
    } catch (error) {
      if (updated) throw error;
      throw new UsagePolicyError('AI_INTERNAL', 'AI metadata rejected');
    }
  }

  async settle(
    tx: TenantSession,
    claim: StepClaim,
    input: {
      attemptId: string;
      outcome: AttemptOutcome;
      usage?: Partial<ReportedUsage>;
      costUsd?: string;
    },
  ): Promise<{ budgetExceeded: boolean }> {
    if (!(await this.repositories.steps.lockClaim(tx, claim)))
      throw new UsageClaimLostError();
    const run = await this.repositories.runs.find(tx, claim.runId);
    if (!run) throw new UsagePolicyError('AI_INTERNAL', 'AI run unavailable');
    const tokenBudget = run.inputBudgetTokens + run.outputBudgetTokens;
    const attempts = await this.repositories.attempts.list(tx, claim.runId);
    const prior = attempts.find((entry) => entry.attemptId === input.attemptId);
    if (
      !prior ||
      prior.stepId !== claim.stepId ||
      !prior.active ||
      prior.outcome !== null
    )
      throw new UsagePolicyError('AI_INTERNAL', 'AI settlement unavailable');
    const settled: AttemptRecord = {
      ...prior,
      active: false,
      outcome: input.outcome,
      settledAt: new Date(),
      reportedInputTokens: input.usage?.inputTokens ?? null,
      reportedOutputTokens: input.usage?.outputTokens ?? null,
      cachedInputTokens: input.usage?.cachedInputTokens ?? null,
      reasoningOutputTokens: input.usage?.reasoningOutputTokens ?? null,
      costUsd: input.costUsd ?? null,
    };
    const projected = attempts.map((attempt) =>
      attempt.attemptId === input.attemptId ? settled : attempt,
    );
    const budgetExceeded =
      projected.some(isOverReservation) ||
      remainingBudgetTokens(tokenBudget, projected) < 0;
    const updated = await this.repositories.attempts.settle(tx, claim, input);
    if (!updated) {
      if (!(await this.repositories.steps.lockClaim(tx, claim)))
        throw new UsageClaimLostError();
      throw new UsagePolicyError('AI_INTERNAL', 'AI settlement rejected');
    }
    await this.usageEvents.settle(tx, input.attemptId, {
      outcome: input.outcome,
      ...(input.usage?.inputTokens !== undefined
        ? { inputTokens: input.usage.inputTokens }
        : {}),
      ...(input.usage?.outputTokens !== undefined
        ? { outputTokens: input.usage.outputTokens }
        : {}),
      ...(input.usage?.cachedInputTokens !== undefined
        ? { cachedInputTokens: input.usage.cachedInputTokens }
        : {}),
      ...(input.usage?.reasoningOutputTokens !== undefined
        ? { reasoningOutputTokens: input.usage.reasoningOutputTokens }
        : {}),
      ...(input.costUsd !== undefined ? { costUsd: input.costUsd } : {}),
    });
    return { budgetExceeded };
  }

  async markUnknown(tx: TenantSession, attemptId: string): Promise<void> {
    await this.usageEvents.markUnknown(tx, attemptId);
  }

  settleDetached(
    tx: TenantSession,
    attemptId: string,
    input: UsageEventSettlement,
  ): Promise<'recorded' | 'duplicate'> {
    return this.usageEvents.settle(tx, attemptId, input);
  }

  async remaining(tx: TenantSession, runId: string): Promise<number> {
    const run = await this.repositories.runs.find(tx, runId);
    if (!run) throw new UsagePolicyError('AI_INTERNAL', 'AI run unavailable');
    const tokenBudget = run.inputBudgetTokens + run.outputBudgetTokens;
    const attempts = await this.repositories.attempts.list(tx, runId);
    return remainingBudgetTokens(tokenBudget, attempts);
  }
}
