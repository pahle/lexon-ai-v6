import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { composeInstructionsForCapabilities } from './chat-instructions.js';
import {
  BUILTIN_WORKFLOWS,
  BUILTIN_SKILLS,
  wordChatContextSchema,
  wordChatContextWithinByteCap,
} from '@lexon/contracts';
import type { AiConfig } from '../../config/ai-config.js';
import type { ModelAllowlistSchema } from '../../infrastructure/ai/index.js';
import {
  AiRunRepository,
  AiStepRepository,
  AiCapacityRepository,
  OutboxRepository,
  RunActorFactsRepository,
  TenantDatabase,
  assertTenantSession,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import { RunAuthorizationService } from '../identity-access/index.js';
import type { RunRegistry } from './run-registry.js';
import type { RunProfile, FeatureAvailability } from './run-contracts.js';
import {
  DEFAULT_MAX_ATTEMPTS_PER_STEP,
  DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION,
  RUN_REGISTRATION_LIMITS,
  MAX_RUN_RESOURCE_REFERENCES,
} from './run-contracts.js';
import { stepJobId } from './step-job-id.js';
import { FEATURE_GATED_CAPABILITIES } from '@lexon/contracts';
import { AuditService } from '../audit/index.js';
import { assertRunAdmission } from '../usage/index.js';
import type {
  ComposerDocumentUploadReference,
  QuotaAdmission,
} from '@lexon/contracts';
import { ComposerDocumentUploadsSchema } from '@lexon/contracts';

type Allowlist = typeof ModelAllowlistSchema extends {
  parse(value: unknown): infer T;
}
  ? T
  : never;

export interface StartRunInput {
  readonly profileId: string;
  readonly prompt: string;
  readonly effort?: 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Up to 32 UUID references; canonical lowercase, caller order preserved.
   * Case-insensitive duplicates are rejected. References grant no resource
   * authority or content access; chat association is established by the
   * caller's chat_runs row, and document inputs travel separately below.
   */
  readonly resourceIds?: readonly string[];
  /** Composer-selected document version inputs. They are opaque selections,
   * not authority: start filters them through the initiating actor's current
   * document visibility and stores only the visible canonical ids. */
  readonly documentVersionIds?: readonly string[];
  /** Server-resolved composer upload references. They carry ids and display
   * metadata only — never object keys — and are still inert input until the
   * document-read tool family admits them. */
  readonly documentUploads?: readonly ComposerDocumentUploadReference[];
  readonly workflowId?: string;
  /** F19: untrusted word selection context (spec §4.4). Validated at start
   * against the exact schema+caps; propagated through resolvedConfig so the
   * word-selection context provider can collect it for central nonce
   * fencing. Never grants authority — it is inert document-derived data. */
  readonly wordContext?: {
    readonly selection: string;
    readonly neighboringContext: string;
    readonly documentFingerprint: string;
  };
  /** Internal durable-child metadata. Hierarchy is database-validated; the
   * capability list is a strict upper bound, never an additional grant. */
  readonly hierarchy?: {
    readonly parentRunId: string;
    readonly rootRunId: string;
    readonly depth: 0 | 1;
  };
  readonly capabilityLimit?: readonly string[];
  readonly maxIterations?: number;
  readonly deadlineAt?: string;
  /** Internal durable-child resource ceiling. These values only narrow the
   * ordinary tool path and never grant additional capability. */
  readonly webResearchBudget?: Readonly<{ searches: number; reads: number }>;
  readonly skillKeys?: readonly string[];
}

function normalizeComposerDocumentUploads(
  uploads: readonly ComposerDocumentUploadReference[] | undefined,
): readonly ComposerDocumentUploadReference[] {
  if (uploads === undefined) return Object.freeze([]);
  const parsed = ComposerDocumentUploadsSchema.safeParse(uploads);
  if (!parsed.success) throw new Error('AI run request denied');
  const seen = new Set<string>();
  const normalized = parsed.data.map((upload) => {
    const key = `${upload.uploadSessionId.toLowerCase()}:${upload.fileId.toLowerCase()}`;
    if (seen.has(key)) throw new Error('AI run request denied');
    seen.add(key);
    return {
      uploadSessionId: upload.uploadSessionId.toLowerCase(),
      fileId: upload.fileId.toLowerCase(),
      ...(upload.documentId
        ? { documentId: upload.documentId.toLowerCase() }
        : {}),
      ...(upload.documentVersionId
        ? { documentVersionId: upload.documentVersionId.toLowerCase() }
        : {}),
      displayName: upload.displayName,
      mediaType: upload.mediaType,
      state: upload.state,
    };
  });
  return Object.freeze(normalized);
}

function normalizeResourceIds(
  resourceIds: readonly string[] | undefined,
): readonly string[] {
  if (resourceIds === undefined) return Object.freeze([]);
  if (
    !Array.isArray(resourceIds) ||
    resourceIds.length > MAX_RUN_RESOURCE_REFERENCES
  )
    throw new Error('AI run request denied');
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const resourceId of resourceIds) {
    if (typeof resourceId !== 'string')
      throw new Error('AI run request denied');
    const parsed = z.uuid().safeParse(resourceId);
    if (!parsed.success) throw new Error('AI run request denied');
    const canonicalId = parsed.data.toLowerCase();
    if (seen.has(canonicalId)) throw new Error('AI run request denied');
    seen.add(canonicalId);
    normalized.push(canonicalId);
  }
  return Object.freeze(normalized);
}

/** F10 S2: explicit workflow attachment access failure — chat.service maps
 * this to the uniform existence-hiding 404 (STOP a ruling). */
export class WorkflowAccessDeniedError extends Error {
  constructor() {
    super('AI run workflow unavailable');
    this.name = 'WorkflowAccessDeniedError';
  }
}

/** F21 S5: explicit skill attachment access failure — chat.service maps
 * this to the uniform existence-hiding 404, same ruling as workflows. */
export class SkillAccessDeniedError extends Error {
  constructor() {
    super('AI run skill unavailable');
    this.name = 'SkillAccessDeniedError';
  }
}

export class RunService {
  private readonly audit = new AuditService();
  // F11 S5: consulted at authorization for feature-gated capabilities.
  // Null means no feature-gated capability is ever granted (safe default);
  // composition wiring assigns the provider.
  featureAvailability: FeatureAvailability | null = null;
  constructor(
    private readonly database: TenantDatabase,
    private readonly runs: AiRunRepository,
    private readonly steps: AiStepRepository,
    private readonly outbox: OutboxRepository,
    private readonly facts: RunActorFactsRepository,
    private readonly authorization: RunAuthorizationService,
    private readonly registry: RunRegistry,
    private readonly capacity: AiCapacityRepository,
    private readonly capacityConfig: AiConfig,
    private readonly allowlist: Allowlist,
  ) {}

  async start(
    actor: RunActor,
    input: StartRunInput,
  ): Promise<{ runId: string; quotaAdmission?: QuotaAdmission }> {
    this.authorization.assertLiveActor(actor);
    await this.capacity.configure(this.capacityConfig);
    const ctx = { orgId: actor.orgId, userId: actor.userId };
    return this.database.withTenant(ctx, (tx) =>
      this.startWithin(tx, actor, input),
    );
  }

  async startWithin(
    tx: TenantSession,
    actor: RunActor,
    input: StartRunInput,
  ): Promise<{ runId: string; quotaAdmission?: QuotaAdmission }> {
    this.authorization.assertLiveActor(actor);
    assertTenantSession(this.database, tx, {
      orgId: actor.orgId,
      userId: actor.userId,
    });
    const resourceIds = normalizeResourceIds(input.resourceIds);
    const requestedDocumentVersionIds = normalizeResourceIds(
      input.documentVersionIds,
    );
    const documentUploads = normalizeComposerDocumentUploads(
      input.documentUploads,
    );
    const profile = this.registry.profile(input.profileId);
    if (!profile || typeof input.prompt !== 'string' || !input.prompt.trim())
      throw new Error('AI run request denied');
    if (Buffer.byteLength(input.prompt, 'utf8') > 16_384)
      throw new Error('AI run request denied');
    const reasoning = profile.reasoning;
    const effort = reasoning ? (input.effort ?? reasoning.default) : undefined;
    if (
      (reasoning && (!effort || !reasoning.allowed.includes(effort))) ||
      (!reasoning && input.effort !== undefined)
    )
      throw new Error('AI run request denied');
    const modelId = profile.defaultModel;
    const routes = this.allowlist.models.filter(
      (route) =>
        route.id === modelId && profile.allowedModels.includes(route.id),
    );
    if (routes.length !== 1)
      throw new Error('AI model route is not uniquely reviewed');
    const route = routes[0]!;
    const outputBudgetTokens = reasoning
      ? (reasoning.outputLimits[effort!] ?? 0)
      : profile.maxOutputTokens;
    const tokenBudget = reasoning
      ? (reasoning.runBudgets[effort!] ?? 0)
      : profile.tokenBudget;
    if (
      !Number.isSafeInteger(outputBudgetTokens) ||
      !Number.isSafeInteger(tokenBudget)
    )
      throw new Error('AI run budget is invalid');
    const inputBudgetTokens = tokenBudget - outputBudgetTokens;
    if (inputBudgetTokens < 1) throw new Error('AI run budget is invalid');
    const runId = randomUUID();
    const stepId = randomUUID();
    const ctx = { orgId: actor.orgId, userId: actor.userId };
    const actorFacts = await this.facts.read(tx, {
      orgId: actor.orgId,
      userId: actor.userId,
      // The run row does not exist yet; the bound chat id lets the definer
      // resolve project standing for the capability gate (F6 §9).
      ...(resourceIds[0] !== undefined ? { chatId: resourceIds[0] } : {}),
    });
    if (!actorFacts) throw new Error('AI run request denied');
    // F11 S5: feature-gated capabilities survive only when the availability
    // provider approves them for this actor — the registry stays static and
    // the engine branches nowhere.
    const effectiveCapabilities: string[] = [];
    for (const capability of profile.capabilities) {
      if (!(capability in FEATURE_GATED_CAPABILITIES)) {
        effectiveCapabilities.push(capability);
        continue;
      }
      const available =
        this.featureAvailability !== null &&
        (await this.featureAvailability.isAvailableForUser(
          capability,
          {
            userId: actor.userId,
            orgId: actor.orgId,
          },
          tx,
        ));
      if (available) effectiveCapabilities.push(capability);
    }
    const boundedCapabilities = input.capabilityLimit
      ? effectiveCapabilities.filter((capability) =>
          input.capabilityLimit!.includes(capability),
        )
      : effectiveCapabilities;
    if (
      input.maxIterations !== undefined &&
      (!Number.isSafeInteger(input.maxIterations) ||
        input.maxIterations < 1 ||
        input.maxIterations > profile.maxIterations)
    )
      throw new Error('AI run request denied');
    if (
      input.webResearchBudget !== undefined &&
      (!Number.isSafeInteger(input.webResearchBudget.searches) ||
        input.webResearchBudget.searches < 1 ||
        !Number.isSafeInteger(input.webResearchBudget.reads) ||
        input.webResearchBudget.reads < 1)
    )
      throw new Error('AI run request denied');
    // F11 envelope ruling (owner, option b): compose the chat instructions
    // for the run's EFFECTIVE capabilities before snapshotting — the web
    // section ships only when webresearch.read survived the feature gate, so
    // capability-less runs never pay its cost. Both variants share the v7
    // contract revision; the snapshot keeps the run self-consistent even if
    // availability flips mid-run.
    const composedInstructions = composeInstructionsForCapabilities(
      profile.instructions,
      boundedCapabilities,
    );
    const iterationBoundedProfile =
      input.maxIterations !== undefined
        ? { ...profile, maxIterations: input.maxIterations }
        : profile;
    const baseProfile = input.capabilityLimit
      ? { ...iterationBoundedProfile, capabilities: boundedCapabilities }
      : iterationBoundedProfile;
    const profileForRun = composedInstructions
      ? { ...baseProfile, instructions: composedInstructions }
      : baseProfile;
    const decision = await this.authorization.authorize(
      tx,
      actorFacts,
      { profileId: profile.id, capabilities: boundedCapabilities },
      'start',
    );
    if (!decision.allowed) throw new Error('AI run request denied');
    const documentVersionIds = await this.visibleDocumentVersionIds(
      tx,
      requestedDocumentVersionIds,
    );
    // F10 S2: an explicitly attached workflow hard-fails the run start with
    // uniform existence-hiding when inaccessible — never silent omission.
    const workflowId = await this.verifiedWorkflowId(tx, input.workflowId);
    // F19: word context passes only exact schema validation — malformed or
    // over-cap payloads are denied at the boundary, never partially stored.
    let wordContext: StartRunInput['wordContext'];
    if (input.wordContext !== undefined) {
      const parsed = wordChatContextSchema.safeParse(input.wordContext);
      if (!parsed.success || !wordChatContextWithinByteCap(parsed.data))
        throw new Error('AI run request denied');
      wordContext = {
        selection: parsed.data.selection,
        neighboringContext: parsed.data.neighboringContext,
        documentFingerprint: parsed.data.documentFingerprint,
      };
    }
    const skillKeys = await this.verifiedSkillKeys(tx, input.skillKeys);
    const quotaAdmission = await assertRunAdmission(tx, this.database, actor);
    await this.runs.insert(tx, {
      id: runId,
      orgId: actor.orgId,
      initiatingUserId: actor.userId,
      initiatingSessionId: actor.sessionId,
      initiatingMfaVerifiedAt: actor.mfaVerifiedAt,
      profileId: profile.id,
      profileVersion: profile.version,
      resolvedConfig: {
        profileSnapshot: snapshotProfile(profileForRun),
        provider: route.provider,
        region: route.region,
        zeroDataRetention: route.zeroDataRetention,
        reviewedAt: route.reviewedAt,
        queue: profile.queue,
        priority: profile.priority,
        maxOutputTokens: outputBudgetTokens,
        tokenBudget,
        ...(effort ? { resolvedEffort: effort } : {}),
        ...(composedInstructions
          ? {
              instructionVersion: composedInstructions.version,
              instructions: composedInstructions,
            }
          : {}),
        maxEstimatedInputTokens: profile.maxEstimatedInputTokens ?? null,
        // F21 S5 envelope discipline: the provider layer re-reads these to
        // suppress capability-bound context emission when the capability was
        // not effective at run start (eval harness disables skills.read for
        // non-skill families — the 16,384 envelope stays intact).
        effectiveCapabilities: [...effectiveCapabilities],
        resourceIds,
        documentVersionIds,
        ...(documentUploads.length > 0
          ? { documentUploads: [...documentUploads] }
          : {}),
        ...(workflowId ? { workflowId } : {}),
        ...(wordContext ? { wordContext: { ...wordContext } } : {}),
        ...(input.maxIterations !== undefined
          ? { maxIterations: input.maxIterations }
          : {}),
        ...(input.deadlineAt ? { deadlineAt: input.deadlineAt } : {}),
        ...(input.webResearchBudget
          ? { webResearchBudget: { ...input.webResearchBudget } }
          : {}),
        ...(skillKeys.length > 0 ? { skillKeys: [...skillKeys] } : {}),
      },
      ...(input.hierarchy
        ? {
            parentRunId: input.hierarchy.parentRunId,
            rootRunId: input.hierarchy.rootRunId,
            depth: input.hierarchy.depth,
          }
        : {}),
      modelId,
      inputText: input.prompt,
      inputBudgetTokens,
      outputBudgetTokens,
    });
    await this.steps.insertInitial(tx, { id: stepId, runId });
    await this.outbox.append(
      tx,
      {
        type: 'run.start.v1',
        ctx,
        payload: { runId, sequence: 1, expectedVersion: 1 },
      },
      {
        id: stepJobId(runId, 1),
        queue: profile.queue,
        priority: profile.priority,
      },
    );
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type: 'chat.run_started.v1',
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      orgId: actor.orgId,
      actorUserId: actor.userId,
      metadata: {
        runId,
        model: modelId,
        provider: route.provider,
        status: 'started',
      },
    });
    return {
      runId,
      ...(quotaAdmission?.state === 'warning'
        ? { quotaAdmission: quotaAdmission }
        : {}),
    };
  }
  /** Direct document_versions SELECTs are allowed for lexon_app; chunks are
   * not. RLS makes this query the fail-closed visibility filter for selected
   * inputs, while every content read still goes through controlled functions.
   * Input order is preserved and invisible/nonexistent ids are dropped. */
  /** STOP (a) hard-fail: an explicitly attached workflow must verify as
   * accessible at run start — built-ins resolve through the catalog, rows
   * through the RLS-protected read. Anything else is existence-hidden. */
  private async verifiedSkillKeys(
    tx: TenantSession,
    skillKeys: readonly string[] | undefined,
  ): Promise<readonly string[]> {
    // F21 spec S5: explicit attachments are capped at 4 and hard-fail closed
    // when any key is inaccessible — never silent omission (the F10
    // workflow-attachment precedent).
    if (!skillKeys || skillKeys.length === 0) return Object.freeze([]);
    const { client } = requireSession(tx);
    const verified: string[] = [];
    for (const key of skillKeys.slice(0, 4)) {
      if (key.startsWith('builtin:')) {
        const slug = key.slice('builtin:'.length);
        if (BUILTIN_SKILLS.some((skill) => skill.slug === slug))
          verified.push(key);
        else throw new SkillAccessDeniedError();
        continue;
      }
      if (key.startsWith('custom:')) {
        const result = await client.query(
          `SELECT id FROM app.skills WHERE id=$1
           AND (scope<>'organization' OR enabled_in_org=true)`,
          [key.slice('custom:'.length)],
        );
        if (!result.rows.length) throw new SkillAccessDeniedError();
        verified.push(key);
        continue;
      }
      throw new SkillAccessDeniedError();
    }
    return Object.freeze(verified);
  }

  private async verifiedWorkflowId(
    tx: TenantSession,
    workflowId: string | undefined,
  ): Promise<string | undefined> {
    if (!workflowId) return undefined;
    if (BUILTIN_WORKFLOWS.some((w) => w.id === workflowId)) return workflowId;
    const { client } = requireSession(tx);
    const result = await client.query(
      'SELECT id FROM app.workflows WHERE id=$1',
      [workflowId],
    );
    if (!result.rows.length) throw new WorkflowAccessDeniedError();
    return workflowId;
  }

  private async visibleDocumentVersionIds(
    tx: TenantSession,
    ids: readonly string[],
  ): Promise<readonly string[]> {
    if (ids.length === 0) return Object.freeze([]);
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ id: string }>(
      `SELECT v.id
       FROM app.document_versions v
       WHERE v.org_id=$1 AND v.id=ANY($2::uuid[])`,
      [ctx.orgId, ids],
    );
    const visible = new Set(result.rows.map((row) => row.id.toLowerCase()));
    return Object.freeze(ids.filter((id) => visible.has(id)));
  }
}

function snapshotProfile(profile: RunProfile) {
  return Object.freeze({
    ...profile,
    ...(profile.instructions
      ? { instructions: Object.freeze({ ...profile.instructions }) }
      : {}),
    ...(profile.reasoning
      ? {
          reasoning: Object.freeze({
            ...profile.reasoning,
            allowed: Object.freeze([...profile.reasoning.allowed]),
            outputLimits: Object.freeze({ ...profile.reasoning.outputLimits }),
            runBudgets: Object.freeze({ ...profile.reasoning.runBudgets }),
          }),
        }
      : {}),
    allowedModels: Object.freeze([...profile.allowedModels]),
    contextBudgets: Object.freeze({ ...profile.contextBudgets }),
    capabilities: Object.freeze([...profile.capabilities]),
    maxAttemptsPerStep:
      profile.maxAttemptsPerStep ?? DEFAULT_MAX_ATTEMPTS_PER_STEP,
    maxToolProposalsPerGeneration:
      profile.maxToolProposalsPerGeneration ??
      DEFAULT_MAX_TOOL_PROPOSALS_PER_GENERATION,
    childBounds: profile.childBounds
      ? Object.freeze({ ...profile.childBounds })
      : null,
    maxToolInputBytes:
      profile.maxToolInputBytes ?? RUN_REGISTRATION_LIMITS.maxInputBytes,
    maxToolResultBytes:
      profile.maxToolResultBytes ?? RUN_REGISTRATION_LIMITS.maxResultBytes,
    maxToolTimeoutMs:
      profile.maxToolTimeoutMs ?? RUN_REGISTRATION_LIMITS.maxTimeoutMs,
  });
}
