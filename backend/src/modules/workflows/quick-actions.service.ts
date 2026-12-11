// F10 task 3 — quick actions application service. Strictly owner-private
// (org admins have no escape — spec §9); inaccessible workflow bindings are
// silently dropped in hydration so New Chat never crashes (owner ruling Q2
// note); defaults synthesized from the catalog when the user has no rows
// (S12 — zero database rows until first customization).
import { randomUUID } from 'node:crypto';
import {
  BUILTIN_WORKFLOWS,
  DEFAULT_QUICK_ACTIONS,
  QUICK_ACTION_LIMIT,
  QuickActionCreateInputSchema,
  QuickActionUpdateInputSchema,
  normalizeWorkflowText,
} from '@lexon/contracts';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import { WorkflowsRepository } from './workflows.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const conflict = () => new IdentityError('CONFLICT', 409);

export class QuickActionsService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new WorkflowsRepository(),
  ) {}

  private async append(
    tx: Parameters<WorkflowsRepository['workflowAccess']>[0],
    ctx: TenantRequestContext,
    type:
      | 'quick_action.created.v1'
      | 'quick_action.updated.v1'
      | 'quick_action.deleted.v1',
    metadata: Record<string, unknown>,
  ) {
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      type,
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      actorUserId: ctx.userId,
      orgId: ctx.orgId,
      metadata,
    } as Parameters<AuditService['append']>[1]);
  }

  /** Hydrated listing: rows the user customized, or the curated defaults when
   * the (org,user) pair has no rows yet. Bindings whose workflow became
   * inaccessible are silently dropped (never a 404, never a crash). */
  async listHydrated(ctx: TenantRequestContext) {
    return this.database.withTenant(ctx, async (tx) => {
      const rows = await this.repository.quickActions(tx);
      const source = rows.length
        ? rows.map((row) => ({
            id: row.id,
            workflowId: row.workflowId,
            name: row.name,
            prompt: row.prompt,
            requiresDocument: row.requiresDocument,
            enabled: row.enabled,
            sortOrder: row.sortOrder,
          }))
        : // S12: synthesized defaults carry no rows; the binding workflow id
          // doubles as the deterministic action id until first customization.
          DEFAULT_QUICK_ACTIONS.map((def) => ({
            id: def.workflowId,
            workflowId: def.workflowId,
            name: def.name,
            prompt: def.prompt,
            requiresDocument: def.requiresDocument,
            enabled: true,
            sortOrder: def.sortOrder,
            isDefault: true as const,
          }));
      const items = [];
      for (const item of source) {
        const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === item.workflowId);
        let workflowTitle: string;
        if (builtin) {
          workflowTitle = builtin.title;
        } else {
          // The RLS-protected read doubles as the silent-drop access check:
          // invisible bindings yield no row and vanish from the listing.
          const title = await this.repository.workflowTitle(
            tx,
            item.workflowId,
          );
          if (title === null) continue;
          workflowTitle = title;
        }
        items.push({ ...item, workflowTitle });
      }
      return { items };
    });
  }

  async create(ctx: TenantRequestContext, input: unknown) {
    const parsed = QuickActionCreateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const existing = await this.repository.quickActions(tx);
      if (existing.length >= QUICK_ACTION_LIMIT) throw conflict();
      const builtin = BUILTIN_WORKFLOWS.some((w) => w.id === parsed.workflowId);
      if (!builtin) {
        const access = await this.repository.workflowAccess(
          tx,
          parsed.workflowId,
        );
        if (access === 'none') throw notFound();
      }
      const row = await this.repository.insertQuickAction(tx, {
        workflowId: parsed.workflowId,
        name: normalizeWorkflowText(parsed.name),
        prompt: parsed.prompt ?? null,
        requiresDocument: parsed.requiresDocument ?? false,
        enabled: parsed.enabled ?? true,
        sortOrder: parsed.sortOrder ?? existing.length,
      });
      await this.append(tx, ctx, 'quick_action.created.v1', {
        quickActionId: row.id,
        workflowId: row.workflowId,
      });
      return row;
    });
  }

  async update(ctx: TenantRequestContext, id: string, input: unknown) {
    const parsed = QuickActionUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const rows = await this.repository.quickActions(tx);
      if (!rows.some((row) => row.id === id)) throw notFound();
      const row = await this.repository.updateQuickAction(tx, id, {
        ...(parsed.name !== undefined
          ? { name: normalizeWorkflowText(parsed.name) }
          : {}),
        ...(parsed.prompt !== undefined ? { prompt: parsed.prompt } : {}),
        ...(parsed.enabled !== undefined ? { enabled: parsed.enabled } : {}),
        ...(parsed.sortOrder !== undefined
          ? { sortOrder: parsed.sortOrder }
          : {}),
      });
      await this.append(tx, ctx, 'quick_action.updated.v1', {
        quickActionId: id,
      });
      return row;
    });
  }

  async remove(ctx: TenantRequestContext, id: string): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      const rows = await this.repository.quickActions(tx);
      if (!rows.some((row) => row.id === id)) throw notFound();
      await this.repository.deleteQuickAction(tx, id);
      await this.append(tx, ctx, 'quick_action.deleted.v1', {
        quickActionId: id,
      });
    });
  }

  /** Reset deletes every row; the next listing re-synthesizes the curated
   * defaults because the (org,user) pair is row-empty again (S12). */
  async reset(ctx: TenantRequestContext) {
    return this.database.withTenant(ctx, async (tx) => {
      const rows = await this.repository.quickActions(tx);
      for (const row of rows) {
        await this.repository.deleteQuickAction(tx, row.id);
      }
      // no rows remain — the response is the curated default set directly
      // (calling listHydrated here would nest a transaction).
      return {
        items: DEFAULT_QUICK_ACTIONS.map((def) => ({
          id: null,
          workflowId: def.workflowId,
          name: def.name,
          prompt: def.prompt,
          requiresDocument: def.requiresDocument,
          enabled: true,
          sortOrder: def.sortOrder,
          custom: false,
        })),
      };
    });
  }
}
