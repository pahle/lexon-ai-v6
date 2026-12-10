import { randomUUID } from 'node:crypto';
import {
  MEMORY_ITEM_LIMIT,
  ProposeMemoryToolInputSchema,
  normalizeMemoryContent,
  type ProposeMemoryToolInput,
} from '@lexon/contracts';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import {
  matterMemoryWriteAllowed,
  memoryEnabled,
  memoryScopeKey,
  readMemoryRunAudience,
  userMemoryAudienceAllowed,
  type MemoryRunAudience,
} from './memory-audience.js';
import {
  MemoryRepository,
  type MemoryItemRecord,
  type MemoryScopeKey,
} from './memory.repository.js';

export type MemoryProposalRefusal =
  | 'memory_disabled'
  | 'memory_cap_reached'
  | 'memory_scope_unavailable'
  | 'memory_target_missing';

export type MemoryProposalApplyResult =
  | {
      readonly saved: true;
      readonly scope: 'user' | 'project';
      readonly operation: 'add' | 'update';
    }
  | {
      readonly saved: false;
      readonly scope: 'user' | 'project';
      readonly operation: 'add' | 'update';
      readonly refusal: MemoryProposalRefusal;
    };

function coreInput(rawInput: unknown): unknown {
  if (
    rawInput === null ||
    typeof rawInput !== 'object' ||
    Array.isArray(rawInput)
  )
    return rawInput;
  const value = rawInput as Record<string, unknown>;
  return {
    scope: value.scope,
    operation: value.operation,
    content: value.content,
    ...(value.targetItemId !== undefined
      ? { targetItemId: value.targetItemId }
      : {}),
    ...(value.reason !== undefined ? { reason: value.reason } : {}),
  };
}

type Evaluation =
  | {
      readonly ok: true;
      readonly key: MemoryScopeKey;
      readonly audience: MemoryRunAudience;
      readonly input: ProposeMemoryToolInput;
      readonly content: string;
      readonly target?: MemoryItemRecord;
    }
  | { readonly ok: false; readonly refusal: MemoryProposalRefusal };

function metadata(key: MemoryScopeKey, extra: Record<string, unknown>) {
  return key.scope === 'project'
    ? { scope: 'project', projectId: key.projectId, ...extra }
    : { scope: 'user', ...extra };
}

/** Transaction-scoped F9 proposal service. Unlike the API-facing
 * MemoryService it never opens its own transaction: validation and execution
 * run inside the caller's step transaction so authorization, cap, target
 * existence, write, operation result, and audit commit or roll back together. */
export class MemoryProposalService {
  private readonly audit = new AuditService();

  constructor(private readonly repository = new MemoryRepository()) {}

  async validateProposal(
    tx: TenantSession,
    runId: string,
    rawInput: unknown,
  ): Promise<
    | { readonly ok: true; readonly enrichedArgs: Record<string, unknown> }
    | { readonly ok: false; readonly refusal: MemoryProposalRefusal }
  > {
    const input = ProposeMemoryToolInputSchema.parse(coreInput(rawInput));
    const evaluation = await this.evaluate(tx, runId, input, {
      inspectTarget: input.operation === 'update',
    });
    if (!evaluation.ok) return evaluation;
    const normalizedInput = {
      ...input,
      content: evaluation.content,
      ...(evaluation.key.scope === 'project'
        ? { projectId: evaluation.key.projectId }
        : {}),
    };
    const scopeLabel =
      evaluation.input.scope === 'user'
        ? 'Personal memory'
        : `Matter memory: ${evaluation.audience.projectName ?? 'Untitled matter'}`;
    return {
      ok: true,
      enrichedArgs: {
        ...normalizedInput,
        display: {
          scopeLabel,
          ...(evaluation.target
            ? { previousContent: evaluation.target.content }
            : {}),
        },
      },
    };
  }

  async applyProposal(
    tx: TenantSession,
    runId: string,
    rawInput: unknown,
  ): Promise<MemoryProposalApplyResult> {
    const input = ProposeMemoryToolInputSchema.parse(coreInput(rawInput));
    const evaluation = await this.evaluate(tx, runId, input, {
      inspectTarget: input.operation === 'update',
    });
    if (!evaluation.ok) {
      return {
        saved: false,
        scope: input.scope,
        operation: input.operation,
        refusal: evaluation.refusal,
      };
    }

    const sourceChatId = evaluation.audience.chatId;
    if (input.operation === 'add') {
      const created = await this.repository.insertItem(tx, evaluation.key, {
        content: evaluation.content,
        source: 'ai_proposed',
        actorUserId: evaluation.audience.initiatingUserId,
        sourceChatId,
      });
      await this.append(tx, 'memory.item_created.v1', {
        ...metadata(evaluation.key, {
          itemId: created.id,
          source: 'ai_proposed',
        }),
      });
    } else {
      const updated = await this.repository.updateProposalItem(
        tx,
        evaluation.key,
        input.targetItemId!,
        {
          content: evaluation.content,
          actorUserId: evaluation.audience.initiatingUserId,
          sourceChatId,
        },
      );
      if (!updated) {
        return {
          saved: false,
          scope: input.scope,
          operation: input.operation,
          refusal: 'memory_target_missing',
        };
      }
      await this.append(tx, 'memory.item_updated.v1', {
        ...metadata(evaluation.key, { itemId: updated.id }),
      });
    }
    return { saved: true, scope: input.scope, operation: input.operation };
  }

  private async evaluate(
    tx: TenantSession,
    runId: string,
    input: ProposeMemoryToolInput,
    options: { inspectTarget: boolean },
  ): Promise<Evaluation> {
    const audience = await readMemoryRunAudience(tx, runId);
    if (!audience) return { ok: false, refusal: 'memory_scope_unavailable' };
    const key = memoryScopeKey(audience, input.scope);
    if (!key) return { ok: false, refusal: 'memory_scope_unavailable' };
    const allowed =
      input.scope === 'user'
        ? userMemoryAudienceAllowed(audience)
        : matterMemoryWriteAllowed(audience);
    if (!allowed) return { ok: false, refusal: 'memory_scope_unavailable' };
    if (!(await memoryEnabled(tx, key)))
      return { ok: false, refusal: 'memory_disabled' };

    // Cap and target predicates are evaluated after the per-scope advisory
    // lock. The lock is transaction-scoped, so add proposals racing in two
    // step transactions cannot both pass a count of 99 and commit a 101st row.
    await this.repository.lockScope(tx, key);
    if (input.operation === 'add') {
      const count = await this.repository.countItems(tx, key);
      if (count >= MEMORY_ITEM_LIMIT)
        return { ok: false, refusal: 'memory_cap_reached' };
    }

    let target: MemoryItemRecord | undefined;
    if (options.inspectTarget) {
      const found = await this.repository.findItemForUpdate(
        tx,
        key,
        input.targetItemId!,
      );
      if (!found) return { ok: false, refusal: 'memory_target_missing' };
      target = found;
    }

    return {
      ok: true,
      key,
      audience,
      input,
      content: normalizeMemoryContent(input.content),
      ...(target ? { target } : {}),
    };
  }

  private async append(
    tx: TenantSession,
    type: 'memory.item_created.v1' | 'memory.item_updated.v1',
    eventMetadata: Record<string, unknown>,
  ) {
    const { ctx } = requireSession(tx);
    if (!ctx.userId) throw new Error('AI memory proposal actor unavailable');
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type,
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      actorUserId: ctx.userId,
      orgId: ctx.orgId,
      metadata: eventMetadata,
    } as Parameters<AuditService['append']>[1]);
  }
}
