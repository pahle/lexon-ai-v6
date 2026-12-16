import { createHash, randomUUID } from 'node:crypto';
import type { EditorVersionSaveInput } from '@lexon/contracts';
import {
  TenantDatabase,
  requireSession,
  documentProcessJobId,
  OutboxRepository,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
  type StoragePort,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { resolveEditorAccess, type EditorContainer } from './editor-access.js';
import { validateDocx } from '../documents/index.js';

const conflict = () => new IdentityError('CONFLICT', 409);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const notFound = () => new IdentityError('NOT_FOUND', 404);
const badRequest = () => new IdentityError('VALIDATION_ERROR', 400);
const legalHold = () => new IdentityError('LEGAL_HOLD_ACTIVE', 409);
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

type VersionAuditType =
  | 'document.version.saved.v1'
  | 'document.version.restored.v1'
  | 'document.version.renamed.v1'
  | 'document.version.deleted.v1';

function containerMetadata(container: EditorContainer) {
  return container.kind === 'project'
    ? { projectId: container.projectId }
    : { libraryScope: container.scope, libraryKind: container.libraryKind };
}

export class EditorVersionsService {
  private readonly audit = new AuditService();
  private readonly outbox = new OutboxRepository();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
  ) {}

  private async assertMutable(
    tx: TenantSession,
    container: EditorContainer,
    documentId: string,
    options: { requireLock?: boolean } = {},
  ) {
    const access = await resolveEditorAccess(tx, container, documentId);
    if (access === 'viewer') throw forbidden();
    const { client, ctx } = requireSession(tx);
    const hold = await client.query(
      `SELECT 1 FROM app.legal_holds
       WHERE org_id=$1 AND lifted_at IS NULL AND (
         (resource_type='document' AND resource_id=$2) OR
         (resource_type='project' AND resource_id=$3)) LIMIT 1`,
      [
        ctx.orgId,
        documentId,
        container.kind === 'project' ? container.projectId : null,
      ],
    );
    if (hold.rows[0]) throw legalHold();
    if (options.requireLock !== false) {
      const lock = await client.query(
        `SELECT 1 FROM app.document_editor_locks
         WHERE org_id=$1 AND document_id=$2
           AND holder_user_id=$3 AND expires_at>clock_timestamp()`,
        [ctx.orgId, documentId, ctx.userId],
      );
      if (!lock.rows[0]) throw conflict();
    }
    return access;
  }

  private async appendAudit(
    tx: TenantSession,
    ctx: TenantRequestContext,
    type: VersionAuditType,
    container: EditorContainer,
    documentId: string,
    documentVersionId: string,
    extra: { versionCount?: number; sha256?: string } = {},
  ) {
    await this.audit.append(tx, {
      version: 1,
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      type,
      outcome: 'success',
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      metadata: {
        ...containerMetadata(container),
        documentId,
        documentVersionId,
        ...extra,
      } as never,
    });
  }

  private async insertPipelineVersion(
    tx: TenantSession,
    ctx: TenantRequestContext,
    container: EditorContainer,
    input: {
      documentId: string;
      baseVersionId: string;
      sha256: string;
      sizeBytes: number;
      quarantineKey: string;
      versionId: string;
      origin: 'user_edit' | 'branch';
      branchLabel?: string;
      auditType: 'document.version.saved.v1' | 'document.version.restored.v1';
    },
  ) {
    const { client } = requireSession(tx);
    const document = await client.query<{
      version_count: number;
      display_name: string;
    }>(
      `SELECT version_count,display_name FROM app.documents
       WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
      [ctx.orgId, input.documentId],
    );
    const row = document.rows[0];
    if (!row) throw notFound();
    const versionId = input.versionId;
    const versionNumber = row.version_count + 1;
    const inserted = await client.query<{ created_at: Date }>(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,status,created_by_user_id,origin,parent_version_id,
         branch_label,editor_quarantine_object_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,decode($8,'hex'),'uploaded',$9,$10,$11,$12,$13)
       RETURNING created_at`,
      [
        ctx.orgId,
        versionId,
        input.documentId,
        versionNumber,
        row.display_name,
        docxMedia,
        input.sizeBytes,
        input.sha256,
        ctx.userId,
        input.origin,
        input.baseVersionId,
        input.branchLabel ?? null,
        input.quarantineKey,
      ],
    );
    await client.query(
      `UPDATE app.documents SET version_count=version_count+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, input.documentId],
    );
    await this.appendAudit(
      tx,
      ctx,
      input.auditType,
      container,
      input.documentId,
      versionId,
      { versionCount: versionNumber, sha256: input.sha256 },
    );
    await this.outbox.append(
      tx,
      {
        type: 'document.process.v1',
        ctx: { orgId: ctx.orgId, userId: ctx.userId },
        payload: { documentVersionId: versionId },
      },
      { id: documentProcessJobId(versionId), queue: 'document' },
    );
    return {
      versionId,
      versionNumber,
      createdAt: inserted.rows[0]!.created_at,
    };
  }

  async save(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    input: EditorVersionSaveInput,
    plaintext: Uint8Array,
  ) {
    const versionId = randomUUID();
    const quarantineKey = `quarantine/${ctx.orgId}/editor/${documentId}/${randomUUID()}`;
    try {
      const result = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.assertMutable(tx, container, documentId);
          if (plaintext.byteLength !== input.sizeBytes) throw badRequest();
          if (
            createHash('sha256').update(plaintext).digest('hex') !==
            input.sha256
          )
            throw badRequest();
          if ((await validateDocx(plaintext)) !== 'valid') throw badRequest();
          const { client } = requireSession(tx);
          const document = await client.query<{
            current_version_id: string | null;
          }>(
            `SELECT current_version_id::text FROM app.documents
             WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE`,
            [ctx.orgId, documentId],
          );
          if (!document.rows[0]) throw notFound();
          const base = await client.query(
            `SELECT 1 FROM app.document_versions
             WHERE org_id=$1 AND id=$2 AND document_id=$3`,
            [ctx.orgId, input.baseVersionId, documentId],
          );
          if (!base.rows[0]) throw notFound();
          const stale =
            document.rows[0].current_version_id !== input.baseVersionId;
          if (stale && input.conflictBranch !== true) throw conflict();
          if (stale && input.conflictBranch === true && !input.branchLabel)
            throw badRequest();
          const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
          await this.encrypted.writeActive({
            key: quarantineKey,
            orgId: ctx.orgId,
            objectId: versionId,
            plaintextLength: plaintext.byteLength,
            plaintext,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          const inserted = await this.insertPipelineVersion(
            tx,
            ctx,
            container,
            {
              documentId,
              baseVersionId: input.baseVersionId,
              sha256: input.sha256,
              sizeBytes: input.sizeBytes,
              quarantineKey,
              versionId,
              origin: input.conflictBranch === true ? 'branch' : 'user_edit',
              auditType: 'document.version.saved.v1',
              ...(input.branchLabel ? { branchLabel: input.branchLabel } : {}),
            },
          );
          const draft = await client.query<{ object_key: string }>(
            `DELETE FROM app.document_working_drafts
             WHERE org_id=$1 AND document_id=$2 AND user_id=$3
             RETURNING object_key`,
            [ctx.orgId, documentId, ctx.userId],
          );
          return {
            ...inserted,
            draftObjectKey: draft.rows[0]?.object_key ?? null,
          };
        },
      );
      if (result.draftObjectKey)
        await this.storage.delete(result.draftObjectKey).catch(() => {});
      return {
        versionId: result.versionId,
        sha256: input.sha256,
        sizeBytes: input.sizeBytes,
        createdAt: result.createdAt.toISOString(),
      };
    } catch (error) {
      await this.storage.delete(quarantineKey).catch(() => {});
      throw error;
    }
  }

  async restore(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    sourceVersionId: string,
  ) {
    const versionId = randomUUID();
    const quarantineKey = `quarantine/${ctx.orgId}/editor/${documentId}/${randomUUID()}`;
    try {
      const restored = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.assertMutable(tx, container, documentId, {
            requireLock: false,
          });
          const { client } = requireSession(tx);
          const source = await client.query<{
            object_key: string | null;
            size_bytes: number;
            sha256: string;
          }>(
            `SELECT object_key,size_bytes::int,encode(sha256,'hex') AS sha256
             FROM app.document_versions
             WHERE org_id=$1 AND id=$2 AND document_id=$3 AND status='ready'`,
            [ctx.orgId, sourceVersionId, documentId],
          );
          const row = source.rows[0];
          if (!row?.object_key) throw notFound();
          const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
          const bytes = await this.encrypted.readActive({
            key: row.object_key,
            orgId: ctx.orgId,
            objectId: sourceVersionId,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          if (bytes.byteLength !== row.size_bytes)
            throw new Error('Version object malformed');
          await this.encrypted.writeActive({
            key: quarantineKey,
            orgId: ctx.orgId,
            objectId: versionId,
            plaintextLength: bytes.byteLength,
            plaintext: bytes,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          return {
            bytes,
            sha256: row.sha256,
            sizeBytes: row.size_bytes,
          };
        },
      );
      const result = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.assertMutable(tx, container, documentId, {
            requireLock: false,
          });
          const inserted = await this.insertPipelineVersion(
            tx,
            ctx,
            container,
            {
              documentId,
              baseVersionId: sourceVersionId,
              sha256: restored.sha256,
              sizeBytes: restored.sizeBytes,
              quarantineKey,
              versionId,
              origin: 'user_edit',
              auditType: 'document.version.restored.v1',
            },
          );
          return inserted;
        },
      );
      return {
        versionId: result.versionId,
        sha256: restored.sha256,
        sizeBytes: restored.sizeBytes,
        createdAt: result.createdAt.toISOString(),
      };
    } catch (error) {
      await this.storage.delete(quarantineKey).catch(() => {});
      throw error;
    }
  }

  async rename(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    versionId: string,
    originalFileName: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.assertMutable(tx, container, documentId, {
          requireLock: false,
        });
        const result = await requireSession(tx).client.query(
          `UPDATE app.document_versions
           SET original_file_name=$4,updated_at=clock_timestamp()
           WHERE org_id=$1 AND id=$2 AND document_id=$3`,
          [ctx.orgId, versionId, documentId, originalFileName],
        );
        if (result.rowCount !== 1) throw notFound();
        await this.appendAudit(
          tx,
          ctx,
          'document.version.renamed.v1',
          container,
          documentId,
          versionId,
        );
        return { ok: true as const };
      },
    );
  }

  async delete(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    versionId: string,
  ) {
    const deleted = await this.database
      .withTenant({ orgId: ctx.orgId, userId: ctx.userId }, async (tx) => {
        await this.assertMutable(tx, container, documentId, {
          requireLock: false,
        });
        const { client } = requireSession(tx);
        await client.query(
          `SELECT 1 FROM app.documents WHERE org_id=$1 AND id=$2 FOR UPDATE`,
          [ctx.orgId, documentId],
        );
        const count = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM app.document_versions
           WHERE org_id=$1 AND document_id=$2`,
          [ctx.orgId, documentId],
        );
        if ((count.rows[0]?.count ?? 0) <= 1) throw conflict();
        // The current-version FK points at the row being deleted. Promote
        // the newest remaining ready version first inside the same row-locked
        // transaction; only then may the immutable version row disappear.
        await client.query(
          `UPDATE app.documents d SET
             current_version_id=(SELECT v.id FROM app.document_versions v
               WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
                 AND v.id<>$3
               ORDER BY v.version_number DESC LIMIT 1),
             updated_at=clock_timestamp()
           WHERE d.org_id=$1 AND d.id=$2`,
          [ctx.orgId, documentId, versionId],
        );
        const target = await client.query<{
          object_key: string | null;
          editor_quarantine_object_key: string | null;
          converted_pdf_object_id: string | null;
          preview_rendition_object_id: string | null;
          ocr_artifact_object_id: string | null;
        }>(
          `DELETE FROM app.document_versions
           WHERE org_id=$1 AND id=$2 AND document_id=$3
           RETURNING object_key,editor_quarantine_object_key,
             converted_pdf_object_id::text,preview_rendition_object_id::text,
             ocr_artifact_object_id::text`,
          [ctx.orgId, versionId, documentId],
        );
        if (!target.rows[0]) throw notFound();
        const remaining = await client.query<{
          count: number;
          current_version_id: string | null;
        }>(
          `UPDATE app.documents d SET
             version_count=(SELECT count(*) FROM app.document_versions v
               WHERE v.org_id=d.org_id AND v.document_id=d.id),
             updated_at=clock_timestamp()
           WHERE d.org_id=$1 AND d.id=$2
           RETURNING version_count AS count,current_version_id::text`,
          [ctx.orgId, documentId],
        );
        await this.appendAudit(
          tx,
          ctx,
          'document.version.deleted.v1',
          container,
          documentId,
          versionId,
          { versionCount: remaining.rows[0]?.count ?? 0 },
        );
        return target.rows[0];
      })
      .catch((error: unknown) => {
        if ((error as { code?: string }).code === '23503') throw conflict();
        throw error;
      });
    const derivedKeys = [
      ['converted-pdf', deleted.converted_pdf_object_id],
      ['preview-rendition', deleted.preview_rendition_object_id],
      ['ocr-artifact', deleted.ocr_artifact_object_id],
    ].map(([kind, objectId]) =>
      objectId
        ? `active/${ctx.orgId}/${documentId}/${versionId}/${kind}/${objectId}`
        : null,
    );
    for (const key of [
      deleted.object_key,
      deleted.editor_quarantine_object_key,
      ...derivedKeys,
    ])
      if (key) await this.storage.delete(key).catch(() => {});
    return { ok: true as const };
  }
}
