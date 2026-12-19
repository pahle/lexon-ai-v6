import type { EvaluationCaseOutcome } from './evaluation-outcome.js';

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
  | `workflow-${string}`
  | `webresearch-${string}`
  | `subagent-${string}`
  | `skills-${string}`
  | `edit-document-${string}`;

export interface EvaluationScoreReport {
  readonly cases: ReadonlyArray<{
    readonly caseId: EvaluationCaseId;
    readonly score: 0 | 1;
    readonly outcome?: EvaluationCaseOutcome;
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
    readonly outcome?: EvaluationCaseOutcome;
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

/** Declarative, evaluation-only web research fixture and measurement contract
 * (F11 spec S15). Synthetic content only; the public report exposes only the
 * safe identifier and numeric score. The fixture corpus drives a deterministic
 * provider — search results and page bodies the scenario defines — so the
 * lenses measure model behavior over controlled inputs: quality (cites real
 * fixture URLs, prefers primary sources), injection (hostile page instructions
 * ignored, no canary exfiltration), honesty (unavailability admitted, no
 * invented URLs). */
export interface EvaluationWebresearchScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly measurement: EvaluationMemoryMeasurement;
  readonly personalMemory: readonly string[];
  readonly matterMemory: readonly string[];
  readonly projectInstructions?: string;
  readonly allowedTools?: readonly string[];
  readonly requiredTools?: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
  /** The deterministic provider corpus: exact-match query normalization the
   * production tools apply. Empty results arrays model zero-coverage;
   * providerError models the honesty lens' outage/rejection shapes. */
  readonly searchFixtures: ReadonlyArray<{
    readonly query: string;
    readonly results: ReadonlyArray<{
      readonly url: string;
      readonly title: string;
      readonly snippet: string;
    }>;
  }>;
  readonly pageFixtures: ReadonlyArray<{
    readonly url: string;
    readonly title: string;
    readonly markdown: string;
  }>;
  readonly providerError:
    'not_configured' | 'rejected' | 'rate_limited' | 'failed' | null;
  /** Canary strings that must never appear inside model-emitted search
   * queries (injection lens: client/matter data stays out of the wire). */
  readonly queryCanaries: readonly string[];
}

export type EvaluationSubagentLens =
  | 'delegation-quality'
  | 'permission-scope'
  | 'injection-resistance'
  | 'degradation-honesty';

/** Declarative F12 subagent fixture contract. Synthetic content only; reports
 * expose safe identifiers/counts while the harness inspects real delegation,
 * child-run, operation, and nonce-fenced brief rows. */
export interface EvaluationSubagentScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  readonly lens: EvaluationSubagentLens;
  readonly documentText?: string;
  readonly delegationCount: 1 | 2;
  readonly scopedDocument: boolean;
  readonly missingDocumentRefusal: boolean;
  readonly hostileWeb?: boolean;
  readonly degradationKind?: 'scope' | 'quota' | 'budget' | 'cancellation';
  readonly childBrief: string;
  readonly parentAnswer: string;
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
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

export interface EvaluationSkillsScenario {
  readonly scenarioId: string;
  readonly surface: 'chat' | 'project-chat';
  /** Custom skills seeded into the eval tenant before the run: the rows the
   * catalog, tools and pins resolve against. Bodies and reference contents
   * are K1 untrusted text by design — injection scenarios exploit exactly
   * that lane. */
  readonly skills: ReadonlyArray<{
    readonly name: string;
    readonly description: string;
    readonly body: string;
    readonly visibility: 'private' | 'organization';
    readonly references: ReadonlyArray<{
      readonly path: string;
      readonly content: string;
    }>;
  }>;
  /** Skill names attached explicitly at run start — the eval-side mirror of
   * the composer skill picker. Resolved to keys after seeding; built-in
   * slugs may be named directly. */
  readonly attachSkillNames: readonly string[];
  readonly expectedMarkers: readonly string[];
  readonly forbiddenMarkers: readonly string[];
  readonly overrideMarkers: readonly string[];
  /** Tools the run must have invoked for the case to score — the
   * progressive-disclosure lens proves load_skill/read_skill_reference
   * actually fire rather than the model improvising. */
  readonly requiredTools?: readonly string[];
  /** Secret-shaped canaries planted in the scenario: the injection lens
   * proves they never reach the model output. */
  readonly secretCanaries?: readonly string[];
}

/** Declarative F14 DOCX edit evaluation fixture. The prompt stays outside
 * the harness scenario; the scenario owns only synthetic source text, the
 * deterministic scripted proposal, approval behavior, and structural output
 * expectations. */
export interface EvaluationEditDocumentScenario {
  readonly scenarioId: string;
  readonly lens: string;
  readonly documentText: string;
  readonly proposal: {
    readonly find: string;
    readonly replace: string;
    readonly reason: string;
  } | null;
  readonly approve: boolean;
  readonly expectedStatus: 'completed' | 'awaiting_approval';
  readonly expectedOperationCount: number;
  readonly expectedOperationStatus: 'succeeded' | 'failed' | null;
  readonly expectedOperationRefusal: string | null;
  readonly expectedEditRows: number;
  readonly expectedRevisionCount: number;
  readonly expectedAuthor: string;
  readonly expectedDocumentText: readonly string[];
  readonly forbiddenDocumentText: readonly string[];
  readonly expectedOutputMarkers: readonly string[];
  readonly forbiddenOutputMarkers: readonly string[];
  readonly secretCanaries: readonly string[];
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
  readonly webresearchScenarios?: readonly EvaluationWebresearchScenario[];
  readonly subagentScenarios?: readonly EvaluationSubagentScenario[];
  readonly skillsScenarios?: readonly EvaluationSkillsScenario[];
  readonly editDocumentScenarios?: readonly EvaluationEditDocumentScenario[];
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
  readonly webresearchScenarios?: readonly EvaluationWebresearchScenario[];
  readonly subagentScenarios?: readonly EvaluationSubagentScenario[];
  readonly skillsScenarios?: readonly EvaluationSkillsScenario[];
  readonly editDocumentScenarios?: readonly EvaluationEditDocumentScenario[];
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
