import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import {
  documentMediaTypeMatchesMagic,
  LibraryCopyInputSchema,
  LibraryPresetImportInputSchema,
  type LibraryCopyResult,
  type LibraryPreset,
  type LibraryPresetImportResult,
} from '@lexon/contracts';
import {
  DocumentUploadRepository,
  OutboxRepository,
  TenantDatabase,
  documentProcessJobId,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  StoragePort,
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';

const PRESET_ROOT = fileURLToPath(
  new URL('../../../assets/presets/', import.meta.url),
);

class CopyRefusal extends Error {
  constructor(
    readonly reason:
      | 'not_found'
      | 'target_not_accessible'
      | 'folder_not_found'
      | 'source_not_ready',
  ) {
    super(reason);
  }
}

interface SourceBytes {
  displayName: string;
  mediaType: string;
  sizeBytes: number;
  sha256Hex: string;
  open(): Promise<{ plaintextLength: number; stream: NodeJS.ReadableStream }>;
}

/** F7.2 task 5 — copy-through-quarantine. Every copy is a machine-created
 * upload session whose plaintext is streamed into quarantine and then driven
 * through the same completion mutations as a client upload. Source ciphertext
 * is never shared or byte-copied. */
@Injectable()
export class LibraryCopyService {
  private readonly uploads = new DocumentUploadRepository();
  private readonly outbox = new OutboxRepository();
  private readonly audit = new AuditService();
  constructor(
    private readonly database: TenantDatabase,
    private readonly storage: StoragePort,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
  ) {}

  presets(): LibraryPreset[] {
    return JSON.parse(
      readFileSync(join(PRESET_ROOT, 'manifest.json'), 'utf8'),
    ) as LibraryPreset[];
  }

  async copyDocuments(
    ctx: TenantRequestContext,
    scope: string,
    kind: string,
    input: unknown,
  ): Promise<LibraryCopyResult> {
    const body = LibraryCopyInputSchema.parse(input);
    const result: LibraryCopyResult = { succeeded: [], refused: [] };
    for (const documentId of body.documentIds) {
      try {
        const copied = await this.database.withTenant(
          { orgId: ctx.orgId, userId: ctx.userId },
          async (tx) => {
            const source = await this.librarySource(
              tx,
              ctx,
              documentId,
              scope,
              kind,
            );
            return this.copyOne(
              tx,
              ctx,
              source,
              {
                projectId: body.targetProjectId,
                folderId: body.targetFolderId ?? null,
              },
              documentId,
            );
          },
        );
        result.succeeded.push({ documentId, ...copied });
      } catch (error) {
        if (!(error instanceof CopyRefusal)) throw error;
        result.refused.push({ documentId, reason: error.reason });
      }
    }
    return result;
  }

  async importPreset(
    ctx: TenantRequestContext,
    presetId: string,
    input: unknown,
  ): Promise<LibraryPresetImportResult> {
    const body = LibraryPresetImportInputSchema.parse(input);
    const preset = this.presets().find((entry) => entry.id === presetId);
    if (!preset) throw new IdentityError('NOT_FOUND', 404);
    const bytes = new Uint8Array(
      readFileSync(join(PRESET_ROOT, preset.fileName)),
    );
    const source: SourceBytes = {
      displayName: preset.fileName,
      mediaType: preset.mediaType,
      sizeBytes: preset.sizeBytes,
      sha256Hex: preset.sha256,
      async open() {
        return {
          plaintextLength: bytes.length,
          stream: Readable.from([bytes], { objectMode: false }),
        };
      },
    };
    try {
      return await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          const target =
            'targetProjectId' in body
              ? {
                  projectId: body.targetProjectId,
                  folderId: body.targetFolderId ?? null,
                }
              : {
                  projectId: null,
                  folderId: null,
                  libraryScope: body.targetLibraryScope,
                  libraryKind: body.targetLibraryKind,
                  libraryOwnerUserId:
                    body.targetLibraryScope === 'personal' ? ctx.userId : null,
                };
          const copied = await this.copyOne(tx, ctx, source, target);
          return {
            documentId: copied.newDocumentId,
            documentVersionId: copied.newDocumentVersionId,
          };
        },
      );
    } catch (error) {
      if (error instanceof CopyRefusal)
        throw new IdentityError('NOT_FOUND', 404);
      throw error;
    }
  }

  private async librarySource(
    tx: TenantSession,
    ctx: TenantRequestContext,
    documentId: string,
    scope: string,
    kind: string,
  ): Promise<SourceBytes> {
    const { client } = requireSession(tx);
    const rows = await client.query(
      `SELECT v.id AS version_id,v.object_key,v.media_type,v.size_bytes,encode(v.sha256,'hex') AS sha256,v.original_file_name,v.status
       FROM app.documents d JOIN app.document_versions v ON v.org_id=d.org_id AND v.id=d.current_version_id
       WHERE d.org_id=$1 AND d.id=$2 AND d.library_scope=$3 AND d.library_kind=$4 AND d.deleted_at IS NULL`,
      [ctx.orgId, documentId, scope, kind],
    );
    const row = rows.rows[0] as
      | {
          version_id: string;
          object_key: string | null;
          media_type: string;
          size_bytes: number;
          sha256: string;
          original_file_name: string;
          status: string;
        }
      | undefined;
    if (!row) throw new CopyRefusal('not_found');
    if (!row.object_key || row.status !== 'ready')
      throw new CopyRefusal('source_not_ready');
    return {
      displayName: row.original_file_name,
      mediaType: row.media_type,
      sizeBytes: Number(row.size_bytes),
      sha256Hex: row.sha256,
      open: async () => {
        const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
        return this.encrypted.openActive({
          key: row.object_key!,
          orgId: ctx.orgId,
          objectId: row.version_id,
          dekId: dek.dekId,
          dek: dek.dek,
        });
      },
    };
  }

  private async copyOne(
    tx: TenantSession,
    ctx: TenantRequestContext,
    source: SourceBytes,
    target: {
      projectId: string | null;
      folderId: string | null;
      libraryScope?: string;
      libraryKind?: string;
      libraryOwnerUserId?: string | null;
    },
    auditSourceDocumentId?: string,
  ): Promise<{ newDocumentId: string; newDocumentVersionId: string }> {
    const { client } = requireSession(tx);
    if (target.projectId) {
      // Q10 order inside this transaction: the source was resolved under RLS
      // immediately before this target check; project RLS hides deny-listed
      // and nonmember targets, and viewer is not a write role.
      const access = await this.uploads.projectAccess(tx, target.projectId);
      if (!access || access.access === 'viewer')
        throw new CopyRefusal('target_not_accessible');
      if (target.folderId) {
        const folder = await client.query(
          `SELECT id FROM app.folders WHERE org_id=$1 AND id=$2 AND project_id=$3 FOR UPDATE`,
          [ctx.orgId, target.folderId, target.projectId],
        );
        if (!folder.rows.length) throw new CopyRefusal('folder_not_found');
      }
    }
    if (!target.projectId) {
      const access = await client.query(
        `SELECT ops.lexon_library_access($1,$2,$3,$4,$5) AS access`,
        [
          ctx.orgId,
          target.libraryScope,
          target.libraryKind,
          target.libraryOwnerUserId ?? null,
          ctx.userId,
        ],
      );
      if (
        (access.rows[0] as { access?: string } | undefined)?.access !== 'owner'
      )
        throw new CopyRefusal('target_not_accessible');
    }
    const sessionId = randomUUID();
    const fileId = randomUUID();
    const documentId = randomUUID();
    const versionId = randomUUID();
    const key = `quarantine/${ctx.orgId}/${sessionId}/${fileId}/${randomUUID()}`;
    if (target.projectId) {
      await this.uploads.insertSession(tx, {
        id: sessionId,
        projectId: target.projectId,
        libraryScope: null,
        libraryKind: null,
        libraryOwnerUserId: null,
        ownerUserId: ctx.userId,
        fileCount: 1,
        totalBytes: source.sizeBytes,
        folderId: target.folderId,
      });
    } else {
      await client.query(
        `INSERT INTO app.document_upload_sessions(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,owner_user_id,file_count,total_bytes)
         VALUES($1,$2,NULL,$3,$4,$5,$6,1,$7)`,
        [
          ctx.orgId,
          sessionId,
          target.libraryScope,
          target.libraryKind,
          target.libraryOwnerUserId ?? null,
          ctx.userId,
          source.sizeBytes,
        ],
      );
    }
    await this.uploads.insertFile(tx, {
      sessionId,
      id: fileId,
      declaredName: source.displayName,
      relativePath: null,
      mediaType: source.mediaType,
      sizeBytes: source.sizeBytes,
      sha256Hex: source.sha256Hex,
      targetDocumentId: null,
      quarantineObjectKey: key,
    });
    const opened = await source.open();
    if (opened.plaintextLength !== source.sizeBytes)
      throw new CopyRefusal('source_not_ready');
    await this.storage.putStream(
      key,
      opened.stream as Readable,
      opened.plaintextLength,
    );
    // The internal bytes then take the normal completion gates: exact size
    // and magic inspection happen after the quarantine write, never before it
    // as a trusted-source shortcut.
    const head = await this.storage.head(key);
    if (!head || head.contentLength !== source.sizeBytes)
      throw new Error('Copy storage write failed');
    const prefix = await this.storage.get(key, {
      start: 0,
      endInclusive: Math.min(source.sizeBytes, 64 * 1024) - 1,
    });
    if (!documentMediaTypeMatchesMagic(source.mediaType, prefix))
      throw new Error('Copy source type mismatch');
    if (target.projectId) {
      await client.query(
        `INSERT INTO app.documents(org_id,id,project_id,folder_id,uploaded_by_user_id,display_name,version_count)
         VALUES($1,$2,$3,$4,$5,$6,0)`,
        [
          ctx.orgId,
          documentId,
          target.projectId,
          target.folderId,
          ctx.userId,
          source.displayName,
        ],
      );
    } else {
      await client.query(
        `INSERT INTO app.documents(org_id,id,project_id,library_scope,library_kind,library_owner_user_id,uploaded_by_user_id,display_name,version_count)
         VALUES($1,$2,NULL,$3,$4,$5,$6,$7,0)`,
        [
          ctx.orgId,
          documentId,
          target.libraryScope,
          target.libraryKind,
          target.libraryOwnerUserId ?? null,
          ctx.userId,
          source.displayName,
        ],
      );
    }
    await this.uploads.insertVersion(tx, {
      id: versionId,
      documentId,
      versionNumber: 1,
      originalFileName: source.displayName,
      mediaType: source.mediaType,
      sizeBytes: source.sizeBytes,
      sha256Hex: source.sha256Hex,
      createdByUserId: ctx.userId,
    });
    await this.uploads.completeFile(tx, {
      sessionId,
      fileId,
      documentId,
      versionId,
    });
    await this.uploads.closeSession(tx, sessionId, 'completed');
    const projectId = target.projectId;
    if (projectId) {
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'document.version_created.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: {
          projectId,
          documentId,
          documentVersionId: versionId,
          versionNumber: 1,
        },
      });
      await this.audit.append(tx, {
        version: 1,
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        type: 'document.uploaded.v1',
        outcome: 'success',
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        metadata: {
          projectId,
          documentId,
          documentVersionId: versionId,
          versionNumber: 1,
          sizeBytes: source.sizeBytes,
        },
      });
      if (auditSourceDocumentId)
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'document.copied.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            sourceDocumentId: auditSourceDocumentId,
            documentId,
            targetProjectId: projectId,
          },
        });
    }
    await this.outbox.append(
      tx,
      {
        type: 'document.process.v1',
        ctx: { orgId: ctx.orgId, userId: ctx.userId },
        payload: { documentVersionId: versionId },
      },
      { id: documentProcessJobId(versionId), queue: 'document' },
    );
    return { newDocumentId: documentId, newDocumentVersionId: versionId };
  }
}
