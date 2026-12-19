import { z } from 'zod';
import { requireSession, type TenantSession } from './tenant-session.js';

const uuid = z.uuid();

/** Raw upload-session/document access for the F7 upload flow. Every query is
 * org-scoped inside the tenant transaction, so RLS plus the explicit org
 * predicate collapse invisible/denied/nonexistent into the same empty result.
 * Object keys never leave this layer inside response-shaped rows — the service
 * reads them for storage verification but the wire contract carries ids only. */
export interface UploadSessionRow {
  id: string;
  projectId: string | null;
  libraryScope: 'personal' | 'firm' | null;
  libraryKind: 'files' | 'templates' | null;
  libraryOwnerUserId: string | null;
  folderId: string | null;
  ownerUserId: string;
  state: 'open' | 'completed' | 'cancelled' | 'expired';
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface UploadSessionFileRow {
  id: string;
  sessionId: string;
  declaredName: string;
  mediaType: string;
  sizeBytes: number;
  sha256Hex: string;
  relativePath: string | null;
  targetDocumentId: string | null;
  state:
    | 'pending'
    | 'uploaded'
    | 'completing'
    | 'completed'
    | 'refused'
    | 'cancelled';
  refusalReason: string | null;
  quarantineObjectKey: string | null;
  resultingDocumentId: string | null;
  resultingVersionId: string | null;
}

interface SessionDbRow {
  id: string;
  project_id: string | null;
  library_scope: 'personal' | 'firm' | null;
  library_kind: 'files' | 'templates' | null;
  library_owner_user_id: string | null;
  folder_id: string | null;
  owner_user_id: string;
  state: UploadSessionRow['state'];
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}

interface FileDbRow {
  id: string;
  session_id: string;
  declared_name: string;
  media_type: string;
  size_bytes: string | number;
  sha256: Buffer;
  relative_path: string | null;
  target_document_id: string | null;
  state: UploadSessionFileRow['state'];
  refusal_reason: string | null;
  quarantine_object_key: string | null;
  resulting_document_id: string | null;
  resulting_version_id: string | null;
}

function mapSession(row: SessionDbRow): UploadSessionRow {
  return {
    id: row.id,
    projectId: row.project_id,
    libraryScope: row.library_scope,
    libraryKind: row.library_kind,
    libraryOwnerUserId: row.library_owner_user_id,
    folderId: row.folder_id,
    ownerUserId: row.owner_user_id,
    state: row.state,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapFile(row: FileDbRow): UploadSessionFileRow {
  return {
    id: row.id,
    sessionId: row.session_id,
    declaredName: row.declared_name,
    mediaType: row.media_type,
    sizeBytes: Number(row.size_bytes),
    sha256Hex: row.sha256.toString('hex'),
    relativePath: row.relative_path,
    targetDocumentId: row.target_document_id,
    state: row.state,
    refusalReason: row.refusal_reason,
    quarantineObjectKey: row.quarantine_object_key,
    resultingDocumentId: row.resulting_document_id,
    resultingVersionId: row.resulting_version_id,
  };
}

export class DocumentUploadRepository {
  async insertSession(
    tx: TenantSession,
    input: {
      id: string;
      projectId: string | null;
      libraryScope: 'personal' | 'firm' | null;
      libraryKind: 'files' | 'templates' | null;
      libraryOwnerUserId: string | null;
      folderId: string | null;
      ownerUserId: string;
      fileCount: number;
      totalBytes: number;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    if (!uuid.safeParse(input.id).success) throw new Error('Invalid session');
    await client.query(
      `INSERT INTO app.document_upload_sessions(
         org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
         folder_id,owner_user_id,file_count,total_bytes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        ctx.orgId,
        input.id,
        input.projectId,
        input.libraryScope,
        input.libraryKind,
        input.libraryOwnerUserId,
        input.folderId,
        input.ownerUserId,
        input.fileCount,
        input.totalBytes,
      ],
    );
  }

  async insertFile(
    tx: TenantSession,
    input: {
      sessionId: string;
      id: string;
      declaredName: string;
      mediaType: string;
      sizeBytes: number;
      sha256Hex: string;
      relativePath: string | null;
      targetDocumentId: string | null;
      quarantineObjectKey: string;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.document_upload_session_files(
         org_id,session_id,id,declared_name,media_type,size_bytes,sha256,
         relative_path,target_document_id,state,quarantine_object_key)
       VALUES ($1,$2,$3,$4,$5,$6,decode($7,'hex'),$8,$9,'pending',$10)`,
      [
        ctx.orgId,
        input.sessionId,
        input.id,
        input.declaredName,
        input.mediaType,
        input.sizeBytes,
        input.sha256Hex,
        input.relativePath,
        input.targetDocumentId,
        input.quarantineObjectKey,
      ],
    );
  }

  /** Session row or null — RLS plus the explicit org predicate make
   * cross-project/cross-org/nonexistent indistinguishable. */
  async session(
    tx: TenantSession,
    sessionId: string,
  ): Promise<UploadSessionRow | null> {
    const { client, ctx } = requireSession(tx);
    if (!uuid.safeParse(sessionId).success) throw new Error('Invalid session');
    const result = await client.query(
      `SELECT id,project_id,library_scope,library_kind,library_owner_user_id,folder_id,
              owner_user_id,state,expires_at,created_at,updated_at
       FROM app.document_upload_sessions WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, sessionId],
    );
    return result.rows.length
      ? mapSession((result.rows as SessionDbRow[])[0]!)
      : null;
  }

  /** Folder liveness revalidation for the completion transaction (F7.2
   * must-fix-2): an in-flight session survives a folder cascade with its
   * reference dangling, and completion must refuse rather than materialize
   * into a deleted folder. The FOR UPDATE lock serializes against a
   * concurrent cascade's folder lock — whichever commits first decides the
   * outcome, and the cascade's exact-count protocol absorbs the other case. */
  async folderLockedAlive(
    tx: TenantSession,
    folderId: string,
  ): Promise<boolean> {
    const { client } = requireSession(tx);
    const result = await client.query(
      `SELECT id FROM app.folders
       WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
         AND id=$1 FOR UPDATE`,
      [folderId],
    );
    return result.rows.length > 0;
  }

  async files(
    tx: TenantSession,
    sessionId: string,
  ): Promise<UploadSessionFileRow[]> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT id,session_id,declared_name,media_type,size_bytes,sha256,relative_path,
              target_document_id,state,refusal_reason,quarantine_object_key,
              resulting_document_id,resulting_version_id
       FROM app.document_upload_session_files
       WHERE org_id=$1 AND session_id=$2 ORDER BY created_at,id`,
      [ctx.orgId, sessionId],
    );
    return (result.rows as FileDbRow[]).map(mapFile);
  }

  /** Processing state for a version an upload completion already
   * materialized. RLS keeps the result empty when the caller cannot see the
   * document, which the composer resolver treats as still processing rather
   * than an authority oracle. */
  async versionState(
    tx: TenantSession,
    versionId: string,
  ): Promise<{ status: string; reasonCode: string | null } | null> {
    const { client, ctx } = requireSession(tx);
    if (!uuid.safeParse(versionId).success) throw new Error('Invalid version');
    const result = await client.query(
      `SELECT status,reason_code FROM app.document_versions
       WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, versionId],
    );
    if (!result.rows.length) return null;
    const row = result.rows[0] as { status: string; reason_code: string | null };
    return { status: row.status, reasonCode: row.reason_code };
  }

  /** Row-locking read for the completion transaction — concurrent completes
   * serialize here, and the loser observes the winner's state inside the same
   * lock scope. A contended empty read is retried in a fresh READ COMMITTED
   * snapshot: the first statement can wait behind the winner but still use a
   * pre-commit snapshot for the RLS parent-document probe. */
  async fileForUpdate(
    tx: TenantSession,
    sessionId: string,
    fileId: string,
  ): Promise<UploadSessionFileRow | null> {
    const { client, ctx } = requireSession(tx);
    const read = async () =>
      client.query(
        `SELECT id,session_id,declared_name,media_type,size_bytes,sha256,relative_path,
                target_document_id,state,refusal_reason,quarantine_object_key,
                resulting_document_id,resulting_version_id
         FROM app.document_upload_session_files
         WHERE org_id=$1 AND session_id=$2 AND id=$3 FOR UPDATE`,
        [ctx.orgId, sessionId, fileId],
      );
    const result = await read();
    if (result.rows.length) return mapFile((result.rows as FileDbRow[])[0]!);
    const retried = await read();
    return retried.rows.length
      ? mapFile((retried.rows as FileDbRow[])[0]!)
      : null;
  }

  async completeFile(
    tx: TenantSession,
    input: {
      sessionId: string;
      fileId: string;
      documentId: string;
      versionId: string;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.document_upload_session_files
       SET state='completed',resulting_document_id=$4,resulting_version_id=$5,
           updated_at=clock_timestamp()
       WHERE org_id=$1 AND session_id=$2 AND id=$3`,
      [
        ctx.orgId,
        input.sessionId,
        input.fileId,
        input.documentId,
        input.versionId,
      ],
    );
  }

  async refuseFile(
    tx: TenantSession,
    input: {
      sessionId: string;
      fileId: string;
      reason: string;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.document_upload_session_files
       SET state='refused',refusal_reason=$4,updated_at=clock_timestamp()
       WHERE org_id=$1 AND session_id=$2 AND id=$3`,
      [ctx.orgId, input.sessionId, input.fileId, input.reason],
    );
  }

  async cancelOpenFiles(tx: TenantSession, sessionId: string): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.document_upload_session_files
       SET state='cancelled',updated_at=clock_timestamp()
       WHERE org_id=$1 AND session_id=$2 AND state IN ('pending','uploaded')`,
      [ctx.orgId, sessionId],
    );
  }

  async closeSession(
    tx: TenantSession,
    sessionId: string,
    state: 'completed' | 'cancelled' | 'expired',
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `UPDATE app.document_upload_sessions
       SET state=$3,updated_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, sessionId, state],
    );
  }

  /** The caller's role on the parent project, mirroring the ProjectRepository
   * access resolution: owner row on the project itself, member rows for
   * editor/viewer. RLS hides projects the caller may not see at all, so null
   * is the invisible/denied/nonexistent collapse. */
  async projectAccess(
    tx: TenantSession,
    projectId: string,
  ): Promise<{ access: 'owner' | 'editor' | 'viewer' } | null> {
    const { client, ctx } = requireSession(tx);
    if (!uuid.safeParse(projectId).success) throw new Error('Invalid project');
    const result = await client.query(
      `SELECT CASE WHEN p.owner_user_id=$3 THEN 'owner'
                   ELSE (SELECT m.role::text FROM app.project_members m
                         WHERE m.org_id=p.org_id AND m.project_id=p.id AND m.user_id=$3)
              END AS access
       FROM app.projects p
       WHERE p.org_id=$1 AND p.id=$2`,
      [ctx.orgId, projectId, ctx.userId],
    );
    const rows = result.rows as { access: string | null }[];
    if (!rows.length || rows[0]!.access === null) return null;
    const access = rows[0]!.access;
    if (access !== 'owner' && access !== 'editor' && access !== 'viewer')
      return null;
    return { access };
  }

  /** Cross-container target collapse: the document must live in the same
   * project or library collection or upload_as_new_version is invalid. */
  async documentInContainer(
    tx: TenantSession,
    input: {
      documentId: string;
      projectId: string | null;
      libraryScope: 'personal' | 'firm' | null;
      libraryKind: 'files' | 'templates' | null;
      libraryOwnerUserId: string | null;
    },
  ): Promise<{ id: string } | null> {
    const { client, ctx } = requireSession(tx);
    if (!uuid.safeParse(input.documentId).success)
      throw new Error('Invalid document');
    const result = await client.query(
      `SELECT id FROM app.documents
       WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL
         AND project_id IS NOT DISTINCT FROM $3
         AND library_scope IS NOT DISTINCT FROM $4
         AND library_kind IS NOT DISTINCT FROM $5
         AND library_owner_user_id IS NOT DISTINCT FROM $6`,
      [
        ctx.orgId,
        input.documentId,
        input.projectId,
        input.libraryScope,
        input.libraryKind,
        input.libraryOwnerUserId,
      ],
    );
    return result.rows.length ? { id: input.documentId } : null;
  }

  async insertDocument(
    tx: TenantSession,
    input: {
      id: string;
      projectId: string | null;
      libraryScope: 'personal' | 'firm' | null;
      libraryKind: 'files' | 'templates' | null;
      libraryOwnerUserId: string | null;
      folderId: string | null;
      uploadedByUserId: string;
      displayName: string;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.documents(
         org_id,id,project_id,library_scope,library_kind,library_owner_user_id,
         folder_id,uploaded_by_user_id,display_name,version_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0)`,
      [
        ctx.orgId,
        input.id,
        input.projectId,
        input.libraryScope,
        input.libraryKind,
        input.libraryOwnerUserId,
        input.folderId,
        input.uploadedByUserId,
        input.displayName,
      ],
    );
  }

  /** Document row lock for version allocation — concurrent uploads serialize
   * here so UNIQUE(org,document,version_number) is never violated; the loser
   * commits after the winner with the next number. */
  async lockDocument(
    tx: TenantSession,
    documentId: string,
  ): Promise<{ versionCount: number } | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `SELECT version_count FROM app.documents
       WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [ctx.orgId, documentId],
    );
    return result.rows.length
      ? {
          versionCount: (result.rows as { version_count: number }[])[0]!
            .version_count,
        }
      : null;
  }

  async insertVersion(
    tx: TenantSession,
    input: {
      id: string;
      documentId: string;
      versionNumber: number;
      originalFileName: string;
      mediaType: string;
      sizeBytes: number;
      sha256Hex: string;
      createdByUserId: string;
    },
  ): Promise<void> {
    const { client, ctx } = requireSession(tx);
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,status,created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,decode($8,'hex'),'uploaded',$9)`,
      [
        ctx.orgId,
        input.id,
        input.documentId,
        input.versionNumber,
        input.originalFileName,
        input.mediaType,
        input.sizeBytes,
        input.sha256Hex,
        input.createdByUserId,
      ],
    );
    await client.query(
      `UPDATE app.documents SET version_count=version_count+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, input.documentId],
    );
  }

  /** Current-version activation: the highest-numbered ready version, or null
   * when none is ready. The worker calls this when a version reaches ready —
   * v3 ready before v2 makes v3 current while v1 remains downloadable. */
  async recomputeCurrentVersion(
    tx: TenantSession,
    documentId: string,
  ): Promise<string | null> {
    const { client, ctx } = requireSession(tx);
    const result = await client.query(
      `UPDATE app.documents d SET current_version_id=(
         SELECT v.id FROM app.document_versions v
         WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
         ORDER BY v.version_number DESC LIMIT 1),
       updated_at=clock_timestamp()
       WHERE d.org_id=$1 AND d.id=$2
       RETURNING current_version_id`,
      [ctx.orgId, documentId],
    );
    const rows = result.rows as { current_version_id: string | null }[];
    return rows.length ? rows[0]!.current_version_id : null;
  }
}
