// F21 task 3 — skills persistence. Raw SQL inside TenantDatabase's
// transaction-local claims; ENABLE+FORCE RLS is the second fence
// (0125–0128). Mirrors workflows.repository.ts conventions.
import { randomUUID } from 'node:crypto';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

export type SkillScope = 'organization' | 'personal';
export type SkillVisibility = 'private' | 'organization';
export type SkillRole = 'owner' | 'editor' | 'viewer';
export type SkillAccess = SkillRole | 'none';

export interface SkillRecord {
  id: string;
  scope: SkillScope;
  visibility: SkillVisibility;
  ownerUserId: string;
  name: string;
  description: string;
  license: string | null;
  compatibility: string | null;
  metadata: Record<string, string> | null;
  body: string;
  enabledInOrg: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SkillReferenceRecord {
  skillId: string;
  path: string;
  content: string;
  sortOrder: number;
  updatedAt: string;
}

type Row = {
  id: string;
  scope: SkillScope;
  visibility: SkillVisibility;
  owner_user_id: string;
  name: string;
  description: string;
  license: string | null;
  compatibility: string | null;
  metadata: Record<string, string> | null;
  body: string;
  enabled_in_org: boolean;
  created_at: string;
  updated_at: string;
};

const selectSkill = `SELECT id,scope,visibility,owner_user_id,name,description,
  license,compatibility,metadata,body,enabled_in_org,created_at,updated_at
  FROM app.skills`;

function skill(row: Row): SkillRecord {
  return {
    id: row.id,
    scope: row.scope,
    visibility: row.visibility,
    ownerUserId: row.owner_user_id,
    name: row.name,
    description: row.description,
    license: row.license,
    compatibility: row.compatibility,
    metadata: row.metadata,
    body: row.body,
    enabledInOrg: row.enabled_in_org,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SkillsRepository {
  async skillAccess(tx: TenantSession, skillId: string): Promise<SkillAccess> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT ops.lexon_skill_access($1,$2,$3) AS access',
      [ctx.orgId, skillId, ctx.userId],
    );
    return (result.rows[0]?.access ?? 'none') as SkillAccess;
  }
  async byId(tx: TenantSession, id: string): Promise<SkillRecord | null> {
    const { client } = requireSession(tx);
    const result = await client.query(`${selectSkill} WHERE id=$1`, [id]);
    return result.rows[0] ? skill(result.rows[0] as Row) : null;
  }
  /** Lookup bypassing nothing — RLS decides visibility; used for existence
   * checks where the caller already holds access. */
  async byName(tx: TenantSession, name: string): Promise<SkillRecord | null> {
    const { client } = requireSession(tx);
    const result = await client.query(`${selectSkill} WHERE name=$1`, [name]);
    return result.rows[0] ? skill(result.rows[0] as Row) : null;
  }
  async listRows(
    tx: TenantSession,
    filters: { scope?: SkillScope | undefined; query?: string | undefined },
  ): Promise<SkillRecord[]> {
    const { client } = requireSession(tx);
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.scope) {
      params.push(filters.scope);
      where.push(`scope=$${params.length}`);
    }
    if (filters.query) {
      params.push(`%${filters.query.toLowerCase()}%`);
      where.push(
        `(lower(name) LIKE $${params.length} OR lower(description) LIKE $${params.length})`,
      );
    }
    const sql =
      selectSkill +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY updated_at DESC, id';
    const result = await client.query(sql, params);
    return (result.rows as Row[]).map(skill);
  }
  async insert(
    tx: TenantSession,
    input: {
      scope: SkillScope;
      visibility: SkillVisibility;
      name: string;
      description: string;
      license: string | null;
      compatibility: string | null;
      metadata: Record<string, string> | null;
      body: string;
    },
  ): Promise<SkillRecord> {
    const { client, ctx } = requireSession(tx);
    const id = randomUUID();
    // Org cap (spec S2/S10): 200 custom skills per organization, enforced
    // inside the write transaction.
    const count = await client.query<{ n: string }>(
      'SELECT count(*) AS n FROM app.skills WHERE org_id=$1',
      [ctx.orgId],
    );
    if (Number(count.rows[0]?.n ?? 0) >= 200)
      throw new SkillCapError('organization skill cap reached');
    await client.query(
      `INSERT INTO app.skills
        (org_id,id,scope,visibility,owner_user_id,name,description,license,
         compatibility,metadata,body)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        ctx.orgId,
        id,
        input.scope,
        input.visibility,
        ctx.userId,
        input.name,
        input.description,
        input.license,
        input.compatibility,
        input.metadata ? JSON.stringify(input.metadata) : null,
        input.body,
      ],
    );
    const created = await this.byId(tx, id);
    if (!created) throw new Error('Skill insert failed');
    return created;
  }
  async update(
    tx: TenantSession,
    id: string,
    input: Partial<{
      description: string;
      license: string | null;
      compatibility: string | null;
      metadata: Record<string, string> | null;
      body: string;
      visibility: SkillVisibility;
    }>,
  ): Promise<void> {
    const { client } = requireSession(tx);
    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column}=$${params.length}`);
    };
    if (input.description !== undefined) push('description', input.description);
    if (input.license !== undefined) push('license', input.license);
    if (input.compatibility !== undefined)
      push('compatibility', input.compatibility);
    if (input.metadata !== undefined)
      push('metadata', input.metadata ? JSON.stringify(input.metadata) : null);
    if (input.body !== undefined) push('body', input.body);
    if (input.visibility !== undefined) push('visibility', input.visibility);
    if (!sets.length) return;
    params.push(new Date().toISOString());
    sets.push(`updated_at=$${params.length}`);
    params.push(id);
    await client.query(
      `UPDATE app.skills SET ${sets.join(',')} WHERE id=$${params.length}`,
      params,
    );
  }
  async setEnabledInOrg(
    tx: TenantSession,
    id: string,
    enabled: boolean,
  ): Promise<void> {
    const { client } = requireSession(tx);
    await client.query(
      'UPDATE app.skills SET enabled_in_org=$2, updated_at=$3 WHERE id=$1',
      [id, enabled, new Date().toISOString()],
    );
  }
  async remove(tx: TenantSession, id: string): Promise<void> {
    const { client, ctx } = requireSession(tx);
    // Deletion-lane convergence (spec S2/S7): pins and preferences keyed by
    // the custom key cannot span an FK, so they are cleaned inside the same
    // transaction.
    const key = `custom:${id}`;
    await client.query(
      'DELETE FROM app.matter_pinned_skills WHERE org_id=$1 AND skill_key=$2',
      [ctx.orgId, key],
    );
    await client.query(
      'DELETE FROM app.skill_user_preferences WHERE org_id=$1 AND skill_key=$2',
      [ctx.orgId, key],
    );
    await client.query('DELETE FROM app.skills WHERE id=$1', [id]);
  }

  // ---- references ----
  async listReferences(
    tx: TenantSession,
    skillId: string,
  ): Promise<SkillReferenceRecord[]> {
    const { client } = requireSession(tx);
    const result = await client.query(
      `SELECT skill_id,path,content,sort_order,updated_at
       FROM app.skill_references WHERE skill_id=$1
       ORDER BY sort_order, path`,
      [skillId],
    );
    return (
      result.rows as {
        skill_id: string;
        path: string;
        content: string;
        sort_order: number;
        updated_at: string;
      }[]
    ).map((row) => ({
      skillId: row.skill_id,
      path: row.path,
      content: row.content,
      sortOrder: row.sort_order,
      updatedAt: row.updated_at,
    }));
  }
  async upsertReference(
    tx: TenantSession,
    skillId: string,
    input: { path: string; content: string; sortOrder: number },
  ): Promise<void> {
    const { client } = requireSession(tx);
    // Caps (spec S2): at most 12 files and 120,000 chars total per skill.
    const existing = await this.listReferences(tx, skillId);
    const replacing = existing.find((row) => row.path === input.path);
    const countAfter = replacing ? existing.length : existing.length + 1;
    if (countAfter > 12) throw new SkillCapError('reference file cap reached');
    const totalAfter =
      existing.reduce(
        (sum, row) => sum + (row.path === input.path ? 0 : row.content.length),
        0,
      ) + input.content.length;
    if (totalAfter > 120_000)
      throw new SkillCapError('reference total-size cap reached');
    await client.query(
      `INSERT INTO app.skill_references (org_id,skill_id,path,content,sort_order,updated_at)
       VALUES ((SELECT org_id FROM app.skills WHERE id=$1),$1,$2,$3,$4,now())
       ON CONFLICT (org_id,skill_id,path)
       DO UPDATE SET content=excluded.content, sort_order=excluded.sort_order, updated_at=now()`,
      [skillId, input.path, input.content, input.sortOrder],
    );
  }
  async deleteReference(
    tx: TenantSession,
    skillId: string,
    path: string,
  ): Promise<void> {
    const { client } = requireSession(tx);
    await client.query(
      'DELETE FROM app.skill_references WHERE skill_id=$1 AND path=$2',
      [skillId, path],
    );
  }

  // ---- shares ----
  async listShares(
    tx: TenantSession,
    skillId: string,
  ): Promise<
    {
      userId: string;
      email: string;
      displayName: string | null;
      role: SkillRole;
    }[]
  > {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT user_id,email,display_name,role FROM ops.lexon_skill_share_summaries($1,$2,$3)',
      [ctx.orgId, skillId, ctx.userId],
    );
    return (
      result.rows as {
        user_id: string;
        email: string;
        display_name: string | null;
        role: SkillRole;
      }[]
    ).map((row) => ({
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
    }));
  }
  async upsertShare(
    tx: TenantSession,
    skillId: string,
    userId: string,
    role: SkillRole,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.skill_shares (org_id,skill_id,user_id,role,granted_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (org_id,skill_id,user_id)
       DO UPDATE SET role=excluded.role, granted_by=excluded.granted_by`,
      [ctx.orgId, skillId, userId, role, ctx.userId],
    );
  }
  async deleteShare(
    tx: TenantSession,
    skillId: string,
    userId: string,
  ): Promise<void> {
    const { client } = requireSession(tx);
    await client.query(
      'DELETE FROM app.skill_shares WHERE skill_id=$1 AND user_id=$2',
      [skillId, userId],
    );
  }

  // ---- preferences ----
  async getPreference(
    tx: TenantSession,
    skillKey: string,
  ): Promise<boolean | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT enabled FROM app.skill_user_preferences WHERE org_id=$1 AND user_id=$2 AND skill_key=$3',
      [ctx.orgId, ctx.userId, skillKey],
    );
    return result.rows[0] ? (result.rows[0].enabled as boolean) : null;
  }
  async listPreferences(
    tx: TenantSession,
  ): Promise<{ skillKey: string; enabled: boolean }[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT skill_key,enabled FROM app.skill_user_preferences WHERE org_id=$1 AND user_id=$2',
      [ctx.orgId, ctx.userId],
    );
    return (result.rows as { skill_key: string; enabled: boolean }[]).map(
      (row) => ({ skillKey: row.skill_key, enabled: row.enabled }),
    );
  }
  async setPreference(
    tx: TenantSession,
    skillKey: string,
    enabled: boolean,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.skill_user_preferences (org_id,user_id,skill_key,enabled)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (org_id,user_id,skill_key)
       DO UPDATE SET enabled=excluded.enabled, updated_at=now()`,
      [ctx.orgId, ctx.userId, skillKey, enabled],
    );
  }

  // ---- matter pins ----
  async listPins(
    tx: TenantSession,
    projectId: string,
  ): Promise<{ skillKey: string; pinnedByUserId: string }[]> {
    const { client } = requireSession(tx);
    const result = await client.query(
      'SELECT skill_key,pinned_by_user_id FROM app.matter_pinned_skills WHERE project_id=$1 ORDER BY skill_key',
      [projectId],
    );
    return (
      result.rows as { skill_key: string; pinned_by_user_id: string }[]
    ).map((row) => ({
      skillKey: row.skill_key,
      pinnedByUserId: row.pinned_by_user_id,
    }));
  }
  async pin(
    tx: TenantSession,
    projectId: string,
    skillKey: string,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    const existing = await this.listPins(tx, projectId);
    if (
      !existing.some((row) => row.skillKey === skillKey) &&
      existing.length >= 8
    )
      throw new SkillCapError('matter pin cap reached');
    await client.query(
      `INSERT INTO app.matter_pinned_skills (org_id,project_id,skill_key,pinned_by_user_id)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (org_id,project_id,skill_key) DO NOTHING`,
      [ctx.orgId, projectId, skillKey, ctx.userId],
    );
  }
  async unpin(
    tx: TenantSession,
    projectId: string,
    skillKey: string,
  ): Promise<void> {
    const { client } = requireSession(tx);
    await client.query(
      'DELETE FROM app.matter_pinned_skills WHERE project_id=$1 AND skill_key=$2',
      [projectId, skillKey],
    );
  }
}

export class SkillCapError extends Error {}
