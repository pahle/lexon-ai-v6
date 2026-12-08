import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  DOCUMENT_ACCEPTED_TYPES,
  documentMediaTypeMatchesMagic,
  DocumentUploadSessionCreateInputSchema,
  type DocumentReasonCode,
  type DocumentUploadSession,
  type DocumentUploadSessionFile,
} from '@lexon/contracts';
import {
  DocumentUploadRepository,
  OutboxRepository,
  TenantDatabase,
  documentProcessJobId,
  type TenantSession,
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
import {
  UploadDirectoryRepository,
  containerColumns,
  type FolderRecord,
  type UploadContainer,
} from './upload-directory.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const invalid = () => new IdentityError('VALIDATION_ERROR', 422);
const rejected = () => new IdentityError('REQUEST_REJECTED', 429);
const conflict = () => new IdentityError('CONFLICT', 409);

const PRESIGN_EXPIRY_SECONDS = 3600;
const MAGIC_RANGE_BYTES = 64 * 1024;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function extensionMatchesType(name: string, mediaType: string): boolean {
  const extension = `.${extensionOf(name)}`;
  return DOCUMENT_ACCEPTED_TYPES.some(
    (type) =>
      type.mediaType === mediaType &&
      (type.extensions as readonly string[]).includes(extension),
  );
}

function sha256HexToBase64(hex: string): string {
  return Buffer.from(hex, 'hex').toString('base64');
}

function magicMatches(mediaType: string, prefix: Uint8Array): boolean {
  return documentMediaTypeMatchesMagic(mediaType, prefix);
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
    relative_path: row.relativePath,
  };
}

function toWireSession(
  session: UploadSessionRow,
  files: UploadSessionFileRow[],
  uploadUrls?: Map<string, string>,
): DocumentUploadSession {
  return {
    id: session.id,
    projectId: session.projectId,
    folderId: session.folderId,
    libraryScope: session.libraryScope,
    libraryKind: session.libraryKind,
    libraryOwnerUserId: session.libraryOwnerUserId,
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

function sessionMatchesContainer(
  session: UploadSessionRow,
  container: UploadContainer,
): boolean {
  if (container.kind === 'project')
    return session.projectId === container.projectId;
  return (
    session.projectId === null &&
    session.libraryScope === container.scope &&
    session.libraryKind === container.libraryKind &&
    session.libraryOwnerUserId === container.ownerUserId
  );
}

function containerAuditMetadata(container: UploadContainer) {
  if (container.kind === 'project') return { projectId: container.projectId };
  return {
    libraryScope: container.scope,
    libraryKind: container.libraryKind,
    libraryOwnerUserId: container.ownerUserId,
  };
}

function folderSegments(relativePath: string | null): string[] {
  if (!relativePath) return [];
  return relativePath.split('/').slice(0, -1);
}

type MaterializeResult =
  | {
      outcome: 'ok';
      folderId: string | null;
      createdFolders: Array<{ id: string; parentId: string | null }>;
    }
  | {
      outcome: 'refused';
      reason:
        'folder_depth_exceeded' | 'folder_name_collision' | 'folder_not_found';
    };

@Injectable()
export class UploadSessionsService {
  private readonly uploads = new DocumentUploadRepository();
  private readonly directories = new UploadDirectoryRepository();
  private readonly outbox = new OutboxRepository();
  private readonly audit = new AuditService();
  constructor(
    private readonly database: TenantDatabase,
    private readonly storage: StoragePort,
    private readonly limiter: DocumentLimiter,
  ) {}

  async #access(tx: TenantSession, container: UploadContainer) {
    if (container.kind === 'project')
      return this.uploads.projectAccess(tx, container.projectId);
    const access = await this.directories.libraryAccess(tx, {
      scope: container.scope,
      libraryKind: container.libraryKind,
      ownerUserId: container.ownerUserId,
    });
    return access === 'none' ? null : { access };
  }

  #canWrite(container: UploadContainer, access: string): boolean {
    return container.kind === 'project'
      ? access === 'owner' || access === 'editor'
      : access === 'owner';
  }

  async #materialize(
    tx: TenantSession,
    container: UploadContainer,
    session: UploadSessionRow,
    file: UploadSessionFileRow,
  ): Promise<MaterializeResult> {
    const segments = folderSegments(file.relativePath);
    let parent: FolderRecord | null = null;
    if (session.folderId) {
      parent = await this.directories.lockFolderInContainer(
        tx,
        container,
        session.folderId,
      );
      if (!parent) return { outcome: 'refused', reason: 'folder_not_found' };
    } else {
      await this.directories.lockContainerRoot(tx, container);
    }
    const baseDepth = parent?.depth ?? 0;
    if (baseDepth + segments.length > 10)
      return { outcome: 'refused', reason: 'folder_depth_exceeded' };
    const createdFolders: Array<{ id: string; parentId: string | null }> = [];
    let parentId = session.folderId;
    let depth = baseDepth;
    for (const [index, segment] of segments.entries()) {
      let child = await this.directories.childFolderInContainer(
        tx,
        container,
        parentId,
        segment,
      );
      if (child && index === 0) {
        const sameUpload = await this.directories.hasCompletedSiblingRoot(
          tx,
          session.id,
          segment,
        );
        if (!sameUpload)
          return { outcome: 'refused', reason: 'folder_name_collision' };
      }
      if (!child) {
        child = await this.directories.insertFolder(tx, container, {
          id: randomUUID(),
          parentId,
          name: segment,
          depth: depth + 1,
        });
        createdFolders.push({ id: child.id, parentId: child.parentId });
      }
      parentId = child.id;
      depth = child.depth;
      if (index + 1 < segments.length) {
        child = await this.directories.lockFolderInContainer(
          tx,
          container,
          child.id,
        );
        if (!child) return { outcome: 'refused', reason: 'folder_not_found' };
        parentId = child.id;
        depth = child.depth;
      }
    }
    return { outcome: 'ok', folderId: parentId, createdFolders };
  }

  async create(
    ctx: TenantRequestContext,
    identity: VerifiedIdentity,
    container: UploadContainer,
    input: unknown,
  ): Promise<DocumentUploadSession> {
    const body = DocumentUploadSessionCreateInputSchema.parse(input);
    if (!(await this.limiter.consumeSession(ctx.userId))) throw rejected();
    for (const file of body.files)
      if (!extensionMatchesType(file.name, file.mediaType)) throw invalid();
    const sessionId = randomUUID();
    const uploadUrls = new Map<string, string>();
    const columns = containerColumns(container);
    const session = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.#access(tx, container);
        if (!access) throw notFound();
        if (!this.#canWrite(container, access.access)) throw forbidden();
        if (body.folderId) {
          const folder = await this.directories.folderInContainer(
            tx,
            container,
            body.folderId,
          );
          if (!folder) throw invalid();
        }
        for (const file of body.files) {
          if (file.duplicateAction !== 'upload_as_new_version') continue;
          const target = await this.uploads.documentInContainer(tx, {
            documentId: file.targetDocumentId!,
            ...columns,
          });
          if (!target) throw invalid();
        }
        const totalBytes = body.files.reduce(
          (total, file) => total + file.sizeBytes,
          0,
        );
        await this.uploads.insertSession(tx, {
          id: sessionId,
          ...columns,
          folderId: body.folderId ?? null,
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
            relativePath: file.relative_path ?? null,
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
    void identity;
    return toWireSession(session!, files, uploadUrls);
  }

  async get(
    ctx: TenantRequestContext,
    container: UploadContainer,
    sessionId: string,
  ): Promise<DocumentUploadSession> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.#access(tx, container);
        if (!access) throw notFound();
        const session = await this.uploads.session(tx, sessionId);
        if (!session || !sessionMatchesContainer(session, container))
          throw notFound();
        const privileged =
          container.kind === 'project'
            ? session.ownerUserId === ctx.userId ||
              access.access === 'owner' ||
              access.access === 'editor'
            : session.ownerUserId === ctx.userId || access.access === 'owner';
        if (!privileged) throw notFound();
        const files = await this.uploads.files(tx, sessionId);
        return toWireSession(session, files);
      },
    );
  }

  async complete(
    ctx: TenantRequestContext,
    container: UploadContainer,
    sessionId: string,
    fileId: string,
  ): Promise<DocumentUploadSessionFile> {
    const refusalCleanups: { key: string }[] = [];
    try {
      const result = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          const access = await this.#access(tx, container);
          if (!access) throw notFound();
          const session = await this.uploads.session(tx, sessionId);
          if (!session || !sessionMatchesContainer(session, container))
            throw notFound();
          const actor =
            container.kind === 'project'
              ? session.ownerUserId === ctx.userId ||
                access.access === 'owner' ||
                (access.access === 'editor' &&
                  session.ownerUserId === ctx.userId)
              : session.ownerUserId === ctx.userId || access.access === 'owner';
          if (!actor) throw notFound();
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
          // Folder liveness revalidation (F7.2 must-fix-2): an in-flight
          // session survives a folder cascade with its reference dangling,
          // and completion into the deleted folder is a state conflict —
          // never a document materializing where the user cannot find it.
          // The placement after the repeat short-circuit is deliberate: a
          // completed file stays an idempotent replay even when its folder
          // is gone, because the document already exists.
          if (session.folderId !== null) {
            const alive = await this.uploads.folderLockedAlive(
              tx,
              session.folderId,
            );
            if (!alive) throw conflict();
          }
          const key = file.quarantineObjectKey;
          if (!key) throw conflict();
          const auditBase = containerAuditMetadata(container);
          const refuse = async (reason: DocumentReasonCode) => {
            await this.uploads.refuseFile(tx, { sessionId, fileId, reason });
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type: 'document.upload_refused.v1',
              outcome: 'refused',
              orgId: ctx.orgId,
              actorUserId: ctx.userId,
              metadata: { ...auditBase, reason } as never,
            });
            refusalCleanups.push({ key });
            return this.uploads.fileForUpdate(tx, sessionId, fileId);
          };
          const head = await this.storage.head(key);
          if (!head || head.contentLength !== file.sizeBytes)
            return { file: (await refuse('size_mismatch'))!, session };
          const prefix = await this.storage.get(key, {
            start: 0,
            endInclusive: MAGIC_RANGE_BYTES - 1,
          });
          if (!magicMatches(file.mediaType, prefix))
            return { file: (await refuse('magic_mismatch'))!, session };
          const placement = await this.#materialize(
            tx,
            container,
            session,
            file,
          );
          if (placement.outcome === 'refused')
            return { file: (await refuse(placement.reason))!, session };
          for (const folder of placement.createdFolders)
            await this.audit.append(tx, {
              version: 1,
              eventId: randomUUID(),
              occurredAt: new Date().toISOString(),
              type: 'folder.created.v1',
              outcome: 'success',
              orgId: ctx.orgId,
              actorUserId: ctx.userId,
              metadata: {
                ...auditBase,
                folderId: folder.id,
                parentFolderId: folder.parentId,
              },
            });
          const versionId = randomUUID();
          let documentId: string;
          let versionNumber = 1;
          if (file.targetDocumentId) {
            const locked = await this.uploads.lockDocument(
              tx,
              file.targetDocumentId,
            );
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
              ...containerColumns(container),
              folderId: placement.folderId,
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
              ...auditBase,
              documentId,
              documentVersionId: versionId,
              versionNumber,
            } as never,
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
              ...auditBase,
              documentId,
              documentVersionId: versionId,
              versionNumber,
              sizeBytes: file.sizeBytes,
            } as never,
          });
          const done = await this.uploads.fileForUpdate(tx, sessionId, fileId);
          return { file: done!, session };
        },
      );
      return toWireFile(result.file);
    } finally {
      for (const cleanup of refusalCleanups)
        await this.storage.delete(cleanup.key).catch(() => undefined);
    }
  }

  async cancel(
    ctx: TenantRequestContext,
    container: UploadContainer,
    sessionId: string,
  ): Promise<void> {
    const keys = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.#access(tx, container);
        if (!access) throw notFound();
        const session = await this.uploads.session(tx, sessionId);
        if (!session || !sessionMatchesContainer(session, container))
          throw notFound();
        const actor =
          container.kind === 'project'
            ? session.ownerUserId === ctx.userId ||
              access.access === 'owner' ||
              access.access === 'editor'
            : session.ownerUserId === ctx.userId || access.access === 'owner';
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
