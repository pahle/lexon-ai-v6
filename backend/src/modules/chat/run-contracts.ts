import type { RunActor } from '../identity-access/index.js';
import type {
  OperationRecord,
  TenantSession,
} from '../../infrastructure/db/index.js';

export const DEFAULT_MAX_ATTEMPTS_PER_STEP = 2;
/** Hard cap on opaque run resource references; references grant no authority. */
export const MAX_RUN_RESOURCE_REFERENCES = 32;
export const DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION = 8;
export const MAX_TOOL_PROPOSALS_PER_GENERATION = 15;

export const RUN_REGISTRATION_LIMITS = Object.freeze({
  // F19: the word insertion tool's substitution schema (20 × 4,500 chars)
  // cannot honor 16 KiB even for a single maximum multibyte substitution;
  // the sanctioned envelope rises to the same 64 KiB byte budget the
  // word_chat payload caps already enforce. The ceiling remains a
  // contract-mistake guard for every other tool.
  maxInputBytes: 65_536,
  // F11 S4: the web research tools declare 15 s/20 s timeouts and 16/24 KiB
  // result caps by spec (network-bound reads need more than the F5-era 5 s
  // database-read envelope). The ceilings are contract-mistake guards, not
  // per-tool policy — they rise to the widest sanctioned envelope.
  maxResultBytes: 24_576,
  maxTimeoutMs: 20_000,
});

export interface RunHierarchy {
  readonly parentRunId: string | null;
  readonly rootRunId: string | null;
  readonly depth: 0 | 1;
}

export interface RunProfile {
  readonly id: string;
  readonly version: number;
  readonly allowedModels: readonly string[];
  readonly defaultModel: string;
  readonly queue: 'ai-interactive' | 'ai-batch';
  readonly priority: number;
  readonly maxIterations: number;
  readonly tokenBudget: number;
  readonly maxOutputTokens: number;
  readonly instructions?: Readonly<{
    readonly id: string;
    readonly version: string;
    readonly text: string;
  }>;
  readonly reasoning?: Readonly<{
    readonly allowed: readonly (
      'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    )[];
    readonly default: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    readonly outputLimits: Readonly<Record<string, number>>;
    readonly runBudgets: Readonly<Record<string, number>>;
  }>;
  readonly maxEstimatedInputTokens?: number;
  readonly maxAttemptsPerStep?: number;
  readonly maxToolProposalsPerGeneration?: number;
  readonly contextBudgets: Readonly<Record<string, number>>;
  readonly capabilities: readonly string[];
  readonly childBounds?: Readonly<{ maxDepth: number; tokenBudget: number }>;
  readonly maxToolInputBytes?: number;
  readonly maxToolResultBytes?: number;
  readonly maxToolTimeoutMs?: number;
}

export interface ContextPiece {
  readonly label: string;
  readonly text: string;
}

export interface ContextProvider {
  readonly id: string;
  readonly version: number;
  collect(args: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly budget: number;
  }): Promise<ContextPiece[]>;
}

export interface ToolExecutionContext {
  readonly actor: RunActor;
  readonly runId: string;
  readonly operationId: string;
  readonly signal: AbortSignal;
  /** Database-enforced hierarchy facts for the executing run. Depth-one
   * children use these to apply tree-wide resource budgets; ordinary runs
   * remain on their existing per-run path. */
  readonly hierarchy?: RunHierarchy;
  /** Optional narrower web-research ceilings snapshot into a child run. */
  readonly webResearchBudget?: Readonly<{ searches: number; reads: number }>;
  /** Present when the executor invokes a tool inside its step transaction.
   * Read tools use it for tenant-scoped controlled reads; transactional write
   * tools require it structurally at their narrower call signature. */
  readonly tenant?: TenantSession;
}

/** Resource-level validation for a schema-valid tool proposal. The hook runs
 * inside the step commit transaction before any operation row is persisted. */
export interface ToolProposalValidationContext {
  readonly actor: RunActor;
  readonly runId: string;
  readonly tenant: TenantSession;
}

export type ToolProposalValidationResult =
  | { readonly ok: true; readonly enrichedArgs?: unknown }
  | { readonly ok: false; readonly refusal: string };

interface ToolBase {
  readonly id: string;
  readonly version: number;
  readonly inputSchema: import('zod').ZodType;
  /**
   * Whether a proposal for this tool pauses the run awaiting an owner
   * decision, and which kind of pause it is (`requiresApproval` ≡
   * `pauseKind !== null`). Persisted operations take `kind` from it.
   */
  readonly pauseKind: 'approval' | 'question' | null;
  readonly timeoutMs: number;
  readonly maxInputBytes?: number;
  readonly maxResultBytes: number;
  readonly capabilities: readonly string[];
  /**
   * Optional contract-generic resource validation for a schema-valid proposal.
   * A refusal is stored as the tool result without creating a pause panel;
   * enrichment replaces the stored args before their hashes are computed.
   */
  readonly validateProposal?: (
    args: unknown,
    context: ToolProposalValidationContext,
  ) => Promise<ToolProposalValidationResult>;
  /**
   * Maximum accepted proposals for this tool per run, counted by tool name
   * across every step and including same-generation proposals.
   */
  readonly maxPerRun?: number;
  /** Optional typed refusal payload for `maxPerRun`; defaults to the
   * question limit shape that existed before durable batch tools. */
  readonly maxPerRunRefusal?: {
    readonly refused: string;
    readonly message?: string;
  };
}

export interface ReadToolDefinition extends ToolBase {
  readonly kind: 'read';
  execute(input: unknown, context: ToolExecutionContext): Promise<unknown>;
}

export interface DurableBatchStartInput {
  readonly actor: RunActor;
  readonly runId: string;
  readonly tenant: TenantSession;
  readonly operations: readonly OperationRecord[];
  /** The parent run's currently effective capabilities, recomputed by the
   * executor for this step. Durable child providers must only narrow them. */
  readonly capabilities: readonly string[];
}

export type DurableBatchStartOutcome = 'waiting' | 'completed';

/**
 * Read-tool extension for asynchronous work whose result is completed by a
 * durable external lane. The engine only starts the batch inside the short
 * step commit transaction; it never invokes `execute` for these operations.
 */
export interface DurableBatchReadToolDefinition extends ReadToolDefinition {
  readonly durableBatch: {
    readonly maxConcurrent: number;
    startBatch(
      input: DurableBatchStartInput,
    ): Promise<DurableBatchStartOutcome>;
  };
}

export interface TransactionalWriteToolDefinition extends ToolBase {
  readonly kind: 'write';
  readonly idempotency: { readonly mode: 'transactional' };
  execute(
    input: unknown,
    context: ToolExecutionContext & { readonly tenant: TenantSession },
  ): Promise<unknown>;
}

export interface IdempotencyKeyWriteToolDefinition extends ToolBase {
  readonly kind: 'write';
  readonly idempotency: { readonly mode: 'idempotency-key' };
  executeExternal(
    input: unknown,
    context: ToolExecutionContext,
  ): Promise<unknown>;
}

export interface ReconcileWriteToolDefinition extends ToolBase {
  readonly kind: 'write';
  readonly idempotency: { readonly mode: 'reconcile' };
  executeExternal(
    input: unknown,
    context: ToolExecutionContext,
  ): Promise<unknown>;
  reconcile(
    operationId: string,
    context: ToolExecutionContext,
  ): Promise<'committed' | 'not_committed' | 'unknown'>;
}

/**
 * A pause-only tool: the model proposes it, the run pauses awaiting the
 * owner, and the stored decision IS the result — it has no execute. The
 * single in-transaction decision is its once-semantics.
 */
export interface PauseToolDefinition extends ToolBase {
  readonly kind: 'pause';
  readonly interaction: 'approval' | 'question';
  readonly pauseKind: 'approval' | 'question';
  readonly idempotency: { readonly mode: 'transactional' };
}

export type ToolDefinition =
  | ReadToolDefinition
  | TransactionalWriteToolDefinition
  | IdempotencyKeyWriteToolDefinition
  | ReconcileWriteToolDefinition
  | PauseToolDefinition;

// F11 S5: feature-gated capabilities are filtered at run authorization by a
// FeatureAvailability provider — generic infrastructure, not webresearch
// branching. The provider answers per capability+actor; absence of a
// provider means feature-gated capabilities are never granted (safe default).
export interface FeatureAvailability {
  isAvailableForUser(
    capability: string,
    actorFacts: { readonly userId: string; readonly orgId: string },
    tx?: import('../../infrastructure/db/index.js').TenantSession,
  ): Promise<boolean>;
}

export interface EngineRegistrations {
  readonly profiles: readonly RunProfile[];
  readonly contexts: readonly ContextProvider[];
  readonly tools: readonly ToolDefinition[];
}
