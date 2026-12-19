import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { pgFailure } from '../../infrastructure/db/index.js';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import {
  IdentityError,
  OrganizationAuthPort,
  type TenantRequestContext,
  type VerifiedIdentity,
} from '../identity-access/index.js';
import { AuditService } from '../audit/index.js';
import {
  FolderRepository,
  type FolderContainer,
  type FolderDocumentRow,
  type FolderRow,
  type FolderVersionRow,
} from './folder.repository.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);

const listCursorSchema = z.tuple([
  z.literal(1),
  z.enum(['name', 'uploaded']),
  z.string(),
  z.uuid(),
]);

function encodeListCursor(
  sort: 'name' | 'uploaded',
  sortKey: string,
  id: string,
): string {
  return Buffer.from(JSON.stringify([1, sort, sortKey, id]), 'utf8').toString(
    'base64url',
  );
}

function decodeListCursor(
  raw: string,
): { sort: 'name' | 'uploaded'; sortKey: string; id: string } | null {
  try {
    const parsed = listCursorSchema.safeParse(
      JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')),
    );
    if (!parsed.success) return null;
    return {
      sort: parsed.data[1],
      sortKey: parsed.data[2],
      id: parsed.data[3],
    };
  } catch {
    return null;
  }
}

const STAGE_WIRE: Readonly<Record<string, string>> = {
  scanning: 'scan',
  validating: 'validate',
  converting: 'convert',
  extracting: 'extract',
  chunking: 'chunk',
};

function folderWire(row: FolderRow) {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    directDocumentCount: row.directDocumentCount,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function versionWire(
  version: FolderVersionRow,
  names?: ReadonlyMap<string, string>,
) {
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    mediaType: version.mediaType,
    sizeBytes: version.sizeBytes,
    status: version.status,
    stage: version.stage === null ? null : (STAGE_WIRE[version.stage] ?? null),
    reasonCode: version.reasonCode,
    pageCount: version.pageCount,
    lowTextPages: version.lowTextPages ?? [],
    language: version.language,
    processingAttempts: version.processingAttempts,
    ocrState: version.ocrState,
    ocrPagesDone: version.ocrPagesDone,
    ocrPagesTotal: version.ocrPagesTotal,
    ocrPageLimitTotal: version.ocrPageLimitTotal,
    ocrLowConfidencePages: [],
    ocrArtifactAvailable: false,
    previewState: version.previewState,
    uploadedByUserId: version.uploadedByUserId,
    ...(names?.get(version.uploadedByUserId) !== undefined
      ? { uploadedByName: names.get(version.uploadedByUserId) }
      : {}),
    originalFileName: version.originalFileName,
    createdAt: version.createdAt.toISOString(),
    activatedAt: version.activatedAt?.toISOString() ?? null,
    processedAt: version.processedAt?.toISOString() ?? null,
  };
}

function documentWire(
  row: FolderDocumentRow,
  versions: ReadonlyMap<string, FolderVersionRow>,
  names?: ReadonlyMap<string, string>,
) {
  const current = versions.get(row.id);
  return {
    id: row.id,
    projectId: row.projectId,
    folderId: row.folderId,
    libraryScope: row.libraryScope,
    libraryKind: row.libraryKind,
    libraryOwnerUserId: row.libraryOwnerUserId,
    displayName: row.displayName,
    versionCount: row.versionCount,
    currentVersion: current ? versionWire(current, names) : null,
    uploadedByUserId: row.uploadedByUserId,
    ...(names?.get(row.uploadedByUserId) !== undefined
      ? { uploadedByName: names.get(row.uploadedByUserId) }
      : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function hasDepthMessage(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  for (
    let depth = 0;
    depth < 6 && current && typeof current === 'object' && !seen.has(current);
    depth++
  ) {
    seen.add(current);
    const message = (current as { message?: unknown }).message;
    if (
      typeof message === 'string' &&
      message.includes('Folder depth exceeds 10')
    )
      return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function conflictOrDepth(error: unknown): never {
  const failure = pgFailure(error);
  if (
    failure.code === '23505' &&
    (failure.constraint === 'folders_root_name_unique' ||
      failure.constraint === 'folders_child_name_unique')
  )
    throw new IdentityError('CONFLICT', 409);
  if (failure.code === '23514' && hasDepthMessage(error))
    throw new IdentityError('folder_depth_exceeded', 422);
  throw error;
}

@Injectable()
export class FoldersService {
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly folders: FolderRepository,
    private readonly port?: OrganizationAuthPort,
  ) {}

  /** Uploader display names resolve outside the tenant transaction. A
   * departed member or directory failure degrades to an absent optional
   * name, matching the document read API. */
  async #memberNames(
    identity: VerifiedIdentity,
    orgId: string,
    userIds: ReadonlySet<string>,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!this.port || userIds.size === 0) return names;
    try {
      await this.port.transaction(identity, async (tx, headers) => {
        const result = await tx.call('listMembers', {
          headers,
          query: {
            organizationId: orgId,
            limit: 100,
            filterField: 'userId',
            filterOperator: 'in',
            filterValue: [...userIds],
          },
        });
        for (const member of result.members)
          if (userIds.has(member.userId))
            names.set(member.userId, member.user.name);
      });
    } catch {
      // The member directory is a best-effort label source.
    }
    return names;
  }

  async #access(tx: never, container: FolderContainer) {
    if (container.kind === 'project')
      return this.folders.projectAccess(tx, container.projectId);
    return this.folders.libraryAccess(tx, {
      scope: container.scope,
      libraryKind: container.libraryKind,
      ownerUserId: container.ownerUserId,
    });
  }

  async #requireVisible(tx: never, container: FolderContainer) {
    const access = await this.#access(tx, container);
    if (access === 'none') throw notFound();
    return access;
  }

  async #requireWrite(tx: never, container: FolderContainer) {
    const access = await this.#requireVisible(tx, container);
    const allowed =
      container.kind === 'project'
        ? access === 'owner' || access === 'editor'
        : access === 'owner';
    if (!allowed) throw forbidden();
    return access;
  }

  #auditMetadata(
    container: FolderContainer,
    folderId: string,
    parentId: string | null,
  ) {
    const base = { folderId, parentFolderId: parentId };
    if (container.kind === 'project')
      return { ...base, projectId: container.projectId };
    return {
      ...base,
      libraryScope: container.scope,
      libraryKind: container.libraryKind,
      libraryOwnerUserId: container.ownerUserId,
    };
  }

  async create(
    ctx: TenantRequestContext,
    container: FolderContainer,
    input: { name: string; parentId?: string | undefined },
  ) {
    try {
      return await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.#requireWrite(tx as never, container);
          let parentId: string | null = null;
          if (input.parentId !== undefined) {
            const parent = await this.folders.find(
              tx,
              container,
              input.parentId,
            );
            if (!parent) throw notFound();
            parentId = parent.id;
          }
          const id = randomUUID();
          const row = await this.folders.insert(tx, container, {
            id,
            parentId,
            name: input.name,
          });
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type: 'folder.created.v1',
            outcome: 'success',
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            metadata: this.#auditMetadata(container, row.id, parentId),
          });
          return folderWire(row);
        },
      );
    } catch (error) {
      conflictOrDepth(error);
    }
  }

  async rename(
    ctx: TenantRequestContext,
    container: FolderContainer,
    folderId: string,
    input: { name: string },
  ) {
    try {
      return await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx) => {
          await this.#requireWrite(tx as never, container);
          const existing = await this.folders.find(tx, container, folderId);
          if (!existing) throw notFound();
          const row = await this.folders.rename(tx, folderId, input.name);
          if (!row) throw notFound();
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type: 'folder.renamed.v1',
            outcome: 'success',
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            metadata: this.#auditMetadata(container, row.id, row.parentId),
          });
          return folderWire(row);
        },
      );
    } catch (error) {
      conflictOrDepth(error);
    }
  }

  async treeLevel(
    ctx: TenantRequestContext,
    identity: VerifiedIdentity,
    container: FolderContainer,
    input: {
      folderId?: string;
      sort?: 'name' | 'uploaded';
      cursor?: string;
      limit?: number;
    },
  ) {
    const sort = input.sort ?? 'uploaded';
    const limit = input.limit ?? 50;
    const decoded =
      input.cursor !== undefined ? decodeListCursor(input.cursor) : null;
    if (input.cursor !== undefined && decoded === null)
      throw new IdentityError('VALIDATION_ERROR', 400);
    if (decoded !== null && decoded.sort !== sort)
      throw new IdentityError('VALIDATION_ERROR', 400);
    const fetched = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#requireVisible(tx as never, container);
        let folder: FolderRow | null = null;
        let notice: 'folder_not_found' | undefined;
        if (input.folderId !== undefined) {
          folder = await this.folders.find(tx, container, input.folderId);
          if (!folder) notice = 'folder_not_found';
        }
        const levelFolderId = folder?.id ?? null;
        const [folders, rows, breadcrumbs] = await Promise.all([
          this.folders.children(tx, container, levelFolderId),
          this.folders.documentsInLevel(tx, container, {
            folderId: levelFolderId,
            sort,
            ...(decoded !== null
              ? { cursor: { sortKey: decoded.sortKey, id: decoded.id } }
              : {}),
            limit,
          }),
          folder
            ? this.folders.breadcrumbs(tx, folder.id)
            : Promise.resolve([]),
        ]);
        const pageRows = rows.slice(0, limit);
        const hasMore = rows.length > limit;
        const tail = pageRows[pageRows.length - 1];
        const nextCursor =
          hasMore && tail
            ? encodeListCursor(
                sort,
                sort === 'name'
                  ? tail.displayName.toLowerCase()
                  : tail.createdAt,
                tail.id,
              )
            : null;
        const versions = await this.folders.currentVersions(
          tx,
          pageRows.map((row) => row.id),
        );
        return {
          folder,
          notice,
          breadcrumbs,
          folders,
          pageRows,
          versions,
          nextCursor,
        };
      },
    );
    const uploaderIds = new Set<string>();
    for (const row of fetched.pageRows) {
      uploaderIds.add(row.uploadedByUserId);
      const version = fetched.versions.get(row.id);
      if (version) uploaderIds.add(version.uploadedByUserId);
    }
    const names = await this.#memberNames(identity, ctx.orgId, uploaderIds);
    return {
      folder: fetched.folder ? folderWire(fetched.folder) : null,
      ...(fetched.notice !== undefined ? { notice: fetched.notice } : {}),
      breadcrumbs: fetched.breadcrumbs,
      folders: fetched.folders.map(folderWire),
      documents: {
        items: fetched.pageRows.map((row) =>
          documentWire(row, fetched.versions, names),
        ),
        pageInfo: { nextCursor: fetched.nextCursor },
      },
    };
  }
}
