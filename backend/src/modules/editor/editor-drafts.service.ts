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
import { resolveEditorAccess, type EditorContainer } from './editor-access.js';
import { validateDocx } from '../documents/index.js';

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

  private access(
    tx: TenantSession,
    container: EditorContainer,
    documentId: string,
  ) {
    return resolveEditorAccess(tx, container, documentId);
  }

  private async assertMutable(
    tx: TenantSession,
    container: EditorContainer,
    documentId: string,
  ) {
    const access = await this.access(tx, container, documentId);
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
    const lock = await client.query(
      `SELECT 1 FROM app.document_editor_locks
       WHERE org_id=$1 AND document_id=$2
         AND holder_user_id=$3 AND expires_at>clock_timestamp()`,
      [ctx.orgId, documentId, ctx.userId],
    );
    if (!lock.rows[0]) throw conflict();
  }

  async open(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.access(tx, container, documentId);
        const { client } = requireSession(tx);
        const document = await client.query<{
          display_name: string;
          current_version_id: string;
          version_number: number;
          media_type: string;
        }>(
          `SELECT d.display_name,d.current_version_id::text,
             v.version_number,v.media_type
           FROM app.documents d
           JOIN app.document_versions v ON v.org_id=d.org_id
             AND v.id=d.current_version_id
           WHERE d.org_id=$1 AND d.id=$2`,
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
          documentName: document.rows[0].display_name,
          currentVersionId: document.rows[0].current_version_id,
          currentVersionNumber: document.rows[0].version_number,
          mediaType: document.rows[0].media_type,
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
    container: EditorContainer,
    documentId: string,
    input: EditorDraftSaveInput,
    plaintext: Uint8Array,
  ) {
    let supersededKey: string | null = null;
    const objectId = randomUUID();
    const key = `active/${ctx.orgId}/${documentId}/drafts/${ctx.userId}/${objectId}`;
    try {
      const saved = await this.database.withTenant(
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
        await this.storage.delete(supersededKey).catch(() => {});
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

  async download(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.access(tx, container, documentId);
        if (access === 'viewer') throw forbidden();
        const { client } = requireSession(tx);
        const draft = await client.query<{
          object_key: string;
          size_bytes: number;
        }>(
          `SELECT object_key,size_bytes::int
           FROM app.document_working_drafts
           WHERE org_id=$1 AND document_id=$2 AND user_id=$3`,
          [ctx.orgId, documentId, ctx.userId],
        );
        const row = draft.rows[0];
        if (!row) throw notFound();
        const objectId = row.object_key.split('/').at(-1);
        if (!objectId) throw new Error('Draft object malformed');
        const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
        const opened = await this.encrypted.openActive({
          key: row.object_key,
          orgId: ctx.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        });
        return { stream: opened.stream, sizeBytes: row.size_bytes };
      },
    );
  }

  async discard(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    const deleted = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.assertMutable(tx, container, documentId);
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
