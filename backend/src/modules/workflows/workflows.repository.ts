// F10 task 3 — workflows persistence. Raw SQL inside TenantDatabase's
// transaction-local claims; ENABLE+FORCE RLS is the second fence (0088/0089).
// Mirrors memory.repository.ts conventions.
import { randomUUID } from 'node:crypto';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type {
  WorkflowRole,
  WorkflowScope,
  WorkflowVisibility,
} from '@lexon/contracts';

export interface WorkflowRecord {
  id: string;
  scope: WorkflowScope;
  visibility: WorkflowVisibility;
  createdBy: string;
  slug: string;
  title: string;
  description: string | null;
  instructions: string;
  practiceArea: string | null;
  jurisdictions: string[];
  language: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowShareRecord {
  userId: string;
  email: string;
  displayName: string | null;
  role: WorkflowRole;
  createdAt: string;
}

export type WorkflowAccess = 'owner' | 'editor' | 'viewer' | 'none';

type Row = {
  id: string;
  scope: WorkflowScope;
  visibility: WorkflowVisibility;
  created_by: string;
  slug: string;
  title: string;
  description: string | null;
  instructions: string;
  practice_area: string | null;
  jurisdictions: unknown;
  language: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

function stamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function workflow(row: Row): WorkflowRecord {
  return {
    id: row.id,
    scope: row.scope,
    visibility: row.visibility,
    createdBy: row.created_by,
    slug: row.slug,
    title: row.title,
    description: row.description,
    instructions: row.instructions,
    practiceArea: row.practice_area,
    jurisdictions: Array.isArray(row.jurisdictions)
      ? (row.jurisdictions as string[])
      : [],
    language: row.language,
    createdAt: stamp(row.created_at),
    updatedAt: stamp(row.updated_at),
  };
}

const selectWorkflow = `SELECT id,scope,visibility,created_by,slug,title,description,
  instructions,practice_area,jurisdictions,language,created_at,updated_at
  FROM app.workflows`;

export class WorkflowsRepository {
  /** Claims-bound access resolution through the 0088 security definer. */
  /** RLS-protected title read — null doubles as the invisible-binding signal
   * for quick-action silent-drop hydration. */
  async workflowTitle(tx: TenantSession, id: string): Promise<string | null> {
    const { client } = requireSession(tx);
    const result = await client.query(
      'SELECT title FROM app.workflows WHERE id=$1',
      [id],
    );
    return (result.rows[0]?.title as string) ?? null;
  }

  async workflowAccess(
    tx: TenantSession,
    workflowId: string,
  ): Promise<WorkflowAccess> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT ops.lexon_workflow_access($1,$2,$3) AS access`,
      [ctx.orgId, workflowId, ctx.userId],
    );
    return (result.rows[0]?.access ?? 'none') as WorkflowAccess;
  }

  async byId(tx: TenantSession, id: string): Promise<WorkflowRecord | null> {
    const { client } = requireSession(tx);
    const result = await client.query(`${selectWorkflow} WHERE id=$1`, [id]);
    return result.rows[0] ? workflow(result.rows[0] as Row) : null;
  }

  async listRows(
    tx: TenantSession,
    filters: {
      scope?: WorkflowScope | undefined;
      query?: string | undefined;
      practiceArea?: string | undefined;
      jurisdiction?: string | undefined;
    },
  ): Promise<WorkflowRecord[]> {
    const { client } = requireSession(tx);
    const where: string[] = [];
    const params: unknown[] = [];
    if (filters.scope) {
      params.push(filters.scope);
      where.push(`scope=$${params.length}`);
    }
    if (filters.practiceArea) {
      params.push(filters.practiceArea);
      where.push(`practice_area=$${params.length}`);
    }
    if (filters.jurisdiction) {
      params.push(JSON.stringify([filters.jurisdiction]));
      where.push(`jurisdictions @> $${params.length}::jsonb`);
    }
    if (filters.query) {
      params.push(`%${filters.query.toLowerCase()}%`);
      where.push(
        `(lower(title) LIKE $${params.length} OR lower(coalesce(description,'')) LIKE $${params.length})`,
      );
    }
    const sql =
      selectWorkflow +
      (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
      ' ORDER BY updated_at DESC, id';
    const result = await client.query(sql, params);
    return (result.rows as Row[]).map(workflow);
  }

  async insert(
    tx: TenantSession,
    input: {
      scope: WorkflowScope;
      visibility: WorkflowVisibility;
      slug: string;
      title: string;
      description: string | null;
      instructions: string;
      practiceArea: string | null;
      jurisdictions: string[];
      language: string | null;
    },
  ): Promise<WorkflowRecord> {
    const { client, ctx } = requireSession(tx);
    const id = randomUUID();
    await client.query(
      `INSERT INTO app.workflows
        (org_id,id,scope,visibility,created_by,slug,title,description,instructions,
         practice_area,jurisdictions,language)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        ctx.orgId,
        id,
        input.scope,
        input.visibility,
        ctx.userId,
        input.slug,
        input.title,
        input.description,
        input.instructions,
        input.practiceArea,
        JSON.stringify(input.jurisdictions),
        input.language,
      ],
    );
    // No RETURNING: postgres applies the SELECT policy to returned rows
    // mid-statement, before the access definer can see the row (same-command
    // snapshot). Plain insert + separate select-back is the RLS-safe shape.
    const row = await this.byId(tx, id);
    if (!row) throw new Error('workflow insert did not round-trip');
    return row;
  }

  async update(
    tx: TenantSession,
    id: string,
    patch: Partial<{
      slug: string;
      title: string;
      description: string | null;
      instructions: string;
      practiceArea: string | null;
      jurisdictions: string[];
      language: string | null;
      visibility: WorkflowVisibility;
    }>,
  ): Promise<WorkflowRecord | null> {
    const { client } = requireSession(tx);
    const sets: string[] = [];
    const params: unknown[] = [id];
    const push = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column}=$${params.length}`);
    };
    if (patch.slug !== undefined) push('slug', patch.slug);
    if (patch.title !== undefined) push('title', patch.title);
    if (patch.description !== undefined) push('description', patch.description);
    if (patch.instructions !== undefined)
      push('instructions', patch.instructions);
    if (patch.practiceArea !== undefined)
      push('practice_area', patch.practiceArea);
    if (patch.jurisdictions !== undefined)
      push('jurisdictions', JSON.stringify(patch.jurisdictions));
    if (patch.language !== undefined) push('language', patch.language);
    if (patch.visibility !== undefined) push('visibility', patch.visibility);
    if (!sets.length) return this.byId(tx, id);
    sets.push('updated_at=clock_timestamp()');
    await client.query(
      `UPDATE app.workflows SET ${sets.join(',')} WHERE id=$1`,
      params,
    );
    return this.byId(tx, id);
  }

  async remove(tx: TenantSession, id: string): Promise<void> {
    const { client } = requireSession(tx);
    await client.query('DELETE FROM app.workflows WHERE id=$1', [id]);
  }

  /** Org kind ('team'|'personal') — scope creation rules depend on it. */
  async orgKind(tx: TenantSession): Promise<string> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT kind FROM auth.organization WHERE id=$1',
      [ctx.orgId],
    );
    return (result.rows[0] as { kind: string } | undefined)?.kind ?? 'personal';
  }

  /** Org-membership check for share grants. */
  async isMember(tx: TenantSession, userId: string): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      'SELECT ops.lexon_org_member($1,$2) AS member',
      [ctx.orgId, userId],
    );
    return Boolean((result.rows[0] as { member: boolean } | undefined)?.member);
  }

  async slugTaken(
    tx: TenantSession,
    scope: WorkflowScope,
    slug: string,
    exceptId?: string,
  ): Promise<boolean> {
    const { client } = requireSession(tx);
    const result = await client.query(
      `SELECT 1 FROM app.workflows WHERE scope=$1 AND slug=$2 AND id<>$3 LIMIT 1`,
      [scope, slug, exceptId ?? randomUUID()],
    );
    return result.rowCount !== 0;
  }

  async countCustom(tx: TenantSession): Promise<number> {
    const { client } = requireSession(tx);
    const result = await client.query(
      'SELECT count(*)::int AS n FROM app.workflows',
    );
    return (result.rows[0] as { n: number }).n;
  }

  async upsertShare(
    tx: TenantSession,
    workflowId: string,
    userId: string,
    role: Exclude<WorkflowRole, 'owner'>,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.workflow_shares (org_id,workflow_id,user_id,role)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (org_id,workflow_id,user_id)
       DO UPDATE SET role=$4,updated_at=clock_timestamp()`,
      [ctx.orgId, workflowId, userId, role],
    );
  }

  async deleteShare(
    tx: TenantSession,
    workflowId: string,
    userId: string,
  ): Promise<boolean> {
    const { client } = requireSession(tx);
    const result = await client.query(
      'DELETE FROM app.workflow_shares WHERE workflow_id=$1 AND user_id=$2',
      [workflowId, userId],
    );
    return result.rowCount !== 0;
  }

  async shares(
    tx: TenantSession,
    workflowId: string,
  ): Promise<WorkflowShareRecord[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT user_id,email,display_name,role,created_at
       FROM ops.lexon_workflow_share_summaries($1,$2,$3)`,
      [ctx.orgId, workflowId, ctx.userId],
    );
    return (
      result.rows as Array<{
        user_id: string;
        email: string;
        display_name: string | null;
        role: WorkflowRole;
        created_at: Date | string;
      }>
    ).map((row) => ({
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      createdAt: stamp(row.created_at),
    }));
  }

  async quickActions(tx: TenantSession): Promise<
    Array<{
      id: string;
      workflowId: string;
      name: string;
      prompt: string | null;
      requiresDocument: boolean;
      enabled: boolean;
      sortOrder: number;
    }>
  > {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT id,workflow_id,name,prompt,requires_document,enabled,sort_order
       FROM app.quick_actions WHERE user_id=$1 ORDER BY sort_order,id`,
      [ctx.userId],
    );
    return (result.rows as Array<Record<string, unknown>>).map((row) => ({
      id: row.id as string,
      workflowId: row.workflow_id as string,
      name: row.name as string,
      prompt: row.prompt as string | null,
      requiresDocument: row.requires_document as boolean,
      enabled: row.enabled as boolean,
      sortOrder: row.sort_order as number,
    }));
  }

  async insertQuickAction(
    tx: TenantSession,
    input: {
      workflowId: string;
      name: string;
      prompt: string | null;
      requiresDocument: boolean;
      enabled: boolean;
      sortOrder: number;
      /** Copy-on-write materialization reuses the synthesized default id
       * (the binding workflow id) so client-side references survive. */
      id?: string;
    },
  ) {
    const { client, ctx } = requireSession(tx);
    const id = input.id ?? randomUUID();
    await client.query(
      `INSERT INTO app.quick_actions
        (org_id,user_id,id,workflow_id,name,prompt,requires_document,enabled,sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        ctx.orgId,
        ctx.userId,
        id,
        input.workflowId,
        input.name,
        input.prompt,
        input.requiresDocument,
        input.enabled,
        input.sortOrder,
      ],
    );
    const rows = await this.quickActions(tx);
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error('quick action insert did not round-trip');
    return row;
  }

  async updateQuickAction(
    tx: TenantSession,
    id: string,
    patch: Partial<{
      workflowId: string;
      name: string;
      prompt: string | null;
      enabled: boolean;
      sortOrder: number;
    }>,
  ) {
    const { client } = requireSession(tx);
    const sets: string[] = [];
    const params: unknown[] = [id];
    const push = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column}=$${params.length}`);
    };
    if (patch.workflowId !== undefined) push('workflow_id', patch.workflowId);
    if (patch.name !== undefined) push('name', patch.name);
    if (patch.prompt !== undefined) push('prompt', patch.prompt);
    if (patch.enabled !== undefined) push('enabled', patch.enabled);
    if (patch.sortOrder !== undefined) push('sort_order', patch.sortOrder);
    if (sets.length) {
      sets.push('updated_at=clock_timestamp()');
      await client.query(
        `UPDATE app.quick_actions SET ${sets.join(',')} WHERE id=$1`,
        params,
      );
    }
    const rows = await this.quickActions(tx);
    return rows.find((r) => r.id === id) ?? null;
  }

  async deleteQuickAction(tx: TenantSession, id: string): Promise<void> {
    const { client } = requireSession(tx);
    await client.query('DELETE FROM app.quick_actions WHERE id=$1', [id]);
  }
}
