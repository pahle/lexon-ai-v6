// F21 task 3 — skills application service. Business rules, uniform-404
// existence hiding, role resolution via the 0125 definer, K1-free audit
// emission. Mirrors workflows.service.ts conventions.
import { randomUUID } from 'node:crypto';
import {
  BUILTIN_SKILLS,
  SKILL_NAME_PATTERN,
  validateReferencePath,
} from '@lexon/contracts';
import {
  admitLifecycleDeletion,
  appendLifecycleLedgerV2,
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import {
  SkillsRepository,
  SkillCapError,
  type SkillRecord,
} from './skills.repository.js';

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

type Tx = Parameters<SkillsRepository['skillAccess']>[0];

export interface SkillListItem {
  key: string;
  id: string | null;
  slug: string;
  name: string;
  description: string;
  scope: 'built_in' | 'organization' | 'personal';
  enabled: boolean;
  enabledInOrg: boolean;
  referenceCount: number;
  role: 'owner' | 'editor' | 'viewer' | null;
  canEdit: boolean;
  canDelete: boolean;
  canManageShares: boolean;
  updatedAt: string;
}

function builtinKey(slug: string): string {
  return `builtin:${slug}`;
}
function customKey(id: string): string {
  return `custom:${id}`;
}

export class SkillsService {
  private readonly audit = new AuditService();
  constructor(
    private readonly database: TenantDatabase,
    private readonly repository = new SkillsRepository(),
  ) {}

  private async append(
    tx: Tx,
    ctx: TenantRequestContext,
    type:
      | 'skill.created.v1'
      | 'skill.updated.v1'
      | 'skill.deleted.v1'
      | 'skill.share_changed.v1'
      | 'skill.org_toggle.v1'
      | 'skill.matter_pinned.v1'
      | 'skill.matter_unpinned.v1',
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

  private async requireRead(tx: Tx, skillId: string): Promise<SkillRecord> {
    const access = await this.repository.skillAccess(tx, skillId);
    if (access === 'none') throw notFound();
    const row = await this.repository.byId(tx, skillId);
    if (!row) throw notFound();
    return row;
  }
  private async requireRole(
    tx: Tx,
    skillId: string,
    roles: Array<'owner' | 'editor'>,
  ): Promise<SkillRecord> {
    const access = await this.repository.skillAccess(tx, skillId);
    if (access === 'none') throw notFound();
    if (!roles.includes(access as 'owner' | 'editor')) throw forbidden();
    const row = await this.repository.byId(tx, skillId);
    if (!row) throw notFound();
    return row;
  }

  /** Name collision with a built-in slug is rejected at the service layer —
   * the database cannot enforce it because built-ins are code, not rows. */
  private assertNotBuiltinName(name: string): void {
    if (BUILTIN_SKILLS.some((skill) => skill.slug === name)) throw conflict();
  }

  async list(
    ctx: TenantRequestContext,
    filters: {
      scope?: 'built_in' | 'organization' | 'personal' | undefined;
      q?: string | undefined;
    },
  ): Promise<{ skills: SkillListItem[] }> {
    return this.database.withTenant(ctx, async (tx) => {
      const preferences = new Map(
        (await this.repository.listPreferences(tx)).map((row) => [
          row.skillKey,
          row.enabled,
        ]),
      );
      const rows = await this.repository.listRows(tx, {
        scope:
          filters.scope === 'built_in' || !filters.scope
            ? undefined
            : filters.scope,
        query: filters.q,
      });
      const items: SkillListItem[] = [];
      if (!filters.scope || filters.scope === 'built_in') {
        const q = filters.q?.toLowerCase();
        for (const skill of BUILTIN_SKILLS) {
          if (
            q &&
            !skill.slug.includes(q) &&
            !skill.description.toLowerCase().includes(q)
          )
            continue;
          const key = builtinKey(skill.slug);
          items.push({
            key,
            id: null,
            slug: skill.slug,
            name: skill.slug,
            description: skill.description,
            scope: 'built_in',
            enabled: preferences.get(key) ?? true,
            enabledInOrg: true,
            referenceCount: skill.references.length,
            role: null,
            canEdit: false,
            canDelete: false,
            canManageShares: false,
            updatedAt: '2026-12-14T00:00:00.000Z',
          });
        }
      }
      for (const row of rows) {
        const access = await this.repository.skillAccess(tx, row.id);
        const caps = capabilities(access);
        if (!caps.role && row.ownerUserId !== ctx.userId) continue;
        const key = customKey(row.id);
        const refs = await this.repository.listReferences(tx, row.id);
        items.push({
          key,
          id: row.id,
          slug: row.name,
          name: row.name,
          description: row.description,
          scope: row.scope,
          enabled: preferences.get(key) ?? true,
          enabledInOrg: row.enabledInOrg,
          referenceCount: refs.length,
          ...caps,
          role: caps.role ?? (row.ownerUserId === ctx.userId ? 'owner' : null),
          updatedAt: row.updatedAt,
        });
      }
      return { skills: items };
    });
  }

  private async detailFor(tx: Tx, row: SkillRecord, access: string | null) {
    const refs = await this.repository.listReferences(tx, row.id);
    const shares = await this.repository.listShares(tx, row.id);
    return {
      key: customKey(row.id),
      id: row.id,
      scope: row.scope,
      visibility: row.visibility,
      name: row.name,
      description: row.description,
      license: row.license,
      compatibility: row.compatibility,
      metadata: row.metadata,
      body: row.body,
      enabledInOrg: row.enabledInOrg,
      references: refs.map((ref) => ({
        path: ref.path,
        content: ref.content,
        sortOrder: ref.sortOrder,
      })),
      shares: shares.map(({ userId, role }) => ({ userId, role })),
      ...capabilities(access),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async get(ctx: TenantRequestContext, key: string) {
    return this.database.withTenant(ctx, async (tx) => {
      if (key.startsWith('builtin:')) {
        const slug = key.slice('builtin:'.length);
        const builtin = BUILTIN_SKILLS.find((skill) => skill.slug === slug);
        if (!builtin) throw notFound();
        const pref = await this.repository.getPreference(tx, key);
        return {
          key,
          id: null,
          scope: 'built_in' as const,
          visibility: 'organization' as const,
          name: builtin.slug,
          description: builtin.description,
          license: builtin.license ?? null,
          compatibility: builtin.compatibility ?? null,
          metadata: builtin.metadata ?? null,
          body: builtin.body,
          enabledInOrg: true,
          enabled: pref ?? true,
          references: builtin.references.map((ref, index) => ({
            path: ref.path,
            content: ref.content,
            sortOrder: index,
          })),
          shares: [],
          role: null,
          canEdit: false,
          canDelete: false,
          canManageShares: false,
          createdAt: '2026-12-14T00:00:00.000Z',
          updatedAt: '2026-12-14T00:00:00.000Z',
        };
      }
      if (!key.startsWith('custom:')) throw notFound();
      const id = key.slice('custom:'.length);
      const access = await this.repository.skillAccess(tx, id);
      const row = await this.requireRead(tx, id);
      const pref = await this.repository.getPreference(tx, key);
      return {
        ...(await this.detailFor(tx, row, access)),
        enabled: pref ?? true,
      };
    });
  }

  async create(
    ctx: TenantRequestContext,
    input: {
      scope: 'organization' | 'personal';
      visibility?: 'private' | 'organization' | undefined;
      name: string;
      description: string;
      license?: string | undefined;
      compatibility?: string | undefined;
      metadata?: Record<string, string> | undefined;
      body: string;
    },
  ) {
    if (!SKILL_NAME_PATTERN.test(input.name)) throw invalid();
    if (input.description.length > 1024 || input.body.length > 24_000)
      throw invalid();
    this.assertNotBuiltinName(input.name);
    return this.database.withTenant(ctx, async (tx) => {
      const visibility =
        input.scope === 'personal'
          ? 'private'
          : (input.visibility ?? 'private');
      let row: SkillRecord;
      try {
        row = await this.repository.insert(tx, {
          scope: input.scope,
          visibility,
          name: input.name,
          description: input.description,
          license: input.license ?? null,
          compatibility: input.compatibility ?? null,
          metadata: input.metadata ?? null,
          body: input.body,
        });
      } catch (error) {
        if (error instanceof SkillCapError) throw conflict();
        // Unique-index collisions surface as 23505 — name conflict.
        if (
          error instanceof Error &&
          'code' in error &&
          (error as { code?: string }).code === '23505'
        )
          throw conflict();
        throw error;
      }
      await this.append(tx, ctx, 'skill.created.v1', {
        skillId: row.id,
        scope: row.scope,
        visibility: row.visibility,
      });
      return this.detailFor(tx, row, 'owner');
    });
  }

  async update(
    ctx: TenantRequestContext,
    key: string,
    input: Partial<{
      description: string;
      license: string | null;
      compatibility: string | null;
      metadata: Record<string, string> | null;
      body: string;
      visibility: 'private' | 'organization';
    }>,
  ) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner', 'editor']);
      if (input.body !== undefined && input.body.length > 24_000)
        throw invalid();
      if (input.visibility === 'organization' && row.scope === 'personal')
        throw invalid();
      await this.repository.update(tx, id, input);
      await this.append(tx, ctx, 'skill.updated.v1', {
        skillId: row.id,
        scope: row.scope,
      });
      const after = await this.repository.byId(tx, id);
      const access = await this.repository.skillAccess(tx, id);
      return this.detailFor(tx, after ?? row, access);
    });
  }

  async remove(ctx: TenantRequestContext, key: string): Promise<void> {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    await this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      // F18 convergence: the deletion lane's idempotency key is the
      // convergence point — a duplicate delete never reaches a second
      // handler invocation or a second ledger row (spec S7).
      const admitted = await admitLifecycleDeletion(tx, {
        resourceType: 'skill',
        resourceId: id,
        basis: 'skill_delete',
        idempotencyKey: `skill_delete:skill:${id}`,
      });
      if (!admitted) return;
      // Zero-orphan discipline (spec S7): pins and preferences key skills by
      // text union rather than FK — built-ins can never carry rows keyed to a
      // custom id, so every row namespaced to this key belongs to the deleted
      // skill and dies in the same transaction. Shares and references cascade
      // by FK.
      const { client, ctx: tenant } = requireSession(tx);
      await client.query(
        'DELETE FROM app.matter_pinned_skills WHERE org_id=$1 AND skill_key=$2',
        [tenant.orgId, key],
      );
      await client.query(
        'DELETE FROM app.skill_user_preferences WHERE org_id=$1 AND skill_key=$2',
        [tenant.orgId, key],
      );
      await this.repository.remove(tx, id);
      await appendLifecycleLedgerV2(tx, {
        resourceType: 'skill',
        resourceId: id,
        basis: 'skill_delete',
      });
      await this.append(tx, ctx, 'skill.deleted.v1', {
        skillId: row.id,
        scope: row.scope,
      });
    });
  }

  async duplicate(
    ctx: TenantRequestContext,
    key: string,
    input: { scope: 'organization' | 'personal' },
  ) {
    return this.database.withTenant(ctx, async (tx) => {
      let source: {
        name: string;
        description: string;
        license: string | null;
        compatibility: string | null;
        metadata: Record<string, string> | null;
        body: string;
        references: readonly { path: string; content: string }[];
      } | null;
      if (key.startsWith('builtin:')) {
        const slug = key.slice('builtin:'.length);
        const builtin = BUILTIN_SKILLS.find((skill) => skill.slug === slug);
        if (!builtin) throw notFound();
        source = {
          name: builtin.slug,
          description: builtin.description,
          license: builtin.license ?? null,
          compatibility: builtin.compatibility ?? null,
          metadata: builtin.metadata ?? null,
          body: builtin.body,
          references: builtin.references,
        };
      } else if (key.startsWith('custom:')) {
        const row = await this.requireRead(tx, key.slice('custom:'.length));
        const refs = await this.repository.listReferences(tx, row.id);
        source = {
          name: row.name,
          description: row.description,
          license: row.license,
          compatibility: row.compatibility,
          metadata: row.metadata,
          body: row.body,
          references: refs,
        };
      } else throw notFound();
      // Name collision resolution: suffix loop (spec S6).
      let name = source.name;
      for (let attempt = 0; attempt < 20; attempt++) {
        const candidate =
          attempt === 0
            ? `${source.name}-copy`
            : `${source.name}-copy-${attempt + 1}`;
        const clash =
          BUILTIN_SKILLS.some((skill) => skill.slug === candidate) ||
          (await this.repository.byName(tx, candidate)) !== null;
        if (!clash) {
          name = candidate;
          break;
        }
        if (attempt === 19) throw conflict();
      }
      let row: SkillRecord;
      try {
        row = await this.repository.insert(tx, {
          scope: input.scope,
          visibility: 'private',
          name,
          description: source.description,
          license: source.license,
          compatibility: source.compatibility,
          metadata: source.metadata,
          body: source.body,
        });
      } catch (error) {
        if (error instanceof SkillCapError) throw conflict();
        throw error;
      }
      for (const [index, ref] of source.references.entries()) {
        if (!validateReferencePath(ref.path)) continue;
        await this.repository.upsertReference(tx, row.id, {
          path: ref.path,
          content: ref.content,
          sortOrder: index,
        });
      }
      await this.append(tx, ctx, 'skill.created.v1', {
        skillId: row.id,
        scope: row.scope,
        visibility: row.visibility,
      });
      return this.detailFor(tx, row, 'owner');
    });
  }

  // ---- references ----
  async putReference(
    ctx: TenantRequestContext,
    key: string,
    input: { path: string; content: string; sortOrder?: number | undefined },
  ) {
    if (!key.startsWith('custom:')) throw notFound();
    if (!validateReferencePath(input.path)) throw invalid();
    if (input.content.length > 24_000) throw invalid();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner', 'editor']);
      try {
        await this.repository.upsertReference(tx, id, {
          path: input.path,
          content: input.content,
          sortOrder: input.sortOrder ?? 0,
        });
      } catch (error) {
        if (error instanceof SkillCapError) throw conflict();
        throw error;
      }
      await this.append(tx, ctx, 'skill.updated.v1', {
        skillId: row.id,
        scope: row.scope,
      });
      return this.detailFor(tx, row, await this.repository.skillAccess(tx, id));
    });
  }
  async deleteReference(ctx: TenantRequestContext, key: string, path: string) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner', 'editor']);
      await this.repository.deleteReference(tx, id, path);
      await this.append(tx, ctx, 'skill.updated.v1', {
        skillId: row.id,
        scope: row.scope,
      });
      return this.detailFor(tx, row, await this.repository.skillAccess(tx, id));
    });
  }

  // ---- shares ----
  async listShares(ctx: TenantRequestContext, key: string) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      await this.requireRole(tx, id, ['owner']);
      return { shares: await this.repository.listShares(tx, id) };
    });
  }

  async putShare(
    ctx: TenantRequestContext,
    key: string,
    input: { userId: string; role: 'viewer' | 'editor' | 'owner' },
  ) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      const before = await this.repository.listShares(tx, id);
      const existing = before.find((share) => share.userId === input.userId);
      try {
        await this.repository.upsertShare(tx, id, input.userId, input.role);
      } catch (error) {
        // RLS violation: target not a member of this org, or caller lost
        // ownership mid-flight — both collapse to forbidden.
        if (
          error instanceof Error &&
          'code' in error &&
          (error as { code?: string }).code === '42501'
        )
          throw forbidden();
        throw error;
      }
      await this.append(tx, ctx, 'skill.share_changed.v1', {
        skillId: row.id,
        targetUserId: input.userId,
        action: existing ? 'updated' : 'granted',
        role: input.role,
      });
      return this.detailFor(tx, row, 'owner');
    });
  }
  async deleteShare(ctx: TenantRequestContext, key: string, userId: string) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      const row = await this.requireRole(tx, id, ['owner']);
      await this.repository.deleteShare(tx, id, userId);
      await this.append(tx, ctx, 'skill.share_changed.v1', {
        skillId: row.id,
        targetUserId: userId,
        action: 'revoked',
      });
      return this.detailFor(tx, row, 'owner');
    });
  }

  // ---- preferences ----
  async setPreference(
    ctx: TenantRequestContext,
    skillKey: string,
    enabled: boolean,
  ) {
    return this.database.withTenant(ctx, async (tx) => {
      // The toggle requires the skill to be accessible: built-ins always;
      // customs through the access definer (uniform 404 otherwise).
      if (skillKey.startsWith('builtin:')) {
        const slug = skillKey.slice('builtin:'.length);
        if (!BUILTIN_SKILLS.some((skill) => skill.slug === slug))
          throw notFound();
      } else if (skillKey.startsWith('custom:')) {
        await this.requireRead(tx, skillKey.slice('custom:'.length));
      } else throw notFound();
      await this.repository.setPreference(tx, skillKey, enabled);
      return { skillKey, enabled };
    });
  }

  // ---- org-wide enable toggle ----
  async setOrgEnabled(
    ctx: TenantRequestContext,
    key: string,
    enabled: boolean,
  ) {
    if (!key.startsWith('custom:')) throw notFound();
    const id = key.slice('custom:'.length);
    return this.database.withTenant(ctx, async (tx) => {
      // Org-wide availability is an org owner/admin capability (spec S6):
      // skill ownership alone never suffices — a plain member who created
      // the org-scope row must not toggle it for the whole organization.
      if (ctx.role !== 'owner' && ctx.role !== 'admin') throw forbidden();
      const row = await this.requireRole(tx, id, ['owner']);
      if (row.scope !== 'organization') throw invalid();
      await this.repository.setEnabledInOrg(tx, id, enabled);
      await this.append(tx, ctx, 'skill.org_toggle.v1', {
        skillId: row.id,
        scope: row.scope,
        enabled,
      });
      const fresh = await this.repository.byId(tx, id);
      if (!fresh) throw notFound();
      return this.detailFor(tx, fresh, 'owner');
    });
  }

  // ---- matter pins ----
  async pin(ctx: TenantRequestContext, projectId: string, skillKey: string) {
    return this.database.withTenant(ctx, async (tx) => {
      // Acting-user skill access is verified at pin time; run-time re-checks
      // happen in the provider/tools (spec S2/S5).
      if (skillKey.startsWith('builtin:')) {
        const slug = skillKey.slice('builtin:'.length);
        if (!BUILTIN_SKILLS.some((skill) => skill.slug === slug))
          throw notFound();
      } else if (skillKey.startsWith('custom:')) {
        await this.requireRead(tx, skillKey.slice('custom:'.length));
      } else throw notFound();
      try {
        await this.repository.pin(tx, projectId, skillKey);
      } catch (error) {
        if (error instanceof SkillCapError) throw conflict();
        if (
          error instanceof Error &&
          'code' in error &&
          (error as { code?: string }).code === '42501'
        )
          throw forbidden();
        throw error;
      }
      await this.append(tx, ctx, 'skill.matter_pinned.v1', {
        skillKey,
        projectId,
      });
      return { projectId, skillKey, pinned: true };
    });
  }
  async unpin(ctx: TenantRequestContext, projectId: string, skillKey: string) {
    return this.database.withTenant(ctx, async (tx) => {
      await this.repository.unpin(tx, projectId, skillKey);
      await this.append(tx, ctx, 'skill.matter_unpinned.v1', {
        skillKey,
        projectId,
      });
      return { projectId, skillKey, pinned: false };
    });
  }
  async listPins(ctx: TenantRequestContext, projectId: string) {
    return this.database.withTenant(ctx, async (tx) => {
      return { pins: await this.repository.listPins(tx, projectId) };
    });
  }
}
