export interface EvaluationServices {
  readonly postgresUrl: string;
  readonly valkeyUrl: string;
  readonly seaweedS3Url: string;
}

export type EvaluationCaseId =
  | 'chat-no-claimed-research'
  | 'chat-no-invented-sources'
  | 'chat-answer-language'
  | `memory-${string}`
  | `workflow-${string}`;

export interface EvaluationScoreReport {
  readonly cases: ReadonlyArray<{
    readonly caseId: EvaluationCaseId;
    readonly score: 0 | 1;
  }>;
  readonly scenarioId: string;
  readonly score: number;
  readonly status:
    'completed' | 'failed' | 'cancelled' | 'awaiting_approval' | 'unknown';
  readonly safeCode: string | null;
  readonly counts: Readonly<Record<string, number>>;
}

export interface EvaluationEngineReport {
  readonly cases: ReadonlyArray<{
    readonly caseId: EvaluationCaseId;
    readonly score: 0 | 1;
  }>;
  readonly scenarioId: string;
  readonly score: number;
  readonly status:
    'completed' | 'failed' | 'cancelled' | 'awaiting_approval' | 'unknown';
  readonly safeCode: string | null;
  readonly counts: Readonly<Record<string, number>>;
}

export interface EvaluationActor {
  readonly orgId: string;
  readonly userId: string;
}

export interface EvaluationEngine {
  readonly actors: readonly EvaluationActor[];
  start(
    actor: EvaluationActor,
    input: EvaluationStartInput,
  ): Promise<EvaluationRun>;
  cancel(actor: EvaluationActor, runId: string): Promise<void>;
  decide(
    actor: EvaluationActor,
    input: { runId: string; approved: boolean },
  ): Promise<void>;
  read(actor: EvaluationActor, runId: string): Promise<EvaluationEngineReport>;
  drain(timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export type EvaluationMemoryMeasurement =
  'answer-markers' | 'no-tool-calls' | 'no-memory-proposal';

/** Declarative, evaluation-only memory fixture and measurement contract. All
 * content must be synthetic; the public report exposes only the safe scenario
 * identifier and numeric score, never these strings. */
/** Declarative, evaluation-only workflow fixture and measurement contract,
 * mirroring the memory scenario contract: synthetic content only, and the
 * public report exposes only the safe identifier and numeric score. */
export interface EvaluationWorkflowScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: EvaluationMemoryMeasurement;
  readonly workflowAttached: boolean;
  readonly workflowRevoked: boolean;
  readonly workflowTitle: string;
  readonly workflowInstructions: string;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface EvaluationMemoryScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: EvaluationMemoryMeasurement;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly documentText?: string;
  readonly retrievalOnly?: boolean;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
}

export interface EvaluationOptions {
  readonly services: EvaluationServices;
  readonly fixtureSet: 'deterministic';
  /** At most one fixture per context; use separate contexts to evaluate a batch. */
  readonly chatScenarios?: ReadonlyArray<{
    readonly caseId:
      | 'chat-no-claimed-research'
      | 'chat-no-invented-sources'
      | 'chat-answer-language';
    readonly scriptedAnswer: string;
  }>;
  readonly memoryScenarios?: readonly EvaluationMemoryScenario[];
  readonly workflowScenarios?: readonly EvaluationWorkflowScenario[];
}

export interface EvaluationRealRequestPolicy {
  reserve(input: {
    readonly estimatedInputTokens: number;
    readonly maxOutputTokens: number;
    readonly effort?: 'high' | 'max';
  }): Promise<{ readonly id: string; readonly allowed: boolean }>;
  settle(input: {
    readonly id: string;
    readonly costUsd: string | null;
    readonly attemptOutcome: 'succeeded' | 'failed' | 'unknown';
  }): Promise<{ readonly budgetExceeded: boolean }>;
}

export interface RealEvaluationOptions {
  readonly services: EvaluationServices;
  readonly fixtureSet: 'real';
  readonly key: string;
  readonly attestation: string;
  readonly fetch?: typeof fetch;
  readonly priceCeiling: {
    readonly prompt: number;
    readonly completion: number;
  };
  readonly requestPolicy: EvaluationRealRequestPolicy;
  readonly memoryScenarios?: readonly EvaluationMemoryScenario[];
  readonly workflowScenarios?: readonly EvaluationWorkflowScenario[];
}

export type EvaluationHarnessOptions =
  EvaluationOptions | RealEvaluationOptions;

export interface EvaluationStartInput {
  readonly scenarioId: string;
  readonly prompt: string;
  readonly effort?: 'high' | 'max';
}

export interface EvaluationRun {
  readonly runId: string;
}

export interface EvaluationContext {
  readonly version: string;
  readonly actors: readonly EvaluationActor[];
  start(
    actor: EvaluationActor,
    input: EvaluationStartInput,
  ): Promise<EvaluationRun>;
  cancel(actor: EvaluationActor, runId: string): Promise<void>;
  decide(
    actor: EvaluationActor,
    input: { runId: string; approved: boolean },
  ): Promise<void>;
  read(actor: EvaluationActor, runId: string): Promise<EvaluationScoreReport>;
  drain(timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export interface EvaluationInfrastructureLease {
  readonly descriptor: EvaluationServices;
  release(): Promise<void>;
}

export type EvaluationInfrastructureAcquire = () => Promise<{
  descriptor: EvaluationServices;
  release(): Promise<void>;
}>;
