import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DocumentUploadSessionCreateInputSchema,
  type DocumentUploadSession,
  type DocumentUploadSessionFile,
} from '@lexon/contracts';
import {
  DocumentUploadRepository,
  OutboxRepository,
  TenantDatabase,
  documentProcessJobId,
  type UploadSessionFileRow,
  type UploadSessionRow,
} from '../../infrastructure/db/index.js';
import { StoragePort } from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import {
  IdentityError,
  type TenantRequestContext,
  type VerifiedIdentity,
} from '../identity-access/index.js';
import { DocumentLimiter } from './document-limiter.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const invalid = () => new IdentityError('VALIDATION_ERROR', 422);
const rejected = () => new IdentityError('REQUEST_REJECTED', 429);
const conflict = () => new IdentityError('CONFLICT', 409);

const PRESIGN_EXPIRY_SECONDS = 3600;
const MAGIC_RANGE_BYTES = 64 * 1024;

const PDF_MEDIA = 'application/pdf';
const DOCX_MEDIA =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function extensionMatchesType(name: string, mediaType: string): boolean {
  const extension = extensionOf(name);
  if (mediaType === PDF_MEDIA) return extension === 'pdf';
  if (mediaType === DOCX_MEDIA) return extension === 'docx';
  return false;
}

function sha256HexToBase64(hex: string): string {
  return Buffer.from(hex, 'hex').toString('base64');
}

/** Bounded magic-byte interpretation of the first chunk of the object. PDF
 * carries `%PDF-` at offset zero; DOCX is a ZIP whose local header stream must
 * include the `[Content_Types].xml` part — in practice the first entry, but
 * the scan covers the bounded prefix so reordered archives still pass. The
 * worker remains the full validation authority (spec §6.5). */
function magicMatches(mediaType: string, prefix: Uint8Array): boolean {
  if (mediaType === PDF_MEDIA) {
    return (
      prefix.length >= 5 &&
      prefix[0] === 0x25 &&
      prefix[1] === 0x50 &&
      prefix[2] === 0x44 &&
      prefix[3] === 0x46 &&
      prefix[4] === 0x2d
    );
  }
  if (mediaType === DOCX_MEDIA) {
    if (
      prefix.length < 4 ||
      prefix[0] !== 0x50 ||
      prefix[1] !== 0x4b ||
      prefix[2] !== 0x03 ||
      prefix[3] !== 0x04
    )
      return false;
    const needle = Buffer.from('[Content_Types].xml', 'ascii');
    return Buffer.from(prefix).includes(needle);
  }
  return false;
}

function toWireFile(row: UploadSessionFileRow): DocumentUploadSessionFile {
  return {
    id: row.id,
    name: row.declaredName,
    mediaType: row.mediaType as DocumentUploadSessionFile['mediaType'],
    sizeBytes: row.sizeBytes,
    sha256: row.sha256Hex,
    state: row.state,
    refusalReason:
      row.refusalReason as DocumentUploadSessionFile['refusalReason'],
    targetDocumentId: row.targetDocumentId,
    documentId: row.resultingDocumentId,
    documentVersionId: row.resultingVersionId,
  };
}

function toWireSession(
  session: UploadSessionRow,
  files: UploadSessionFileRow[],
  projectId: string,
  uploadUrls?: Map<string, string>,
): DocumentUploadSession {
  return {
    id: session.id,
    projectId,
    state: session.state,
    files: files.map((file) => {
      const wire = toWireFile(file);
      const url = uploadUrls?.get(file.id);
      return url ? { ...wire, uploadUrl: url } : wire;
    }),
    expiresAt: session.expiresAt.toISOString(),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}

@Injectable()
export class UploadSessionsService {
  private readonly uploads = new DocumentUploadRepository();
  private readonly outbox = new OutboxRepository();
  private readonly audit = new AuditService();
  constructor(
    private readonly database: TenantDatabase,
    private readonly storage: StoragePort,
    private readonly limiter: DocumentLimiter,
  ) {}

  /** Project access with the invisible/denied/nonexistent collapse: null is
   * the identical 404 for every negative. */
  private async requireProject(
    ctx: TenantRequestContext,
    projectId: string,
    write: boolean,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.uploads.projectAccess(tx, projectId);
        if (!access) throw notFound();
        if (write && access.access === 'viewer') throw forbidden();
        return access;
      },
    );
  }

  async create(
    ctx: TenantRequestContext,
    identity: VerifiedIdentity,
    projectId: string,
    input: unknown,
  ): Promise<DocumentUploadSession> {
    const body = DocumentUploadSessionCreateInputSchema.parse(input);
    if (!(await this.limiter.consumeSession(ctx.userId))) throw rejected();
    // Declared extension/MIME pairs are validated for the whole manifest
    // before any row exists — a mismatch is a client contract violation, not
    // a per-file upload outcome.
    for (const file of body.files)
      if (!extensionMatchesType(file.name, file.mediaType)) throw invalid();
    const sessionId = randomUUID();
    const uploadUrls = new Map<string, string>();
    const session = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.uploads.projectAccess(tx, projectId);
        if (!access) throw notFound();
        if (access.access === 'viewer') throw forbidden();
        // Duplicate targets must be live documents in this project — a
        // cross-project or invisible target is a validation failure without
        // any existence oracle.
        for (const file of body.files) {
          if (file.duplicateAction !== 'upload_as_new_version') continue;
          const target = await this.uploads.documentInProject(tx, {
            documentId: file.targetDocumentId!,
            projectId,
          });
          if (!target) throw invalid();
        }
        const totalBytes = body.files.reduce(
          (total, file) => total + file.sizeBytes,
          0,
        );
        await this.uploads.insertSession(tx, {
          id: sessionId,
          projectId,
          ownerUserId: ctx.userId,
          fileCount: body.files.length,
          totalBytes,
        });
        for (const file of body.files) {
          const key = `quarantine/${ctx.orgId}/${sessionId}/${file.fileId}/${randomUUID()}`;
          await this.uploads.insertFile(tx, {
            sessionId,
            id: file.fileId,
            declaredName: file.name,
            mediaType: file.mediaType,
            sizeBytes: file.sizeBytes,
            sha256Hex: file.sha256,
            targetDocumentId: file.targetDocumentId ?? null,
            quarantineObjectKey: key,
          });
          uploadUrls.set(
            file.fileId,
            await this.storage.presignPut(key, {
              expiresInSeconds: PRESIGN_EXPIRY_SECONDS,
              contentType: file.mediaType,
              contentLength: file.sizeBytes,
              checksumSha256Base64: sha256HexToBase64(file.sha256),
            }),
          );
        }
        return this.uploads.session(tx, sessionId);
      },
    );
    const files = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      (tx) => this.uploads.files(tx, sessionId),
    );
    return toWireSession(session!, files, projectId, uploadUrls);
  }

  async get(
    ctx: TenantRequestContext,
    projectId: string,
    sessionId: string,
  ): Promise<DocumentUploadSession> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.uploads.projectAccess(tx, projectId);
        if (!access) throw notFound();
        const session = await this.uploads.session(tx, sessionId);
        if (!session || session.projectId !== projectId) throw notFound();
        // Only the session owner or a project owner/editor may read — a
        // viewer who did not create the session gets the same 404 as a
        // nonexistent one (spec §5).
        const privileged =
          session.ownerUserId === ctx.userId ||
          access.access === 'owner' ||
          access.access === 'editor';
        if (!privileged) throw notFound();
        const files = await this.uploads.files(tx, sessionId);
        return toWireSession(session, files, projectId);
      },
    );
  }

  async complete(
    ctx: TenantRequestContext,
    projectId: string,
    sessionId: string,
    fileId: string,
  ): Promise<DocumentUploadSessionFile> {
    const refusalCleanups: { key: string }[] = [];
    try {
      const result = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          const access = await this.uploads.projectAccess(tx, projectId);
          if (!access) throw notFound();
          const session = await this.uploads.session(tx, sessionId);
          if (!session || session.projectId !== projectId) throw notFound();
          const actor =
            session.ownerUserId === ctx.userId ||
            access.access === 'owner' ||
            (access.access === 'editor' && session.ownerUserId === ctx.userId);
          if (!actor) throw notFound();
          // The row lock is the convergence point for concurrent completes —
          // the loser blocks here, then observes the winner's committed
          // state below and returns the same result.
          const file = await this.uploads.fileForUpdate(tx, sessionId, fileId);
          if (!file) throw notFound();
          if (file.state === 'completed')
            return { file, session, repeat: true as const };
          if (
            session.state !== 'open' ||
            session.expiresAt.getTime() <= Date.now()
          )
            throw conflict();
          if (file.state === 'refused' || file.state === 'cancelled')
            throw conflict();
          const key = file.quarantineObjectKey;
          if (!key) throw conflict();
          const refuse = async (reason: 'size_mismatch' | 'magic_mismatch') => {
            await this.uploads.refuseFile(tx, {
              sessionId,
              fileId,
              reason,
            });
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type: 'document.upload_refused.v1',
              outcome: 'refused',
              orgId: ctx.orgId,
              actorUserId: ctx.userId,
              metadata: { projectId, reason },
            });
            refusalCleanups.push({ key });
            return this.uploads.fileForUpdate(tx, sessionId, fileId);
          };
          // Exact size first — never read a large object through the API.
          const head = await this.storage.head(key);
          if (!head || head.contentLength !== file.sizeBytes)
            return { file: (await refuse('size_mismatch'))!, session };
          const prefix = await this.storage.get(key, {
            start: 0,
            endInclusive: MAGIC_RANGE_BYTES - 1,
          });
          if (!magicMatches(file.mediaType, prefix))
            return { file: (await refuse('magic_mismatch'))!, session };
          // Version allocation: new-version uploads lock the target document
          // and take the next number; keep-both creates a fresh document.
          const versionId = randomUUID();
          let documentId: string;
          let versionNumber = 1;
          if (file.targetDocumentId) {
            const locked = await this.uploads.lockDocument(
              tx,
              file.targetDocumentId,
            );
            // The target was validated at create time; if it is gone now the
            // document was deleted mid-session — a state conflict, never a
            // file-content refusal.
            if (!locked) throw conflict();
            documentId = file.targetDocumentId;
            versionNumber = locked.versionCount + 1;
            await this.uploads.insertVersion(tx, {
              id: versionId,
              documentId,
              versionNumber,
              originalFileName: file.declaredName,
              mediaType: file.mediaType,
              sizeBytes: file.sizeBytes,
              sha256Hex: file.sha256Hex,
              createdByUserId: ctx.userId,
            });
          } else {
            documentId = randomUUID();
            await this.uploads.insertDocument(tx, {
              id: documentId,
              projectId,
              uploadedByUserId: ctx.userId,
              displayName: file.declaredName,
            });
            await this.uploads.insertVersion(tx, {
              id: versionId,
              documentId,
              versionNumber: 1,
              originalFileName: file.declaredName,
              mediaType: file.mediaType,
              sizeBytes: file.sizeBytes,
              sha256Hex: file.sha256Hex,
              createdByUserId: ctx.userId,
            });
          }
          await this.uploads.completeFile(tx, {
            sessionId,
            fileId,
            documentId,
            versionId,
          });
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
              versionNumber,
            },
          });
          await this.outbox.append(
            tx,
            {
              type: 'document.process.v1',
              ctx: { orgId: ctx.orgId, userId: ctx.userId },
              payload: { documentVersionId: versionId },
            },
            { id: documentProcessJobId(versionId), queue: 'document' },
          );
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
              versionNumber,
              sizeBytes: file.sizeBytes,
            },
          });
          const done = await this.uploads.fileForUpdate(tx, sessionId, fileId);
          return { file: done!, session };
        },
      );
      return toWireFile(result.file);
    } finally {
      // Best-effort object deletion after the refusal transaction commits —
      // a failure here is reconciled by the worker rather than making the
      // user-visible result inconsistent (spec §6.5).
      for (const cleanup of refusalCleanups)
        await this.storage.delete(cleanup.key).catch(() => undefined);
    }
  }

  async cancel(
    ctx: TenantRequestContext,
    projectId: string,
    sessionId: string,
  ): Promise<void> {
    const keys = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.uploads.projectAccess(tx, projectId);
        if (!access) throw notFound();
        const session = await this.uploads.session(tx, sessionId);
        if (!session || session.projectId !== projectId) throw notFound();
        const actor =
          session.ownerUserId === ctx.userId ||
          access.access === 'owner' ||
          access.access === 'editor';
        if (!actor) throw notFound();
        if (session.state !== 'open') throw conflict();
        const files = await this.uploads.files(tx, sessionId);
        await this.uploads.cancelOpenFiles(tx, sessionId);
        await this.uploads.closeSession(tx, sessionId, 'cancelled');
        return files
          .filter(
            (file) => file.state === 'pending' || file.state === 'uploaded',
          )
          .map((file) => file.quarantineObjectKey)
          .filter((key): key is string => typeof key === 'string');
      },
    );
    for (const key of keys)
      await this.storage.delete(key).catch(() => undefined);
  }
}
