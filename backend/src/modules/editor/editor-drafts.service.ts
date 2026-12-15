import { createHash, randomUUID } from 'node:crypto';
import {
  TenantDatabase,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
  type StoragePort,
} from '../../infrastructure/storage/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import type { EditorDraftSaveInput } from '@lexon/contracts';

const conflict = () => new IdentityError('CONFLICT', 409);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const notFound = () => new IdentityError('NOT_FOUND', 404);
const badRequest = () => new IdentityError('VALIDATION_ERROR', 400);
const legalHold = () => new IdentityError('LEGAL_HOLD_ACTIVE', 409);

export class EditorDraftsService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
  ) {}

  private async access(
    tx: TenantSession,
    projectId: string,
    documentId: string,
  ) {
    const { client } = requireSession(tx);
    const result = await client.query<{ access: string }>(
      `SELECT ops.lexon_project_access(p.org_id,p.id,
         NULLIF(current_setting('app.user_id',true),'')::uuid) AS access
       FROM app.projects p JOIN app.documents d ON d.org_id=p.org_id AND d.project_id=p.id
       WHERE p.id=$1 AND d.id=$2`,
      [projectId, documentId],
    );
    const value = result.rows[0]?.access;
    if (!value || value === 'none') throw notFound();
    return value;
  }

  private async assertMutable(
    tx: TenantSession,
    projectId: string,
    documentId: string,
  ) {
    const access = await this.access(tx, projectId, documentId);
    if (access === 'viewer') throw forbidden();
    const { client, ctx } = requireSession(tx);
    const hold = await client.query(
      `SELECT 1 FROM app.legal_holds
       WHERE org_id=$1 AND lifted_at IS NULL AND (
         (resource_type='document' AND resource_id=$2) OR
         (resource_type='project' AND resource_id=$3)) LIMIT 1`,
      [ctx.orgId, documentId, projectId],
    );
    if (hold.rows[0]) throw legalHold();
    const lock = await client.query(
      `SELECT 1 FROM app.document_editor_locks
       WHERE org_id=$1 AND document_id=$2
         AND holder_user_id=$3 AND expires_at>clock_timestamp()`,
      [ctx.orgId, documentId, ctx.userId],
    );
    if (!lock.rows[0]) throw conflict();
  }

  async open(ctx: TenantRequestContext, projectId: string, documentId: string) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.access(tx, projectId, documentId);
        const { client } = requireSession(tx);
        const document = await client.query<{ current_version_id: string }>(
          `SELECT current_version_id::text FROM app.documents
           WHERE org_id=$1 AND id=$2`,
          [ctx.orgId, documentId],
        );
        if (!document.rows[0]) throw notFound();
        const lock = await client.query(
          `SELECT holder_user_id::text,acquired_at,heartbeat_at,expires_at
           FROM app.document_editor_locks
           WHERE org_id=$1 AND document_id=$2 AND expires_at>clock_timestamp()`,
          [ctx.orgId, documentId],
        );
        const draft = await client.query(
          `SELECT base_version_id::text,size_bytes::int,encode(sha256,'hex') AS sha256,updated_at
           FROM app.document_working_drafts
           WHERE org_id=$1 AND document_id=$2 AND user_id=$3`,
          [ctx.orgId, documentId, ctx.userId],
        );
        const lockRow = lock.rows[0];
        const draftRow = draft.rows[0];
        return {
          documentId,
          currentVersionId: document.rows[0].current_version_id,
          access,
          lock: lockRow
            ? {
                holderUserId: lockRow.holder_user_id,
                acquiredAt: lockRow.acquired_at,
                heartbeatAt: lockRow.heartbeat_at,
                expiresAt: lockRow.expires_at,
              }
            : null,
          draft: draftRow
            ? {
                documentId,
                baseVersionId: draftRow.base_version_id,
                sha256: draftRow.sha256,
                sizeBytes: draftRow.size_bytes,
                updatedAt: draftRow.updated_at,
              }
            : null,
        };
      },
    );
  }

  async save(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
    input: EditorDraftSaveInput,
    plaintext: Uint8Array,
  ) {
    if (plaintext.byteLength !== input.sizeBytes) throw badRequest();
    if (createHash('sha256').update(plaintext).digest('hex') !== input.sha256)
      throw badRequest();
    let supersededKey: string | null = null;
    const objectId = randomUUID();
    const key = `active/${ctx.orgId}/${documentId}/drafts/${ctx.userId}/${objectId}`;
    try {
      const saved = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.assertMutable(tx, projectId, documentId);
          const { client } = requireSession(tx);
          const base = await client.query(
            `SELECT 1 FROM app.document_versions
             WHERE org_id=$1 AND id=$2 AND document_id=$3`,
            [ctx.orgId, input.baseVersionId, documentId],
          );
          if (!base.rows[0]) throw notFound();
          const existing = await client.query<{ object_key: string }>(
            `SELECT object_key FROM app.document_working_drafts
             WHERE org_id=$1 AND document_id=$2 AND user_id=$3`,
            [ctx.orgId, documentId, ctx.userId],
          );
          supersededKey = existing.rows[0]?.object_key ?? null;
          const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
          await this.encrypted.writeActive({
            key,
            orgId: ctx.orgId,
            objectId,
            plaintextLength: plaintext.byteLength,
            plaintext,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          const result = await client.query(
            `INSERT INTO app.document_working_drafts
               (org_id,document_id,user_id,base_version_id,object_key,size_bytes,sha256)
             VALUES ($1,$2,$3,$4,$5,$6,decode($7,'hex'))
             ON CONFLICT (org_id,document_id,user_id) DO UPDATE
             SET base_version_id=EXCLUDED.base_version_id,object_key=EXCLUDED.object_key,
                 size_bytes=EXCLUDED.size_bytes,sha256=EXCLUDED.sha256,updated_at=clock_timestamp()
             RETURNING base_version_id::text,size_bytes::int,encode(sha256,'hex') AS sha256,updated_at`,
            [
              ctx.orgId,
              documentId,
              ctx.userId,
              input.baseVersionId,
              key,
              input.sizeBytes,
              input.sha256,
            ],
          );
          return result.rows[0];
        },
      );
      if (supersededKey && supersededKey !== key) {
        await this.encrypted['storage']
          ?.delete?.(supersededKey)
          .catch(() => {});
      }
      return {
        documentId,
        baseVersionId: saved.base_version_id,
        sha256: saved.sha256,
        sizeBytes: saved.size_bytes,
        updatedAt: saved.updated_at,
      };
    } catch (error) {
      await this.storage.delete(key).catch(() => {});
      throw error;
    }
  }

  async discard(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
  ) {
    const deleted = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.assertMutable(tx, projectId, documentId);
        const result = await requireSession(tx).client.query<{
          object_key: string;
        }>(
          `DELETE FROM app.document_working_drafts
           WHERE org_id=$1 AND document_id=$2 AND user_id=$3
           RETURNING object_key`,
          [ctx.orgId, documentId, ctx.userId],
        );
        if (!result.rows[0]) throw notFound();
        return result.rows[0];
      },
    );
    await this.storage.delete(deleted.object_key).catch(() => {});
    return { ok: true as const };
  }
}
