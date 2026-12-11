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
import type { TenantSession } from '../../infrastructure/db/index.js';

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
  // Strict-contract hydration shared by every endpoint: resolves the bound
  // workflow title (builtins without a round-trip; tenant rows through the
  // RLS-protected read that doubles as the silent-drop access check).
  private async hydrateQuickActionItems(
    tx: TenantSession,
    source: readonly {
      id: string;
      workflowId: string;
      name: string;
      prompt: string | null;
      requiresDocument: boolean;
      enabled: boolean;
      sortOrder: number;
      isDefault?: true;
    }[],
  ) {
    const items = [];
    for (const item of source) {
      const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === item.workflowId);
      let workflowTitle: string;
      if (builtin) {
        workflowTitle = builtin.title;
      } else {
        // The RLS-protected read doubles as the silent-drop access check:
        // invisible bindings yield no row and vanish from the listing.
        const title = await this.repository.workflowTitle(tx, item.workflowId);
        if (title === null) continue;
        workflowTitle = title;
      }
      items.push({ ...item, workflowTitle });
    }
    return items;
  }

  /** S12 copy-on-write: the first write materializes the curated defaults
   * as rows, reusing the synthesized ids (the binding workflow id), so the
   * effective list the client already rendered stays addressable. Rows are
   * authoritative from then on; reset deletes them back to zero-cost. */
  private async materializeDefaultsIfRowEmpty(tx: TenantSession) {
    const rows = await this.repository.quickActions(tx);
    if (rows.length > 0) return rows;
    for (const def of DEFAULT_QUICK_ACTIONS) {
      await this.repository.insertQuickAction(tx, {
        id: def.workflowId,
        workflowId: def.workflowId,
        name: def.name,
        prompt: def.prompt,
        requiresDocument: def.requiresDocument,
        enabled: true,
        sortOrder: def.sortOrder,
      });
    }
    return this.repository.quickActions(tx);
  }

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
      const items = await this.hydrateQuickActionItems(tx, source);
      // customized distinguishes materialized rows from the synthesized
      // curated set — the strict list envelope requires it.
      return { items, customized: rows.length > 0 };
    });
  }

  async create(ctx: TenantRequestContext, input: unknown) {
    const parsed = QuickActionCreateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const existing = await this.materializeDefaultsIfRowEmpty(tx);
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
      // The browser client parses with the strict shared schema: hydrate the
      // workflow title so the response satisfies QuickActionSchema exactly.
      const [item] = await this.hydrateQuickActionItems(tx, [row]);
      if (!item) throw new Error('quick action hydration vanished post-insert');
      return item;
    });
  }

  async update(ctx: TenantRequestContext, id: string, input: unknown) {
    const parsed = QuickActionUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const rows = await this.materializeDefaultsIfRowEmpty(tx);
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
      if (!row) throw notFound();
      const [item] = await this.hydrateQuickActionItems(tx, [row]);
      if (!item) throw new Error('quick action hydration vanished post-update');
      return item;
    });
  }

  async remove(ctx: TenantRequestContext, id: string): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      const rows = await this.materializeDefaultsIfRowEmpty(tx);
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
      // No rows remain — the response is the curated default set directly
      // (calling listHydrated here would nest a transaction). The synthesis
      // matches the listing exactly: the binding workflow id doubles as the
      // deterministic action id, and every binding is builtin so hydration
      // never touches the database.
      const items = await this.hydrateQuickActionItems(
        tx,
        DEFAULT_QUICK_ACTIONS.map((def) => ({
          id: def.workflowId,
          workflowId: def.workflowId,
          name: def.name,
          prompt: def.prompt,
          requiresDocument: def.requiresDocument,
          enabled: true,
          sortOrder: def.sortOrder,
          isDefault: true as const,
        })),
      );
      return { items, customized: false };
    });
  }
}
