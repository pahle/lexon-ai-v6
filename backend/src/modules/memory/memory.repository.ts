import { randomUUID } from 'node:crypto';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type { MemorySource } from '@lexon/contracts';

export type MemoryScopeKey =
  { scope: 'user'; userId: string } | { scope: 'project'; projectId: string };

export interface MemoryItemRecord {
  id: string;
  scope: 'user' | 'project';
  userId: string | null;
  projectId: string | null;
  content: string;
  source: MemorySource;
  sourceChatId: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

type Row = {
  id: string;
  scope: 'user' | 'project';
  user_id: string | null;
  project_id: string | null;
  content: string;
  source: MemorySource;
  source_chat_id: string | null;
  created_by: string;
  updated_by: string;
  created_at: Date | string;
  updated_at: Date | string;
  total_count?: number;
};

function stamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function item(row: Row): MemoryItemRecord {
  return {
    id: row.id,
    scope: row.scope,
    userId: row.user_id,
    projectId: row.project_id,
    content: row.content,
    source: row.source,
    sourceChatId: row.source_chat_id,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: stamp(row.created_at),
    updatedAt: stamp(row.updated_at),
  };
}

function scopeWhere(key: MemoryScopeKey, alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return key.scope === 'user'
    ? {
        sql: `${prefix}scope='user' AND ${prefix}user_id=$2 AND ${prefix}project_id IS NULL`,
        params: [key.userId],
      }
    : {
        sql: `${prefix}scope='project' AND ${prefix}project_id=$2 AND ${prefix}user_id IS NULL`,
        params: [key.projectId],
      };
}

const selectItem = `SELECT id,scope,user_id,project_id,content,source,source_chat_id,
  created_by,updated_by,created_at,updated_at FROM app.memory_items`;

/** Raw SQL memory persistence. Every statement runs inside TenantDatabase's
 * transaction-local org/user claims, so ENABLE+FORCE RLS is the second fence
 * behind these explicit scope predicates. */
export class MemoryRepository {
  async lockScope(tx: TenantSession, key: MemoryScopeKey): Promise<void> {
    const { client, ctx } = requireSession(tx);
    const scopeId = key.scope === 'user' ? key.userId : key.projectId;
    // Cap and exact-count clear decisions are serialized per scope for the
    // duration of the transaction. hashtext collisions only cause harmless
    // false sharing; correctness comes from counting after the lock.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))`,
      [ctx.orgId, `${key.scope}:${scopeId}`],
    );
  }

  async projectAccess(
    tx: TenantSession,
    projectId: string,
  ): Promise<'owner' | 'editor' | 'viewer' | 'none'> {
    const { client, ctx } = requireSession(tx);
    const rows = (
      await client.query(
        `SELECT ops.lexon_project_access($1,$2,$3) AS access`,
        [ctx.orgId, projectId, ctx.userId],
      )
    ).rows as Array<{ access: 'owner' | 'editor' | 'viewer' | 'none' }>;
    return rows[0]?.access ?? 'none';
  }

  async listPage(
    tx: TenantSession,
    key: MemoryScopeKey,
    limit: number,
  ): Promise<{ items: MemoryItemRecord[]; totalCount: number }> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `${selectItem.replace('SELECT id,', 'SELECT (count(*) OVER())::int AS total_count,id,')}
         WHERE org_id=$1 AND ${where.sql}
         ORDER BY updated_at DESC,id DESC
         LIMIT $3`,
        [ctx.orgId, ...where.params, limit],
      )
    ).rows as Row[];
    return {
      items: rows.map(item),
      totalCount: rows[0]?.total_count ?? 0,
    };
  }

  async countItems(tx: TenantSession, key: MemoryScopeKey): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `SELECT count(*)::int AS count FROM app.memory_items
         WHERE org_id=$1 AND ${where.sql}`,
        [ctx.orgId, ...where.params],
      )
    ).rows as Array<{ count: number }>;
    return rows[0]?.count ?? 0;
  }

  async insertItem(
    tx: TenantSession,
    key: MemoryScopeKey,
    input: {
      content: string;
      source: MemorySource;
      actorUserId: string;
      sourceChatId?: string | null;
    },
  ): Promise<MemoryItemRecord> {
    const { client, ctx } = requireSession(tx);
    const id = randomUUID();
    const userId = key.scope === 'user' ? key.userId : null;
    const projectId = key.scope === 'project' ? key.projectId : null;
    const rows = (
      await client.query(
        `INSERT INTO app.memory_items
           (org_id,id,scope,user_id,project_id,content,source,source_chat_id,created_by,updated_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
         RETURNING id,scope,user_id,project_id,content,source,source_chat_id,
           created_by,updated_by,created_at,updated_at`,
        [
          ctx.orgId,
          id,
          key.scope,
          userId,
          projectId,
          input.content,
          input.source,
          input.sourceChatId ?? null,
          input.actorUserId,
        ],
      )
    ).rows as Row[];
    return item(rows[0]!);
  }

  async updateItem(
    tx: TenantSession,
    key: MemoryScopeKey,
    itemId: string,
    input: { content: string; actorUserId: string },
  ): Promise<MemoryItemRecord | null> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `UPDATE app.memory_items
         SET content=$4,updated_by=$5,updated_at=clock_timestamp()
         WHERE org_id=$1 AND ${where.sql} AND id=$3
         RETURNING id,scope,user_id,project_id,content,source,source_chat_id,
           created_by,updated_by,created_at,updated_at`,
        [ctx.orgId, ...where.params, itemId, input.content, input.actorUserId],
      )
    ).rows as Row[];
    return rows[0] ? item(rows[0]) : null;
  }

  async findItemForUpdate(
    tx: TenantSession,
    key: MemoryScopeKey,
    itemId: string,
  ): Promise<MemoryItemRecord | null> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `${selectItem}
         WHERE org_id=$1 AND ${where.sql} AND id=$3
         FOR UPDATE`,
        [ctx.orgId, ...where.params, itemId],
      )
    ).rows as Row[];
    return rows[0] ? item(rows[0]) : null;
  }

  async updateProposalItem(
    tx: TenantSession,
    key: MemoryScopeKey,
    itemId: string,
    input: {
      content: string;
      actorUserId: string;
      sourceChatId: string;
    },
  ): Promise<MemoryItemRecord | null> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `UPDATE app.memory_items
         SET content=$4,source='ai_proposed',source_chat_id=$5,
           updated_by=$6,updated_at=clock_timestamp()
         WHERE org_id=$1 AND ${where.sql} AND id=$3
         RETURNING id,scope,user_id,project_id,content,source,source_chat_id,
           created_by,updated_by,created_at,updated_at`,
        [
          ctx.orgId,
          ...where.params,
          itemId,
          input.content,
          input.sourceChatId,
          input.actorUserId,
        ],
      )
    ).rows as Row[];
    return rows[0] ? item(rows[0]) : null;
  }

  async deleteItem(
    tx: TenantSession,
    key: MemoryScopeKey,
    itemId: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const result = await client.query(
      `DELETE FROM app.memory_items
       WHERE org_id=$1 AND ${where.sql} AND id=$3`,
      [ctx.orgId, ...where.params, itemId],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async clearItems(tx: TenantSession, key: MemoryScopeKey): Promise<number> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const result = await client.query(
      `DELETE FROM app.memory_items
       WHERE org_id=$1 AND ${where.sql}`,
      [ctx.orgId, ...where.params],
    );
    return result.rowCount ?? 0;
  }

  async settings(
    tx: TenantSession,
    key: MemoryScopeKey,
  ): Promise<{ enabled: boolean } | null> {
    const { client, ctx } = requireSession(tx);
    const where = scopeWhere(key);
    const rows = (
      await client.query(
        `SELECT enabled FROM app.memory_settings
         WHERE org_id=$1 AND ${where.sql}`,
        [ctx.orgId, ...where.params],
      )
    ).rows as Array<{ enabled: boolean }>;
    return rows[0] ?? null;
  }

  async upsertSettings(
    tx: TenantSession,
    key: MemoryScopeKey,
    enabled: boolean,
  ): Promise<{ enabled: boolean }> {
    const { client, ctx } = requireSession(tx);
    const userId = key.scope === 'user' ? key.userId : null;
    const projectId = key.scope === 'project' ? key.projectId : null;
    const rows = (
      await client.query(
        `INSERT INTO app.memory_settings(org_id,scope,user_id,project_id,enabled)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT ON CONSTRAINT memory_settings_scope_key
         DO UPDATE SET enabled=EXCLUDED.enabled,updated_at=clock_timestamp()
         RETURNING enabled`,
        [ctx.orgId, key.scope, userId, projectId, enabled],
      )
    ).rows as Array<{ enabled: boolean }>;
    return rows[0]!;
  }
}
