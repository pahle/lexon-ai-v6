import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

export type UploadContainer =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      ownerUserId: string | null;
    };

export interface FolderRecord {
  id: string;
  parentId: string | null;
  name: string;
  depth: number;
}

interface FolderDbRow {
  id: string;
  parent_id: string | null;
  name: string;
  project_id: string | null;
  library_scope: 'personal' | 'firm' | null;
  library_kind: 'files' | 'templates' | null;
  library_owner_user_id: string | null;
}

function sameContainer(row: FolderDbRow, container: UploadContainer): boolean {
  if (container.kind === 'project')
    return row.project_id === container.projectId && row.library_scope === null;
  return (
    row.project_id === null &&
    row.library_scope === container.scope &&
    row.library_kind === container.libraryKind &&
    row.library_owner_user_id === container.ownerUserId
  );
}

export function containerColumns(container: UploadContainer) {
  return {
    projectId: container.kind === 'project' ? container.projectId : null,
    libraryScope: container.kind === 'library' ? container.scope : null,
    libraryKind: container.kind === 'library' ? container.libraryKind : null,
    libraryOwnerUserId:
      container.kind === 'library' ? container.ownerUserId : null,
  };
}

function containerPredicate(
  container: UploadContainer,
  values: unknown[],
  alias: string,
): string {
  if (container.kind === 'project') {
    values.push(container.projectId);
    return `${alias}.project_id=$${values.length} AND ${alias}.library_scope IS NULL`;
  }
  values.push(container.scope, container.libraryKind, container.ownerUserId);
  const base = values.length - 2;
  return `${alias}.library_scope=$${base} AND ${alias}.library_kind=$${base + 1} AND ${alias}.library_owner_user_id IS NOT DISTINCT FROM $${base + 2}`;
}

export class UploadDirectoryRepository {
  async libraryAccess(
    tx: TenantSession,
    input: {
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      ownerUserId: string | null;
    },
  ): Promise<'owner' | 'viewer' | 'none'> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ access: 'owner' | 'viewer' | 'none' }>(
      'SELECT ops.lexon_library_access($1,$2,$3,$4,$5) AS access',
      [
        ctx.orgId,
        input.scope,
        input.libraryKind,
        input.ownerUserId,
        ctx.userId,
      ],
    );
    return result.rows[0]?.access ?? 'none';
  }

  async #row(
    tx: TenantSession,
    folderId: string,
    forUpdate = false,
  ): Promise<FolderDbRow | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<FolderDbRow>(
      `SELECT id,parent_id,name,project_id,library_scope,library_kind,library_owner_user_id
         FROM app.folders WHERE org_id=$1 AND id=$2${forUpdate ? ' FOR UPDATE' : ''}`,
      [ctx.orgId, folderId],
    );
    return result.rows[0] ?? null;
  }

  async #depth(tx: TenantSession, row: FolderDbRow): Promise<number> {
    const { client, ctx } = requireSession(tx);
    let depth = 1;
    let parent = row.parent_id;
    while (parent !== null && depth <= 10) {
      const result = await client.query<{ parent_id: string | null }>(
        'SELECT parent_id FROM app.folders WHERE org_id=$1 AND id=$2',
        [ctx.orgId, parent],
      );
      if (!result.rows[0]) break;
      depth += 1;
      parent = result.rows[0].parent_id;
    }
    return depth;
  }

  async #record(tx: TenantSession, row: FolderDbRow): Promise<FolderRecord> {
    return {
      id: row.id,
      parentId: row.parent_id,
      name: row.name,
      depth: await this.#depth(tx, row),
    };
  }

  async folderInContainer(
    tx: TenantSession,
    container: UploadContainer,
    folderId: string,
  ): Promise<FolderRecord | null> {
    const row = await this.#row(tx, folderId);
    return row && sameContainer(row, container) ? this.#record(tx, row) : null;
  }

  async lockFolderInContainer(
    tx: TenantSession,
    container: UploadContainer,
    folderId: string,
  ): Promise<FolderRecord | null> {
    const row = await this.#row(tx, folderId, true);
    return row && sameContainer(row, container) ? this.#record(tx, row) : null;
  }

  async lockContainerRoot(
    tx: TenantSession,
    container: UploadContainer,
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    const identity =
      container.kind === 'project'
        ? `project:${container.projectId}`
        : `library:${container.scope}:${container.libraryKind}:${container.ownerUserId ?? 'firm'}`;
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `lexon.folder-root:${ctx.orgId}:${identity}`,
    ]);
  }

  async childFolderInContainer(
    tx: TenantSession,
    container: UploadContainer,
    parentId: string | null,
    name: string,
  ): Promise<FolderRecord | null> {
    const { client, ctx } = requireSession(tx);
    const values: unknown[] = [ctx.orgId, parentId, name];
    const predicate = containerPredicate(container, values, 'f');
    const result = await client.query<FolderDbRow>(
      `SELECT f.id,f.parent_id,f.name,f.project_id,f.library_scope,f.library_kind,
              f.library_owner_user_id
         FROM app.folders f
        WHERE f.org_id=$1 AND f.parent_id IS NOT DISTINCT FROM $2
          AND f.name=$3 AND ${predicate}
        ORDER BY f.id LIMIT 1`,
      values,
    );
    return result.rows[0] ? this.#record(tx, result.rows[0]) : null;
  }

  async insertFolder(
    tx: TenantSession,
    container: UploadContainer,
    input: { id: string; parentId: string | null; name: string; depth: number },
  ): Promise<FolderRecord> {
    const { client, ctx } = requireSession(tx);
    const columns = containerColumns(container);
    await client.query(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        ctx.orgId,
        input.id,
        columns.projectId,
        columns.libraryScope,
        columns.libraryKind,
        columns.libraryOwnerUserId,
        input.parentId,
        input.name,
        ctx.userId,
      ],
    );
    return {
      id: input.id,
      parentId: input.parentId,
      name: input.name,
      depth: input.depth,
    };
  }

  async hasCompletedSiblingRoot(
    tx: TenantSession,
    sessionId: string,
    rootName: string,
  ): Promise<boolean> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{ count: string }>(
      `SELECT count(*) FROM app.document_upload_session_files
        WHERE org_id=$1 AND session_id=$2 AND state='completed'
          AND split_part(relative_path,'/',1)=$3`,
      [ctx.orgId, sessionId, rootName],
    );
    return Number(result.rows[0]?.count ?? 0) > 0;
  }
}
