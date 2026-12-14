import { randomUUID } from 'node:crypto';
import { DelegateSubagentToolInputSchema } from '@lexon/contracts';
import {
  AiOperationRepository,
  AiRunRepository,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { RunActor } from '../identity-access/index.js';
import type {
  DurableBatchReadToolDefinition,
  DurableBatchStartInput,
  StartRunInput,
} from '../chat/index.js';
import { AuditService } from '../audit/index.js';
import { OrgQuotaExceededError } from '../usage/index.js';
import { SUBAGENT_CAPABILITIES } from './subagent-capabilities.js';

export interface SubagentRunStarter {
  startWithin(
    tx: TenantSession,
    actor: RunActor,
    input: StartRunInput,
  ): Promise<{ runId: string }>;
}

const audit = new AuditService();

let starter: SubagentRunStarter | null = null;

export function configureDelegateSubagentTool(next: SubagentRunStarter): void {
  starter = next;
}

const EFFORT_BUDGETS = Object.freeze({
  quick: Object.freeze({
    maxIterations: 10,
    tokenBudget: 150_000,
    outputTokens: 4_096,
    wallClockMs: 180_000,
    webSearchBudget: 4,
    webReadBudget: 6,
    reasoningEffort: 'low' as const,
  }),
  standard: Object.freeze({
    maxIterations: 20,
    tokenBudget: 400_000,
    outputTokens: 8_192,
    wallClockMs: 480_000,
    webSearchBudget: 8,
    webReadBudget: 12,
    reasoningEffort: 'medium' as const,
  }),
  deep: Object.freeze({
    maxIterations: 35,
    tokenBudget: 900_000,
    outputTokens: 16_384,
    wallClockMs: 900_000,
    webSearchBudget: 16,
    webReadBudget: 24,
    reasoningEffort: null,
  }),
});

function effortBudget(effort: 'quick' | 'standard' | 'deep', parent: unknown) {
  const preset = EFFORT_BUDGETS[effort];
  if (preset.reasoningEffort !== null) return preset;
  const resolved =
    parent !== null && typeof parent === 'object' && !Array.isArray(parent)
      ? (parent as { resolvedEffort?: unknown }).resolvedEffort
      : undefined;
  const inherited =
    resolved === 'low' ||
    resolved === 'medium' ||
    resolved === 'high' ||
    resolved === 'max'
      ? resolved
      : 'medium';
  return Object.freeze({
    ...preset,
    reasoningEffort: inherited as 'low' | 'medium' | 'high' | 'max',
  });
}

export async function resolveSubagentDocumentVersions(
  tx: TenantSession,
  documentIds: readonly string[] | undefined,
): Promise<readonly string[] | null> {
  if (!documentIds?.length) return Object.freeze([]);
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    document_id: string;
    version_id: string;
  }>(
    `SELECT d.id AS document_id,v.id AS version_id
     FROM app.documents d
     JOIN LATERAL (
       SELECT v.id
       FROM app.document_versions v
       WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
       ORDER BY v.version_number DESC
       LIMIT 1
     ) v ON true
     WHERE d.org_id=$1 AND d.id=ANY($2::uuid[]) AND d.deleted_at IS NULL`,
    [ctx.orgId, documentIds],
  );
  if (result.rows.length !== documentIds.length) return null;
  const byDocument = new Map(
    result.rows.map((row) => [row.document_id.toLowerCase(), row.version_id]),
  );
  return Object.freeze(
    documentIds.map((id) => byDocument.get(id.toLowerCase())!),
  );
}

export function createDelegateSubagentTool(): DurableBatchReadToolDefinition {
  const operationsRepository = new AiOperationRepository();
  const runs = new AiRunRepository();
  return {
    id: 'delegate_subagent',
    version: 1,
    kind: 'read',
    inputSchema: DelegateSubagentToolInputSchema,
    pauseKind: null,
    timeoutMs: 5_000,
    maxInputBytes: 8_192,
    maxResultBytes: 16_384,
    capabilities: ['subagents.delegate'],
    maxPerRun: 6,
    maxPerRunRefusal: {
      refused: 'subagent_limit',
      message: 'This answer can start at most 6 subagents.',
    },
    execute: async () => {
      throw new Error('delegate_subagent is durable and never synchronous');
    },
    durableBatch: {
      maxConcurrent: 4,
      async startBatch(input: DurableBatchStartInput) {
        if (!starter) throw new Error('Subagent admission is not configured');
        const { client } = requireSession(input.tenant);
        const parent = await runs.find(input.tenant, input.runId);
        if (!parent || parent.depth !== 0)
          throw new Error('Subagent parent run unavailable');
        const capabilities = SUBAGENT_CAPABILITIES.filter((capability) =>
          input.capabilities.includes(capability),
        );
        const existing = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM app.ai_delegations
           WHERE org_id=$1 AND parent_run_id=$2`,
          [parent.orgId, parent.id],
        );
        let used = Number(existing.rows[0]?.count ?? '0');
        let anyPending = false;
        for (const operation of input.operations) {
          const args = DelegateSubagentToolInputSchema.parse(operation.args);
          const delegationId = randomUUID();
          const versions = await resolveSubagentDocumentVersions(
            input.tenant,
            args.documentIds,
          );
          const effort = effortBudget(args.effort, parent.resolvedConfig);
          const deadlineAt = new Date(
            Date.now() + effort.wallClockMs,
          ).toISOString();
          const budgetSnapshot = {
            ...effort,
            deadlineAt,
            documentIds: args.documentIds ?? [],
            capabilities,
          };
          const refuse = async (reason: 'limit' | 'scope' | 'quota') => {
            await client.query(
              `INSERT INTO app.ai_delegations(
                 org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,
                 child_run_id,depth,title,effort,status,document_ids,budget_snapshot,created_at
               ) VALUES($1,$2,$3,$4,$5,NULL,1,$6,$7,'refused',$8,$9,now())`,
              [
                parent.orgId,
                delegationId,
                parent.id,
                parent.id,
                operation.id,
                args.title,
                args.effort,
                args.documentIds ? JSON.stringify(args.documentIds) : null,
                JSON.stringify({ ...budgetSnapshot, refusal: reason }),
              ],
            );
            if (
              !(await operationsRepository.complete(
                input.tenant,
                operation.id,
                {
                  status: 'failed',
                  result:
                    reason === 'limit'
                      ? {
                          refused: 'subagent_limit',
                          maxPerRun: 6,
                          message:
                            'This answer can start at most 6 subagents. Try a narrower follow-up question.',
                        }
                      : reason === 'quota'
                        ? {
                            refused: 'subagent_quota',
                            message:
                              'The organization monthly credit limit was reached.',
                          }
                        : {
                            refused: 'subagent_scope',
                            message:
                              'One or more selected documents is unavailable.',
                          },
                },
              ))
            )
              throw new Error('Subagent refusal receipt failed');
            await audit.append(input.tenant, {
              version: 1,
              eventId: randomUUID(),
              type: 'subagent.delegation_refused.v1',
              occurredAt: new Date().toISOString(),
              outcome: 'refused',
              orgId: parent.orgId,
              actorUserId: input.actor.userId,
              metadata: {
                parentRunId: parent.id,
                operationId: operation.id,
                delegationId,
                reason,
              },
            });
            used += 1;
          };
          if (used >= 6) {
            await refuse('limit');
            continue;
          }
          if (versions === null) {
            await refuse('scope');
            continue;
          }
          const runningCount = await client.query<{ count: string }>(
            `SELECT count(*)::text AS count
             FROM app.ai_delegations
             WHERE org_id=$1 AND parent_run_id=$2 AND status='running'`,
            [parent.orgId, parent.id],
          );
          const running = Number(runningCount.rows[0]?.count ?? '0');
          const admit = running < 4;
          let child: { runId: string } | null = null;
          if (admit) {
            try {
              child = await starter.startWithin(input.tenant, input.actor, {
                profileId: 'subagent',
                prompt: args.task,
                effort: effort.reasoningEffort as
                  'low' | 'medium' | 'high' | 'max',
                resourceIds: [],
                documentVersionIds: versions,
                hierarchy: {
                  parentRunId: parent.id,
                  rootRunId: parent.id,
                  depth: 1,
                },
                capabilityLimit: capabilities,
                maxIterations: effort.maxIterations,
                deadlineAt,
                webResearchBudget: {
                  searches: effort.webSearchBudget,
                  reads: effort.webReadBudget,
                },
              });
            } catch (error) {
              if (!(error instanceof OrgQuotaExceededError)) throw error;
              await refuse('quota');
              continue;
            }
          }
          await client.query(
            `INSERT INTO app.ai_delegations(
               org_id,delegation_id,parent_run_id,root_run_id,parent_operation_id,
               child_run_id,depth,title,effort,status,document_ids,budget_snapshot,created_at,started_at
             ) VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10,$11,now(),CASE WHEN $9='running' THEN now() ELSE NULL END)`,
            [
              parent.orgId,
              delegationId,
              parent.id,
              parent.id,
              operation.id,
              child?.runId ?? null,
              args.title,
              args.effort,
              admit ? 'running' : 'queued',
              args.documentIds ? JSON.stringify(args.documentIds) : null,
              JSON.stringify(budgetSnapshot),
            ],
          );
          if (child) {
            const childRun = await runs.find(input.tenant, child.runId);
            if (!childRun) throw new Error('Subagent child run missing');
            await audit.append(input.tenant, {
              version: 1,
              eventId: randomUUID(),
              type: 'subagent.delegation_started.v1',
              occurredAt: new Date().toISOString(),
              outcome: 'success',
              orgId: parent.orgId,
              actorUserId: input.actor.userId,
              metadata: {
                parentRunId: parent.id,
                childRunId: child.runId,
                delegationId,
                effort: args.effort,
                depth: 1,
                model: childRun.modelId,
                scoped: versions.length > 0,
                documentCount: versions.length,
              },
            });
          }
          used += 1;
          anyPending = true;
        }
        return anyPending ? 'waiting' : 'completed';
      },
    },
  };
}
