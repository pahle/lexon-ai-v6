import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

export type FolderContainer =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
      ownerUserId: string | null;
    };

export interface FolderRow {
  id: string;
  parentId: string | null;
  name: string;
  directDocumentCount: number;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface FolderDocumentRow {
  id: string;
  projectId: string | null;
  libraryScope: 'personal' | 'firm' | null;
  libraryKind: 'files' | 'templates' | null;
  libraryOwnerUserId: string | null;
  folderId: string | null;
  uploadedByUserId: string;
  displayName: string;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FolderVersionRow {
  documentId: string;
  id: string;
  versionNumber: number;
  status: string;
  stage: string | null;
  reasonCode: string | null;
  mediaType: string;
  sizeBytes: number;
  originalFileName: string;
  ocrState: string;
  ocrPagesDone: number | null;
  ocrPagesTotal: number | null;
  ocrPageLimitTotal: number | null;
  previewState: string;
  pageCount: number | null;
  lowTextPages: number[] | null;
  language: string | null;
  processingAttempts: number;
  createdAt: Date;
  activatedAt: Date | null;
  processedAt: Date | null;
  uploadedByUserId: string;
}

interface FolderQueryRow {
  id: string;
  parent_id: string | null;
  name: string;
  direct_document_count: number;
  created_by_user_id: string;
  created_at: Date;
  updated_at: Date;
}

function mapFolder(row: FolderQueryRow): FolderRow {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    directDocumentCount: Number(row.direct_document_count),
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function containerPredicate(
  container: FolderContainer,
  values: unknown[],
  alias = '',
): string {
  const prefix = alias === '' ? '' : `${alias}.`;
  if (container.kind === 'project') {
    values.push(container.projectId);
    return `${prefix}project_id=$${values.length} AND ${prefix}library_scope IS NULL`;
  }
  values.push(container.scope, container.libraryKind, container.ownerUserId);
  const base = values.length - 2;
  return `${prefix}library_scope=$${base} AND ${prefix}library_kind=$${base + 1} AND ${prefix}library_owner_user_id IS NOT DISTINCT FROM $${base + 2}`;
}

const FOLDER_SELECT = `SELECT f.id,f.parent_id,f.name,
    (SELECT count(*)::int FROM app.documents d
      WHERE d.org_id=f.org_id AND d.folder_id=f.id AND d.deleted_at IS NULL
    ) AS direct_document_count,
    f.created_by_user_id,f.created_at,f.updated_at
  FROM app.folders f`;

export class FolderRepository {
  async projectAccess(
    tx: TenantSession,
    projectId: string,
  ): Promise<'owner' | 'editor' | 'viewer' | 'none'> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query<{
      access: 'owner' | 'editor' | 'viewer' | 'none';
    }>('SELECT ops.lexon_project_access($1,$2,$3) AS access', [
      ctx.orgId,
      projectId,
      ctx.userId,
    ]);
    return result.rows[0]?.access ?? 'none';
  }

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

  async find(
    tx: TenantSession,
    container: FolderContainer,
    folderId: string,
  ): Promise<FolderRow | null> {
    const { client } = requireSession(tx);
    const values: unknown[] = [folderId];
    const predicate = containerPredicate(container, values, 'f');
    const result = await client.query<FolderQueryRow>(
      `${FOLDER_SELECT}
       WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND f.id=$1 AND ${predicate}`,
      values,
    );
    return result.rows[0] ? mapFolder(result.rows[0]) : null;
  }

  async children(
    tx: TenantSession,
    container: FolderContainer,
    parentId: string | null,
  ): Promise<FolderRow[]> {
    const { client } = requireSession(tx);
    const values: unknown[] = [];
    const predicate = containerPredicate(container, values, 'f');
    values.push(parentId);
    const parentParam = `$${values.length}`;
    const result = await client.query<FolderQueryRow>(
      `${FOLDER_SELECT}
       WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND ${predicate} AND f.parent_id IS NOT DISTINCT FROM ${parentParam}
       ORDER BY lower(f.name) ASC,f.id ASC`,
      values,
    );
    return result.rows.map(mapFolder);
  }

  async breadcrumbs(
    tx: TenantSession,
    folderId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    const { client } = requireSession(tx);
    const result = await client.query<{ id: string; name: string }>(
      `WITH RECURSIVE ancestors(id,parent_id,name,depth) AS (
         SELECT f.id,f.parent_id,f.name,1 FROM app.folders f
           WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
             AND f.id=$1
         UNION ALL
         SELECT f.id,f.parent_id,f.name,a.depth+1 FROM app.folders f
           JOIN ancestors a ON f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
             AND f.id=a.parent_id
           WHERE a.depth<10
       ) SELECT id,name FROM ancestors ORDER BY depth DESC`,
      [folderId],
    );
    return result.rows;
  }

  async insert(
    tx: TenantSession,
    container: FolderContainer,
    input: { id: string; parentId: string | null; name: string },
  ): Promise<FolderRow> {
    const { client, ctx } = requireSession(tx);
    const projectId = container.kind === 'project' ? container.projectId : null;
    const scope = container.kind === 'library' ? container.scope : null;
    const kind = container.kind === 'library' ? container.libraryKind : null;
    const owner = container.kind === 'library' ? container.ownerUserId : null;
    const result = await client.query<FolderQueryRow>(
      `INSERT INTO app.folders
         (org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
          parent_id,name,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id,parent_id,name,0::int AS direct_document_count,
         created_by_user_id,created_at,updated_at`,
      [
        ctx.orgId,
        input.id,
        projectId,
        scope,
        kind,
        owner,
        input.parentId,
        input.name,
        ctx.userId,
      ],
    );
    return mapFolder(result.rows[0]!);
  }

  async rename(
    tx: TenantSession,
    folderId: string,
    name: string,
  ): Promise<FolderRow | null> {
    const { client } = requireSession(tx);
    const result = await client.query<FolderQueryRow>(
      `UPDATE app.folders f SET name=$2,updated_at=clock_timestamp()
       WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND f.id=$1
       RETURNING f.id,f.parent_id,f.name,
         (SELECT count(*)::int FROM app.documents d
           WHERE d.org_id=f.org_id AND d.folder_id=f.id AND d.deleted_at IS NULL
         ) AS direct_document_count,
         f.created_by_user_id,f.created_at,f.updated_at`,
      [folderId, name],
    );
    return result.rows[0] ? mapFolder(result.rows[0]) : null;
  }

  async documentsInLevel(
    tx: TenantSession,
    container: FolderContainer,
    input: {
      folderId: string | null;
      sort: 'name' | 'uploaded';
      cursor?: { sortKey: string; id: string };
      limit: number;
    },
  ): Promise<FolderDocumentRow[]> {
    const { client } = requireSession(tx);
    const values: unknown[] = [];
    const predicate = containerPredicate(container, values, 'd');
    values.push(input.folderId);
    const folderParam = `$${values.length}`;
    let filter = '';
    if (input.cursor !== undefined) {
      values.push(input.cursor.sortKey, input.cursor.id);
      const keyParam = `$${values.length - 1}`;
      const idParam = `$${values.length}`;
      filter =
        input.sort === 'name'
          ? ` AND (lower(d.display_name),d.id) > (${keyParam},${idParam}::uuid)`
          : ` AND (d.created_at,d.id) < (${keyParam}::timestamptz,${idParam}::uuid)`;
    }
    values.push(input.limit + 1);
    const order =
      input.sort === 'name'
        ? 'lower(d.display_name) ASC,d.id ASC'
        : 'd.created_at DESC,d.id DESC';
    const result = await client.query<{
      id: string;
      project_id: string | null;
      library_scope: 'personal' | 'firm' | null;
      library_kind: 'files' | 'templates' | null;
      library_owner_user_id: string | null;
      folder_id: string | null;
      uploaded_by_user_id: string;
      display_name: string;
      version_count: number;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT d.id,d.project_id,d.library_scope,d.library_kind,d.library_owner_user_id,
              d.folder_id,d.uploaded_by_user_id,d.display_name,
              d.version_count,d.created_at,d.updated_at
       FROM app.documents d
       WHERE d.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND ${predicate} AND d.folder_id IS NOT DISTINCT FROM ${folderParam}
         ${filter}
       ORDER BY ${order}
       LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      libraryScope: row.library_scope,
      libraryKind: row.library_kind,
      libraryOwnerUserId: row.library_owner_user_id,
      folderId: row.folder_id,
      uploadedByUserId: row.uploaded_by_user_id,
      displayName: row.display_name,
      versionCount: row.version_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  /** Batch-fetch the LATEST version per document. documents.current_version_id
   * is the ready activation pointer, so joining it here hides every scanning,
   * converting, extracting, or failed first version and the browser stops
   * polling before the pipeline can ever become visible. */
  async currentVersions(
    tx: TenantSession,
    documentIds: readonly string[],
  ): Promise<Map<string, FolderVersionRow>> {
    const map = new Map<string, FolderVersionRow>();
    if (documentIds.length === 0) return map;
    const { client } = requireSession(tx);
    const result = await client.query<{
      document_id: string;
      id: string;
      version_number: number;
      status: string;
      stage: string | null;
      reason_code: string | null;
      media_type: string;
      size_bytes: string;
      original_file_name: string;
      ocr_state: string;
      ocr_pages_done: number | null;
      ocr_pages_total: number | null;
      ocr_page_limit_total: number | null;
      preview_state: string;
      page_count: number | null;
      low_text_pages: number[] | null;
      language: string | null;
      processing_attempts: number;
      created_at: Date;
      activated_at: Date | null;
      processed_at: Date | null;
      created_by_user_id: string;
    }>(
      `SELECT DISTINCT ON (v.document_id)
              v.document_id,v.id,v.version_number,v.status,v.stage,v.reason_code,
              v.media_type,v.size_bytes,v.original_file_name,v.ocr_state,
              v.ocr_pages_done,v.ocr_pages_total,v.ocr_page_limit_total,
              v.preview_state,v.page_count,v.low_text_pages,v.language,
              v.processing_attempts,v.created_at,v.activated_at,v.processed_at,
              v.created_by_user_id
       FROM app.document_versions v
       WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND v.document_id=ANY($1::uuid[])
       ORDER BY v.document_id,v.version_number DESC`,
      [[...documentIds]],
    );
    for (const row of result.rows)
      map.set(row.document_id, {
        documentId: row.document_id,
        id: row.id,
        versionNumber: row.version_number,
        status: row.status,
        stage: row.stage,
        reasonCode: row.reason_code,
        mediaType: row.media_type,
        sizeBytes: Number(row.size_bytes),
        originalFileName: row.original_file_name,
        ocrState: row.ocr_state,
        ocrPagesDone: row.ocr_pages_done,
        ocrPagesTotal: row.ocr_pages_total,
        ocrPageLimitTotal: row.ocr_page_limit_total,
        previewState: row.preview_state,
        pageCount: row.page_count,
        lowTextPages: row.low_text_pages,
        language: row.language,
        processingAttempts: row.processing_attempts,
        createdAt: row.created_at,
        activatedAt: row.activated_at,
        processedAt: row.processed_at,
        uploadedByUserId: row.created_by_user_id,
      });
    return map;
  }
}
