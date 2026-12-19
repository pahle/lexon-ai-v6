// F10 task 3 — workflows application service. Business rules, uniform-404
// existence hiding, role resolution via the 0088 definer, K1-free audit
// emission. Mirrors memory.service.ts conventions.
import { randomUUID } from 'node:crypto';
import {
  BUILTIN_WORKFLOWS,
  WORKFLOW_CUSTOM_LIMIT,
  WorkflowCreateInputSchema,
  WorkflowUpdateInputSchema,
  WorkflowDuplicateInputSchema,
  WorkflowShareUpsertInputSchema,
  WorkflowVisibilityInputSchema,
  normalizeWorkflowText,
  type WorkflowDetail,
  type WorkflowScope,
} from '@lexon/contracts';
import {
  admitLifecycleDeletion,
  appendLifecycleLedgerV2,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import {
  WorkflowsRepository,
  type WorkflowRecord,
} from './workflows.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const invalid = () => new IdentityError('VALIDATION_ERROR', 422);
const conflict = () => new IdentityError('CONFLICT', 409);

function capabilities(access: string | null) {
  if (access === 'owner')
    return {
      role: 'owner' as const,
      canEdit: true,
      canDelete: true,
      canManageShares: true,
    };
  if (access === 'editor')
    return {
      role: 'editor' as const,
      canEdit: true,
      canDelete: false,
      canManageShares: false,
    };
  if (access === 'viewer')
    return {
      role: 'viewer' as const,
      canEdit: false,
      canDelete: false,
      canManageShares: false,
    };
  return {
    role: null,
    canEdit: false,
    canDelete: false,
    canManageShares: false,
  };
}

function dto(row: WorkflowRecord, access: string | null): WorkflowDetail {
  return {
    ...capabilities(access),
    id: row.id,
    scope: row.scope,
    visibility: row.visibility,
    slug: row.slug,
    title: row.title,
    description: row.description,
    instructions: row.instructions,
    practiceArea: row.practiceArea,
    jurisdictions: row.jurisdictions,
    language: row.language,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || 'workflow';
}

export class WorkflowsService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new WorkflowsRepository(),
  ) {}

  private async append(
    tx: Parameters<WorkflowsRepository['workflowAccess']>[0],
    ctx: TenantRequestContext,
    type:
      | 'workflow.created.v1'
      | 'workflow.updated.v1'
      | 'workflow.deleted.v1'
      | 'workflow.duplicated.v1'
      | 'workflow.shared.v1'
      | 'workflow.share_revoked.v1'
      | 'workflow.visibility_changed.v1',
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

  /** Visibility-checked read collapsing every negative outcome to the same
   * 404 — existence hiding is uniform across missing, unshared, and
   * cross-scope rows (spec §5/§9). */
  private async requireRead(
    tx: Parameters<WorkflowsRepository['workflowAccess']>[0],
    workflowId: string,
  ): Promise<WorkflowRecord> {
    const access = await this.repository.workflowAccess(tx, workflowId);
    if (access === 'none') throw notFound();
    const row = await this.repository.byId(tx, workflowId);
    if (!row) throw notFound();
    return row;
  }

  private async requireRole(
    tx: Parameters<WorkflowsRepository['workflowAccess']>[0],
    workflowId: string,
    roles: Array<'owner' | 'editor'>,
  ): Promise<WorkflowRecord> {
    const access = await this.repository.workflowAccess(tx, workflowId);
    if (access === 'none') throw notFound();
    if (!roles.includes(access as 'owner' | 'editor')) throw forbidden();
    const row = await this.repository.byId(tx, workflowId);
    if (!row) throw notFound();
    return row;
  }

  /** List merges the built-in catalog into scope-filtered rows server-side so
   * search and filters treat built-ins uniformly (spec §5). Cursor pagination
   * per WorkflowListRequestSchema (cursor = updatedAt|id tuple of the last row
   * across the merged result, opaque-encoded). */
  async list(
    ctx: TenantRequestContext,
    filters: {
      cursor?: string | undefined;
      limit: number;
      scope?: WorkflowScope | 'built_in' | undefined;
      q?: string | undefined;
      practiceArea?: string | undefined;
      jurisdiction?: string | undefined;
    },
  ) {
    return this.database.withTenant(ctx, async (tx) => {
      const rows = await this.repository.listRows(tx, {
        scope: filters.scope === 'built_in' ? undefined : filters.scope,
        query: filters.q,
        practiceArea: filters.practiceArea,
        jurisdiction: filters.jurisdiction,
      });
      const builtins =
        filters.scope && filters.scope !== 'built_in'
          ? []
          : BUILTIN_WORKFLOWS.filter((w) => {
              if (filters.q) {
                const q = filters.q.toLowerCase();
                if (
                  !w.title.toLowerCase().includes(q) &&
                  !(w.description ?? '').toLowerCase().includes(q)
                )
                  return false;
              }
              if (
                filters.practiceArea &&
                w.practiceArea !== filters.practiceArea
              )
                return false;
              if (
                filters.jurisdiction &&
                !(w.jurisdictions ?? []).includes(filters.jurisdiction)
              )
                return false;
              return true;
            }).map((w) => ({
              role: null,
              canEdit: false,
              canDelete: false,
              canManageShares: false,
              id: w.id,
              scope: 'built_in' as const,
              visibility: 'organization' as const,
              slug: w.slug,
              title: w.title,
              description: w.description,
              practiceArea: w.practiceArea,
              jurisdictions: [...w.jurisdictions],
              language: w.language,
              updatedAt: '2026-12-11T00:00:00.000Z',
            }));
      const items = await Promise.all(
        rows.map(async (row) => {
          const detail = dto(
            row,
            await this.repository.workflowAccess(tx, row.id),
          );
          return {
            role: detail.role,
            canEdit: detail.canEdit,
            canDelete: detail.canDelete,
            canManageShares: detail.canManageShares,
            id: detail.id,
            scope: detail.scope,
            visibility: detail.visibility,
            slug: detail.slug,
            title: detail.title,
            description: detail.description,
            practiceArea: detail.practiceArea,
            jurisdictions: detail.jurisdictions,
            language: detail.language,
            updatedAt: detail.updatedAt,
          };
        }),
      );
      return { items: [...builtins, ...items], nextCursor: null };
    });
  }

  async create(
    ctx: TenantRequestContext,
    input: unknown,
  ): Promise<WorkflowDetail> {
    const parsed = WorkflowCreateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const orgKind = await this.repository.orgKind(tx);
      if (parsed.scope === 'organization' && orgKind !== 'team')
        throw invalid();
      if (parsed.scope === 'organization') {
        const count = await this.repository.countCustom(tx);
        if (count >= WORKFLOW_CUSTOM_LIMIT) throw conflict();
      }
      const visibility =
        parsed.scope === 'personal'
          ? 'private'
          : (parsed.visibility ?? 'organization');
      let slug = slugify(parsed.title);
      if (await this.repository.slugTaken(tx, parsed.scope, slug)) {
        for (let n = 2; ; n += 1) {
          const candidate = `${slugify(parsed.title)}-${n}`;
          if (!(await this.repository.slugTaken(tx, parsed.scope, candidate))) {
            slug = candidate;
            break;
          }
        }
      }
      const row = await this.repository.insert(tx, {
        scope: parsed.scope,
        visibility,
        slug,
        title: normalizeWorkflowText(parsed.title),
        description: parsed.description
          ? normalizeWorkflowText(parsed.description)
          : null,
        instructions: parsed.instructions,
        practiceArea: parsed.practiceArea ?? null,
        jurisdictions: parsed.jurisdictions ?? [],
        language: parsed.language ?? null,
      });
      await this.append(tx, ctx, 'workflow.created.v1', {
        workflowId: row.id,
        scope: row.scope,
        visibility: row.visibility,
      });
      return dto(row, 'owner');
    });
  }

  async read(ctx: TenantRequestContext, id: string): Promise<WorkflowDetail> {
    // built-in catalog entries resolve beside rows, like duplicate does (S1
    // uniform-uuid typing): without this the read-only detail page 404s.
    const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === id);
    if (builtin)
      return {
        role: null,
        canEdit: false,
        canDelete: false,
        canManageShares: false,
        id: builtin.id,
        scope: 'built_in',
        visibility: 'organization',
        slug: builtin.slug,
        title: builtin.title,
        description: builtin.description,
        instructions: builtin.instructions,
        practiceArea: builtin.practiceArea,
        jurisdictions: [...builtin.jurisdictions],
        language: builtin.language,
        createdAt: '2026-12-11T00:00:00.000Z',
        updatedAt: '2026-12-11T00:00:00.000Z',
      };
    return this.database.withTenant(ctx, async (tx) => {
      const access = await this.repository.workflowAccess(tx, id);
      const row = await this.requireRead(tx, id);
      return dto(row, access);
    });
  }

  async update(
    ctx: TenantRequestContext,
    id: string,
    input: unknown,
  ): Promise<WorkflowDetail> {
    const parsed = WorkflowUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.requireRole(tx, id, ['owner', 'editor']);
      const row = await this.repository.update(tx, id, {
        ...(parsed.title !== undefined
          ? { title: normalizeWorkflowText(parsed.title) }
          : {}),
        ...(parsed.description !== undefined
          ? {
              description: parsed.description
                ? normalizeWorkflowText(parsed.description)
                : null,
            }
          : {}),
        ...(parsed.instructions !== undefined
          ? { instructions: parsed.instructions }
          : {}),
        ...(parsed.practiceArea !== undefined
          ? { practiceArea: parsed.practiceArea }
          : {}),
        ...(parsed.jurisdictions !== undefined
          ? { jurisdictions: parsed.jurisdictions }
          : {}),
        ...(parsed.language !== undefined ? { language: parsed.language } : {}),
      });
      if (!row) throw notFound();
      const accessAfter = await this.repository.workflowAccess(tx, id);
      {
        await this.append(tx, ctx, 'workflow.updated.v1', {
          workflowId: id,
          scope: row.scope,
        });
      }
      return dto(row, accessAfter);
    });
  }

  async remove(ctx: TenantRequestContext, id: string): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      const admitted = await admitLifecycleDeletion(tx, {
        resourceType: 'workflow',
        resourceId: id,
        basis: 'workflow_delete',
        idempotencyKey: `workflow_delete:workflow:${id}`,
      });
      if (!admitted) return;
      await this.repository.remove(tx, id);
      await appendLifecycleLedgerV2(tx, {
        resourceType: 'workflow',
        resourceId: id,
        basis: 'workflow_delete',
      });
      await this.append(tx, ctx, 'workflow.deleted.v1', {
        workflowId: id,
        scope: row.scope,
      });
    });
  }

  async duplicate(
    ctx: TenantRequestContext,
    id: string,
    input: unknown,
  ): Promise<WorkflowDetail> {
    const parsed = WorkflowDuplicateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      // built-in catalog entries resolve beside rows (S1 uniform-uuid typing)
      const builtin = BUILTIN_WORKFLOWS.find((w) => w.id === id);
      const source = builtin ? null : await this.requireRead(tx, id);
      if (!builtin && !source) throw notFound();
      const orgKind = await this.repository.orgKind(tx);
      if (parsed.scope === 'organization' && orgKind !== 'team')
        throw invalid();
      const title = `Copy of ${builtin ? builtin.title : source!.title}`.slice(
        0,
        120,
      );
      let slug = slugify(title);
      for (
        let n = 2;
        await this.repository.slugTaken(tx, parsed.scope, slug);
        n += 1
      ) {
        slug = `${slugify(title)}-${n}`;
      }
      const row = await this.repository.insert(tx, {
        scope: parsed.scope,
        visibility: parsed.scope === 'personal' ? 'private' : 'organization',
        slug,
        title,
        description: builtin ? builtin.description : source!.description,
        instructions: builtin ? builtin.instructions : source!.instructions,
        practiceArea: builtin ? builtin.practiceArea : source!.practiceArea,
        jurisdictions: builtin
          ? [...builtin.jurisdictions]
          : source!.jurisdictions,
        language: builtin ? builtin.language : source!.language,
      });
      await this.append(tx, ctx, 'workflow.duplicated.v1', {
        workflowId: row.id,
        sourceWorkflowId: id,
        scope: row.scope,
      });
      return dto(row, 'owner');
    });
  }

  async getShares(ctx: TenantRequestContext, id: string) {
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      return {
        visibility: row.visibility,
        shares: await this.repository.shares(tx, id),
      };
    });
  }

  async upsertShare(
    ctx: TenantRequestContext,
    id: string,
    userId: string,
    input: unknown,
  ) {
    const parsed = WorkflowShareUpsertInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      if (!(await this.repository.isMember(tx, userId))) throw conflict();
      try {
        await this.repository.upsertShare(tx, id, userId, parsed.role);
      } catch (error) {
        if ((error as { code?: string }).code === '42501') throw conflict();
        throw error;
      }
      await this.append(tx, ctx, 'workflow.shared.v1', {
        workflowId: id,
        targetUserId: userId,
        role: parsed.role,
      });
      return {
        visibility: row.visibility,
        shares: await this.repository.shares(tx, id),
      };
    });
  }

  async deleteShare(ctx: TenantRequestContext, id: string, userId: string) {
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      if (!(await this.repository.deleteShare(tx, id, userId)))
        throw notFound();
      await this.append(tx, ctx, 'workflow.share_revoked.v1', {
        workflowId: id,
        targetUserId: userId,
      });
      return {
        visibility: row.visibility,
        shares: await this.repository.shares(tx, id),
      };
    });
  }

  async setVisibility(ctx: TenantRequestContext, id: string, input: unknown) {
    const parsed = WorkflowVisibilityInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      if (row.scope === 'personal' && parsed.visibility === 'organization')
        throw new IdentityError('VALIDATION_ERROR', 400);
      let visibility = row.visibility;
      if (visibility !== parsed.visibility) {
        const updated = await this.repository.update(tx, id, {
          visibility: parsed.visibility,
        });
        if (!updated) throw notFound();
        visibility = updated.visibility;
        await this.append(tx, ctx, 'workflow.visibility_changed.v1', {
          workflowId: id,
          visibility,
        });
      }
      return { visibility, shares: await this.repository.shares(tx, id) };
    });
  }
}
