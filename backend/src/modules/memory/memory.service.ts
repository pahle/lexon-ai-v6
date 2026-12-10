import { randomUUID } from 'node:crypto';
import {
  MEMORY_ITEM_LIMIT,
  MemoryClearInputSchema,
  MemoryItemCreateInputSchema,
  MemoryItemUpdateInputSchema,
  MemorySettingsInputSchema,
  UuidSchema,
  normalizeMemoryContent,
  type MemoryItem,
  type MemoryScopeState,
  type MemorySettings,
} from '@lexon/contracts';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import {
  MemoryRepository,
  type MemoryItemRecord,
  type MemoryScopeKey,
} from './memory.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const invalid = () => new IdentityError('VALIDATION_ERROR', 422);
const conflict = () => new IdentityError('CONFLICT', 409);

function dto(row: MemoryItemRecord): MemoryItem {
  return {
    id: row.id,
    scope: row.scope,
    projectId: row.projectId,
    content: row.content,
    source: row.source,
    sourceChatId: row.sourceChatId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function memoryMetadata(
  key: MemoryScopeKey,
  extra: Record<string, unknown>,
): Record<string, unknown> {
  return key.scope === 'project'
    ? { scope: 'project', projectId: key.projectId, ...extra }
    : { scope: 'user', ...extra };
}

/** F9 memory application service. Matter visibility is checked before input
 * validation so malformed writes against hidden/nonexistent matters collapse
 * to the same 404. RLS remains the database-enforced second fence. */
export class MemoryService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new MemoryRepository(),
  ) {}

  private personalKey(ctx: TenantRequestContext): MemoryScopeKey {
    return { scope: 'user', userId: ctx.userId };
  }

  private projectKey(projectId: string): MemoryScopeKey {
    return { scope: 'project', projectId };
  }

  private async requireProjectRead(
    tx: Parameters<MemoryRepository['projectAccess']>[0],
    projectId: string,
  ) {
    const access = await this.repository.projectAccess(tx, projectId);
    if (access === 'none') throw notFound();
    return access;
  }

  private async requireProjectWrite(
    tx: Parameters<MemoryRepository['projectAccess']>[0],
    projectId: string,
  ) {
    const access = await this.requireProjectRead(tx, projectId);
    if (access !== 'owner' && access !== 'editor') throw forbidden();
  }

  private async append(
    tx: Parameters<MemoryRepository['projectAccess']>[0],
    ctx: TenantRequestContext,
    type:
      | 'memory.item_created.v1'
      | 'memory.item_updated.v1'
      | 'memory.item_deleted.v1'
      | 'memory.scope_cleared.v1'
      | 'memory.scope_toggled.v1',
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

  private normalizeCreate(input: unknown) {
    const parsed = MemoryItemCreateInputSchema.parse(input);
    return normalizeMemoryContent(parsed.content);
  }

  private normalizeUpdate(input: unknown) {
    const parsed = MemoryItemUpdateInputSchema.parse(input);
    return normalizeMemoryContent(parsed.content);
  }

  private async state(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    options: { projectId?: string } = {},
  ): Promise<MemoryScopeState> {
    return this.database.withTenant(ctx, async (tx) => {
      let canEdit: boolean | undefined;
      if (options.projectId) {
        const access = await this.requireProjectRead(tx, options.projectId);
        canEdit = access === 'owner' || access === 'editor';
      }
      const setting = await this.repository.settings(tx, key);
      const page = await this.repository.listPage(tx, key, MEMORY_ITEM_LIMIT);
      return {
        enabled: setting?.enabled ?? true,
        items: page.items.map(dto),
        // The window count and bounded item page come from one statement
        // snapshot, so count/items cannot tear under concurrent writes.
        count: page.totalCount,
        limit: MEMORY_ITEM_LIMIT,
        ...(canEdit === undefined ? {} : { canEdit }),
      };
    });
  }

  personalState(ctx: TenantRequestContext): Promise<MemoryScopeState> {
    return this.state(ctx, this.personalKey(ctx));
  }

  matterState(
    ctx: TenantRequestContext,
    projectId: string,
  ): Promise<MemoryScopeState> {
    return this.state(ctx, this.projectKey(projectId), { projectId });
  }

  private async create(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    input: unknown,
    options: { projectId?: string } = {},
  ): Promise<MemoryItem> {
    return this.database.withTenant(ctx, async (tx) => {
      if (options.projectId)
        await this.requireProjectWrite(tx, options.projectId);
      const content = this.normalizeCreate(input);
      await this.repository.lockScope(tx, key);
      const count = await this.repository.countItems(tx, key);
      if (count >= MEMORY_ITEM_LIMIT) throw invalid();
      const created = await this.repository.insertItem(tx, key, {
        content,
        source: 'manual',
        actorUserId: ctx.userId,
      });
      await this.append(
        tx,
        ctx,
        'memory.item_created.v1',
        memoryMetadata(key, { itemId: created.id, source: 'manual' }),
      );
      return dto(created);
    });
  }

  createPersonalItem(
    ctx: TenantRequestContext,
    input: unknown,
  ): Promise<MemoryItem> {
    return this.create(ctx, this.personalKey(ctx), input);
  }

  createMatterItem(
    ctx: TenantRequestContext,
    projectId: string,
    input: unknown,
  ): Promise<MemoryItem> {
    return this.create(ctx, this.projectKey(projectId), input, { projectId });
  }

  private async update(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    itemId: string,
    input: unknown,
    options: { projectId?: string } = {},
  ): Promise<MemoryItem> {
    return this.database.withTenant(ctx, async (tx) => {
      if (options.projectId)
        await this.requireProjectWrite(tx, options.projectId);
      const content = this.normalizeUpdate(input);
      const validItemId = UuidSchema.parse(itemId);
      const updated = await this.repository.updateItem(tx, key, validItemId, {
        content,
        actorUserId: ctx.userId,
      });
      if (!updated) throw notFound();
      await this.append(
        tx,
        ctx,
        'memory.item_updated.v1',
        memoryMetadata(key, { itemId: validItemId }),
      );
      return dto(updated);
    });
  }

  updatePersonalItem(
    ctx: TenantRequestContext,
    itemId: string,
    input: unknown,
  ): Promise<MemoryItem> {
    return this.update(ctx, this.personalKey(ctx), itemId, input);
  }

  updateMatterItem(
    ctx: TenantRequestContext,
    projectId: string,
    itemId: string,
    input: unknown,
  ): Promise<MemoryItem> {
    return this.update(ctx, this.projectKey(projectId), itemId, input, {
      projectId,
    });
  }

  private async remove(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    itemId: string,
    options: { projectId?: string } = {},
  ): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      if (options.projectId)
        await this.requireProjectWrite(tx, options.projectId);
      const validItemId = UuidSchema.parse(itemId);
      const deleted = await this.repository.deleteItem(tx, key, validItemId);
      if (!deleted) throw notFound();
      await this.append(
        tx,
        ctx,
        'memory.item_deleted.v1',
        memoryMetadata(key, { itemId: validItemId }),
      );
    });
  }

  deletePersonalItem(ctx: TenantRequestContext, itemId: string): Promise<void> {
    return this.remove(ctx, this.personalKey(ctx), itemId);
  }

  deleteMatterItem(
    ctx: TenantRequestContext,
    projectId: string,
    itemId: string,
  ): Promise<void> {
    return this.remove(ctx, this.projectKey(projectId), itemId, { projectId });
  }

  private async clear(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    input: unknown,
    options: { projectId?: string } = {},
  ): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      if (options.projectId)
        await this.requireProjectWrite(tx, options.projectId);
      const parsed = MemoryClearInputSchema.parse(input);
      await this.repository.lockScope(tx, key);
      const count = await this.repository.countItems(tx, key);
      if (count !== parsed.expectedCount) throw conflict();
      const deleted = await this.repository.clearItems(tx, key);
      if (deleted !== parsed.expectedCount) throw conflict();
      await this.append(
        tx,
        ctx,
        'memory.scope_cleared.v1',
        memoryMetadata(key, { count: deleted }),
      );
    });
  }

  clearPersonalItems(ctx: TenantRequestContext, input: unknown): Promise<void> {
    return this.clear(ctx, this.personalKey(ctx), input);
  }

  clearMatterItems(
    ctx: TenantRequestContext,
    projectId: string,
    input: unknown,
  ): Promise<void> {
    return this.clear(ctx, this.projectKey(projectId), input, { projectId });
  }

  private async toggle(
    ctx: TenantRequestContext,
    key: MemoryScopeKey,
    input: unknown,
    options: { projectId?: string } = {},
  ): Promise<MemorySettings> {
    return this.database.withTenant(ctx, async (tx) => {
      if (options.projectId)
        await this.requireProjectWrite(tx, options.projectId);
      const parsed = MemorySettingsInputSchema.parse(input);
      const current = await this.repository.settings(tx, key);
      const enabled = current?.enabled ?? true;
      if (enabled === parsed.enabled) return { enabled };
      const saved = await this.repository.upsertSettings(
        tx,
        key,
        parsed.enabled,
      );
      await this.append(
        tx,
        ctx,
        'memory.scope_toggled.v1',
        memoryMetadata(key, { enabled: saved.enabled }),
      );
      return saved;
    });
  }

  updatePersonalSettings(
    ctx: TenantRequestContext,
    input: unknown,
  ): Promise<MemorySettings> {
    return this.toggle(ctx, this.personalKey(ctx), input);
  }

  updateMatterSettings(
    ctx: TenantRequestContext,
    projectId: string,
    input: unknown,
  ): Promise<MemorySettings> {
    return this.toggle(ctx, this.projectKey(projectId), input, { projectId });
  }
}
