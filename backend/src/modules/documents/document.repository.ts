import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

/** Tenant-scoped document reads for the manage API. Every query runs inside
 * the caller's tenant session — RLS is the first fence — and the service
 * layer applies the role rules on top. Tombstoned rows are invisible to the
 * app lane by policy, so no explicit deleted_at predicate is needed here. */

export interface DocumentRow {
  id: string;
  projectId: string;
  uploadedByUserId: string;
  displayName: string;
  currentVersionId: string | null;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LibraryDocumentRow {
  id: string;
  projectId: null;
  folderId: string | null;
  uploadedByUserId: string;
  displayName: string;
  currentVersionId: string | null;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionRow {
  id: string;
  versionNumber: number;
  status: string;
  stage: string | null;
  reasonCode: string | null;
  mediaType: string;
  sizeBytes: number;
  originalFileName: string;
  objectKey: string | null;
  ocrArtifactObjectId: string | null;
  convertedPdfObjectId: string | null;
  previewRenditionObjectId: string | null;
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

/** Row shape shared by every document_versions projection in this
 * repository. */
interface VersionQueryRow {
  id: string;
  version_number: number;
  status: string;
  stage: string | null;
  reason_code: string | null;
  media_type: string;
  size_bytes: string;
  original_file_name: string;
  object_key: string | null;
  ocr_artifact_object_id: string | null;
  converted_pdf_object_id: string | null;
  preview_rendition_object_id: string | null;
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
}

const VERSION_COLUMNS = `id, version_number, status, stage, reason_code, media_type,
       size_bytes, original_file_name, object_key, ocr_artifact_object_id,
       converted_pdf_object_id, preview_rendition_object_id, ocr_state,
       ocr_pages_done, ocr_pages_total, ocr_page_limit_total, preview_state,
       page_count,
       low_text_pages, language, processing_attempts, created_at,
       activated_at, processed_at, created_by_user_id`;

function mapVersionRow(row: VersionQueryRow): DocumentVersionRow {
  return {
    id: row.id,
    versionNumber: row.version_number,
    status: row.status,
    stage: row.stage,
    reasonCode: row.reason_code,
    mediaType: row.media_type,
    sizeBytes: Number(row.size_bytes),
    originalFileName: row.original_file_name,
    objectKey: row.object_key,
    ocrArtifactObjectId: row.ocr_artifact_object_id,
    convertedPdfObjectId: row.converted_pdf_object_id,
    previewRenditionObjectId: row.preview_rendition_object_id,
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
  } as DocumentVersionRow;
}

export class DocumentRepository {
  async projectAccess(
    tx: TenantSession,
    projectId: string,
  ): Promise<{ access: 'owner' | 'editor' | 'viewer' } | null> {
    const { client } = requireSession(tx);
    const result = await client.query<{
      access: 'owner' | 'editor' | 'viewer';
    }>(
      `SELECT access FROM (
         SELECT 'owner'::text AS access FROM app.projects p
           WHERE p.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
             AND p.id=$1 AND p.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
         UNION ALL
         SELECT m.role FROM app.project_members m
           WHERE m.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
             AND m.project_id=$1 AND m.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
       ) lanes LIMIT 1`,
      [projectId],
    );
    return result.rows[0] ?? null;
  }

  async documentInProject(
    tx: TenantSession,
    input: { projectId: string; documentId: string },
  ): Promise<DocumentRow | null> {
    const { client } = requireSession(tx);
    const result = await client.query<{
      id: string;
      project_id: string;
      uploaded_by_user_id: string;
      display_name: string;
      current_version_id: string | null;
      version_count: number;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, project_id, uploaded_by_user_id, display_name,
              current_version_id, version_count, created_at, updated_at
       FROM app.documents
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND project_id=$1 AND id=$2`,
      [input.projectId, input.documentId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      projectId: row.project_id,
      uploadedByUserId: row.uploaded_by_user_id,
      displayName: row.display_name,
      currentVersionId: row.current_version_id,
      versionCount: row.version_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** Keyset-paginated project list. Sorts mirror the index design from
   * 0053: name ascends over lower(display_name), uploaded descends over
   * created_at — both with the id tiebreaker, so cursors are stable under
   * concurrent inserts. Search is a case-insensitive substring match on the
   * display name with LIKE metacharacters escaped. */
  async listInProject(
    tx: TenantSession,
    input: {
      projectId: string;
      query?: string;
      sort: 'name' | 'uploaded';
      cursor?: { sortKey: string; id: string };
      limit: number;
    },
  ): Promise<DocumentRow[]> {
    const { client } = requireSession(tx);
    const values: unknown[] = [input.projectId];
    let filter = '';
    if (input.query !== undefined) {
      values.push(`%${input.query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
      filter += ` AND lower(display_name) LIKE lower($${values.length})`;
    }
    if (input.cursor !== undefined) {
      values.push(input.cursor.sortKey, input.cursor.id);
      const keyParam = `$${values.length - 1}`;
      const idParam = `$${values.length}`;
      filter +=
        input.sort === 'name'
          ? ` AND (lower(display_name), id) > (${keyParam}, ${idParam}::uuid)`
          : ` AND (created_at, id) < (${keyParam}::timestamptz, ${idParam}::uuid)`;
    }
    values.push(input.limit + 1);
    const order =
      input.sort === 'name'
        ? 'lower(display_name) ASC, id ASC'
        : 'created_at DESC, id DESC';
    const result = await client.query<{
      id: string;
      project_id: string;
      uploaded_by_user_id: string;
      display_name: string;
      current_version_id: string | null;
      version_count: number;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, project_id, uploaded_by_user_id, display_name,
              current_version_id, version_count, created_at, updated_at
       FROM app.documents
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND project_id=$1
         ${filter}
       ORDER BY ${order}
       LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      uploadedByUserId: row.uploaded_by_user_id,
      displayName: row.display_name,
      currentVersionId: row.current_version_id,
      versionCount: row.version_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  /** Flat keyset-paginated library list. There is deliberately no folder_id
   * predicate here: F7.2 filename search is collection-wide regardless of the
   * folder tree. Folder-scoped listing is task 3 scope; this method's minimal
   * no-query lane exists only so the search endpoint shares one stable flat
   * ordering until that contract lands. The ordering and cursor shape mirror
   * the matter list's uploaded lane exactly (created_at/id descending,
   * limit+1). */
  async listInLibrary(
    tx: TenantSession,
    input: {
      scope: 'personal' | 'firm';
      kind: 'files' | 'templates';
      ownerUserId: string | null;
      query?: string;
      documentId?: string;
      mediaTypes?: readonly string[];
      cursor?: { sortKey: string; id: string };
      limit: number;
    },
  ): Promise<LibraryDocumentRow[]> {
    const { client } = requireSession(tx);
    const values: unknown[] = [input.scope, input.kind, input.ownerUserId];
    let filter = '';
    if (input.query !== undefined) {
      values.push(`%${input.query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
      filter += ` AND lower(d.display_name) LIKE lower($${values.length})`;
    }
    if (input.documentId !== undefined) {
      values.push(input.documentId);
      filter += ` AND d.id=$${values.length}::uuid`;
    }
    if (input.mediaTypes !== undefined) {
      values.push([...input.mediaTypes]);
      filter += ` AND (
        SELECT latest.media_type
        FROM app.document_versions latest
        WHERE latest.org_id=d.org_id
          AND latest.document_id=d.id
        ORDER BY latest.version_number DESC
        LIMIT 1
      ) = ANY($${values.length}::text[])`;
    }
    if (input.cursor !== undefined) {
      values.push(input.cursor.sortKey, input.cursor.id);
      const keyParam = `$${values.length - 1}`;
      const idParam = `$${values.length}`;
      filter += ` AND (d.created_at, d.id) < (${keyParam}::timestamptz, ${idParam}::uuid)`;
    }
    values.push(input.limit + 1);
    const result = await client.query<{
      id: string;
      project_id: null;
      folder_id: string | null;
      uploaded_by_user_id: string;
      display_name: string;
      current_version_id: string | null;
      version_count: number;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT d.id, d.project_id, d.folder_id, d.uploaded_by_user_id,
              d.display_name, d.current_version_id, d.version_count,
              d.created_at, d.updated_at
       FROM app.documents d
       WHERE d.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND d.project_id IS NULL
         AND d.library_scope=$1
         AND d.library_kind=$2
         AND d.library_owner_user_id IS NOT DISTINCT FROM $3::uuid
         ${filter}
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT $${values.length}`,
      values,
    );
    return result.rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      folderId: row.folder_id,
      uploadedByUserId: row.uploaded_by_user_id,
      displayName: row.display_name,
      currentVersionId: row.current_version_id,
      versionCount: row.version_count,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  /** First-view audit through the 0062 definer — the application role
   * cannot read the append-only audit log, so the dedupe check-and-insert
   * is atomic inside the definer. */
  async recordFirstView(
    tx: TenantSession,
    input: {
      sessionId: string;
      documentId: string;
      documentVersionId: string;
      container:
        | { projectId: string }
        | {
            libraryScope: 'personal' | 'firm';
            libraryKind: 'files' | 'templates';
          };
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    const projectId =
      'projectId' in input.container ? input.container.projectId : null;
    const libraryScope =
      'libraryScope' in input.container ? input.container.libraryScope : null;
    const libraryKind =
      'libraryKind' in input.container ? input.container.libraryKind : null;
    await client.query(
      'SELECT ops.document_record_first_view($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        ctx.orgId,
        ctx.userId,
        input.sessionId,
        projectId,
        input.documentId,
        input.documentVersionId,
        libraryScope,
        libraryKind,
      ],
    );
  }

  async versionOfDocument(
    tx: TenantSession,
    input: { documentId: string; versionNumber: number },
  ): Promise<DocumentVersionRow | null> {
    const rows = await this.#versionRows(tx, {
      documentId: input.documentId,
      versionNumber: input.versionNumber,
    });
    return rows[0] ?? null;
  }

  /** Every version of the document in version-number order. RLS scopes rows
   * to the caller's tenant lane; versions of tombstoned documents are
   * invisible at the database level. */
  async versionsOfDocument(
    tx: TenantSession,
    input: { documentId: string },
  ): Promise<DocumentVersionRow[]> {
    return this.#versionRows(tx, { documentId: input.documentId });
  }

  async #versionRows(
    tx: TenantSession,
    input: { documentId: string; versionNumber?: number },
  ): Promise<DocumentVersionRow[]> {
    const { client } = requireSession(tx);
    const result = await client.query<VersionQueryRow>(
      `SELECT ${VERSION_COLUMNS}
       FROM app.document_versions
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND document_id=$1
         ${input.versionNumber !== undefined ? 'AND version_number=$2' : ''}
       ORDER BY version_number ASC`,
      input.versionNumber !== undefined
        ? [input.documentId, input.versionNumber]
        : [input.documentId],
    );
    return result.rows.map((row) => mapVersionRow(row));
  }

  /** Batch-fetch version rows by id — list/detail embed current-version
   * summaries without per-row queries. */
  async versionsByIds(
    tx: TenantSession,
    ids: readonly string[],
  ): Promise<DocumentVersionRow[]> {
    if (ids.length === 0) return [];
    const { client } = requireSession(tx);
    const result = await client.query<VersionQueryRow>(
      `SELECT ${VERSION_COLUMNS}
       FROM app.document_versions
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND id = ANY($1::uuid[])`,
      [ids],
    );
    return result.rows.map((row) => mapVersionRow(row));
  }

  /** Low-confidence OCR page numbers per version, batched for the list and
   * detail lanes. The user-lane SELECT policies on document_version_ocr_pages
   * scope rows to versions the caller may see through either container arm
   * (0065, container-split in 0082), so the query carries no extra access
   * predicate — the page numbers are reading-copy metadata, never content.
   * Bounded by the 500-page OCR cap. */
  async ocrLowConfidencePagesByVersionIds(
    tx: TenantSession,
    ids: readonly string[],
  ): Promise<Map<string, number[]>> {
    const map = new Map<string, number[]>();
    if (ids.length === 0) return map;
    const { client } = requireSession(tx);
    const result = await client.query<{
      version_id: string;
      page_no: number;
    }>(
      `SELECT version_id, page_no FROM app.document_version_ocr_pages
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND version_id = ANY($1::uuid[]) AND outcome='low_confidence'
       ORDER BY version_id, page_no ASC`,
      [ids],
    );
    for (const row of result.rows) {
      const list = map.get(row.version_id) ?? [];
      list.push(row.page_no);
      map.set(row.version_id, list);
    }
    return map;
  }

  /** Batch-fetch the LATEST version per document — the wire's currentVersion
   * is the newest committed version in any status: the polling hook keys off
   * nonterminal states and retry/open target the newest upload, neither of
   * which the ready-only documents.current_version_id column can see. */
  async latestVersionsByDocumentIds(
    tx: TenantSession,
    documentIds: readonly string[],
  ): Promise<Map<string, DocumentVersionRow>> {
    const map = new Map<string, DocumentVersionRow>();
    if (documentIds.length === 0) return map;
    const { client } = requireSession(tx);
    const result = await client.query<
      VersionQueryRow & { document_id: string }
    >(
      `SELECT DISTINCT ON (document_id) ${VERSION_COLUMNS}, document_id
       FROM app.document_versions
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND document_id = ANY($1::uuid[])
       ORDER BY document_id, version_number DESC`,
      [documentIds],
    );
    for (const row of result.rows) {
      map.set(row.document_id, mapVersionRow(row));
    }
    return map;
  }

  /** Rename through the app lane: the update policy itself collapses every
   * unauthorized shape — viewer, outsider, tombstoned — to zero rows, which
   * the service surfaces as the uniform 404. display_name is an ordinary
   * column, so no definer is needed here. */
  async renameDocument(
    tx: TenantSession,
    input: { documentId: string; displayName: string },
  ): Promise<boolean> {
    const { client } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.documents SET display_name=$2, updated_at=clock_timestamp()
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND id=$1`,
      [input.documentId, input.displayName],
    );
    return (result.rowCount ?? 0) === 1;
  }

  /** The retry composition delegates to the document_retry definer for the
   * same reason delete does: versions carry no app-lane UPDATE policy, so
   * the definer performs the privileged transition after validating the
   * context binding and owner/editor discipline internally. */
  async composeRetry(
    tx: TenantSession,
    input: { documentId: string; versionId?: string },
  ): Promise<{ result: string; versionId?: string }> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return { result: 'not_found' };
    const result = await client.query<{
      r: { result: string; versionId?: string };
    }>('SELECT ops.document_retry($1,$2,$3,$4) AS r', [
      ctx.orgId,
      ctx.userId,
      input.documentId,
      input.versionId ?? null,
    ]);
    return result.rows[0]?.r ?? { result: 'not_found' };
  }

  /** User-facing enrichment retry lanes. The 0071 definers bind the tenant
   * session user and enforce the project owner/editor discipline inside SQL;
   * this repository method only transports the outcome. */
  async composeOcrRetry(
    tx: TenantSession,
    input: { documentId: string; versionId: string },
  ): Promise<{ result: string; versionId?: string; generation?: number }> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return { result: 'not_found' };
    const result = await client.query<{
      r: { result: string; versionId?: string; generation?: number };
    }>('SELECT ops.document_ocr_user_requeue($1,$2,$3,$4) AS r', [
      ctx.orgId,
      ctx.userId,
      input.documentId,
      input.versionId,
    ]);
    return result.rows[0]?.r ?? { result: 'not_found' };
  }

  async composePreviewRetry(
    tx: TenantSession,
    input: { documentId: string; versionId: string },
  ): Promise<{ result: string; versionId?: string; generation?: number }> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return { result: 'not_found' };
    const result = await client.query<{
      r: { result: string; versionId?: string; generation?: number };
    }>('SELECT ops.document_preview_user_requeue($1,$2,$3,$4) AS r', [
      ctx.orgId,
      ctx.userId,
      input.documentId,
      input.versionId,
    ]);
    return result.rows[0]?.r ?? { result: 'not_found' };
  }

  /** The delete composition delegates to the document_mark_deleted definer:
   * postgres enforces SELECT policies as an implicit WITH CHECK on UPDATE,
   * so no app-lane UPDATE can ever tombstone a row that then becomes
   * invisible — the definer performs the privileged write, enforcing the
   * owner/editor/viewer discipline internally and landing tombstone plus
   * deletion work row atomically in the caller's transaction. Absent,
   * invisible, and denied all collapse to false identically. */
  async composeDelete(
    tx: TenantSession,
    input: { documentId: string },
  ): Promise<'deleted' | 'not_found' | 'forbidden'> {
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return 'not_found';
    const result = await client.query<{ deleted: string }>(
      'SELECT ops.document_mark_deleted($1,$2,$3) AS deleted',
      [ctx.orgId, ctx.userId, input.documentId],
    );
    const outcome = result.rows[0]?.deleted;
    if (outcome === 'deleted' || outcome === 'forbidden') return outcome;
    return 'not_found';
  }
}
