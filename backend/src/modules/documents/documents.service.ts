import { Injectable } from '@nestjs/common';
import {
  TenantDatabase,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  EncryptedObjectStorage,
  type OrganizationKeyProvider,
} from '../../infrastructure/storage/index.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  DocumentRepository,
  type DocumentRow,
  type DocumentVersionRow,
  type LibraryDocumentRow,
} from './document.repository.js';
import { AuditService } from '../audit/index.js';
import {
  admitLifecycleDeletion,
  OutboxRepository,
  documentCleanupJobId,
  documentOcrRetryJobId,
  documentPreviewRetryJobId,
  documentProcessJobId,
} from '../../infrastructure/db/index.js';
import { weakMatch } from './etag.js';
import { legalHoldConflict } from '../lifecycle/index.js';
import {
  currentIdentitySummary,
  currentVerifiedIdentity,
  IdentityError,
  type OrganizationAuthPort,
  type TenantRequestContext,
  type VerifiedIdentity,
} from '../identity-access/index.js';
import {
  LIBRARY_FILE_TYPE_MEDIA_TYPES,
  type DocumentContentSource,
  type LibraryFileType,
} from '@lexon/contracts';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);

/** Document read/manage service. The identical-404 discipline is deliberate:
 * absent, cross-project, denied and tombstoned documents all surface the
 * same NOT_FOUND — the service never reveals which lane failed. Object keys
 * and quarantine keys never leave this layer. */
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

/** The pipeline's internal stage markers use the *-ing forms; the contract's
 * DocumentStage enum is the short resume-marker vocabulary. The wire is the
 * anti-corruption boundary — anything unrecognized collapses to null rather
 * than leaking an unparseable shape. */
const STAGE_WIRE: Readonly<Record<string, string>> = {
  scanning: 'scan',
  validating: 'validate',
  converting: 'convert',
  extracting: 'extract',
  chunking: 'chunk',
};

/** Wire shape shared by the versions list and embedded current-version
 * summaries — object keys never leave this layer by design. */
function versionSummaryWire(
  version: DocumentVersionRow,
  names?: ReadonlyMap<string, string>,
  lowConfidencePages?: readonly number[],
) {
  return {
    id: version.id,
    uploadedByUserId: version.uploadedByUserId,
    ...(names?.get(version.uploadedByUserId) !== undefined
      ? { uploadedByName: names.get(version.uploadedByUserId) }
      : {}),
    versionNumber: version.versionNumber,
    mediaType: version.mediaType,
    sizeBytes: version.sizeBytes,
    status: version.status,
    stage: version.stage === null ? null : (STAGE_WIRE[version.stage] ?? null),
    reasonCode: version.reasonCode,
    pageCount: version.pageCount,
    lowTextPages: version.lowTextPages ?? [],
    // F7.1 enrichment state — states, counts, and page numbers only; the
    // artifact presence is a boolean because the object id is storage
    // internals and never leaves this layer.
    ocrState: version.ocrState,
    ocrPagesDone: version.ocrPagesDone,
    ocrPagesTotal: version.ocrPagesTotal,
    ocrPageLimitTotal: version.ocrPageLimitTotal,
    ocrLowConfidencePages: lowConfidencePages ?? [],
    ocrArtifactAvailable: version.ocrArtifactObjectId !== null,
    previewState: version.previewState,
    language: version.language,
    processingAttempts: version.processingAttempts,
    originalFileName: version.originalFileName,
    createdAt: version.createdAt,
    activatedAt: version.activatedAt,
    processedAt: version.processedAt,
  };
}

@Injectable()
export class DocumentsService {
  private readonly outbox = new OutboxRepository();
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly documents: DocumentRepository,
    private readonly keys: OrganizationKeyProvider,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly port?: OrganizationAuthPort,
    private readonly queuePrefix = 'bull',
  ) {}

  /** Member-directory display names, resolved OUTSIDE the tenant
   * transaction (the directory call must never hold a tenant connection).
   * A departed or unresolvable uploader yields no name — the wire field is
   * optional and the UI falls back to "Former member". Best-effort: a
   * directory failure degrades to absence, never a 500 on a read. */
  async #memberNames(
    identity: VerifiedIdentity,
    orgId: string,
    userIds: ReadonlySet<string>,
  ): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (userIds.size === 0) return names;
    try {
      await this.database.withTenant({ orgId }, async (tx) => {
        const { client } = requireSession(tx);
        const rows = await client.query<{ user_id: string; name: string }>(
          'SELECT user_id,name FROM ops.lexon_member_display_names($1,$2::uuid[])',
          [orgId, [...userIds]],
        );
        for (const row of rows.rows)
          if (userIds.has(row.user_id)) names.set(row.user_id, row.name);
      });
    } catch {
      // The member directory is a best-effort label source.
    }
    return names;
  }

  async #access(tx: never, ctx: TenantRequestContext, projectId: string) {
    const access = await this.documents.projectAccess(tx, projectId);
    if (!access) throw notFound();
    return access;
  }

  /** Keyset-paginated list with a weak validator over the exact response
   * body — the F4.4 polling contract: unchanged pages answer 304, any
   * mutation that reaches the page invalidates. Cursor/opaque-shape and
   * sort-mismatch inputs are client errors, never server crashes. */
  async list(
    ctx: TenantRequestContext,
    projectId: string,
    input: {
      query?: string;
      sort?: 'name' | 'uploaded';
      cursor?: string;
      limit?: number;
      ifNoneMatch?: string;
    },
  ): Promise<
    | {
        notModified: false;
        body: { items: unknown[]; pageInfo: { nextCursor: string | null } };
        etag: string;
      }
    | { notModified: true; etag: string }
  > {
    const sort = input.sort ?? 'uploaded';
    const limit = input.limit ?? 50;
    const cursorRaw = input.cursor;
    const decoded =
      cursorRaw !== undefined ? decodeListCursor(cursorRaw) : null;
    if (cursorRaw !== undefined && decoded === null)
      throw new IdentityError('VALIDATION_ERROR', 400);
    if (decoded !== null && decoded.sort !== sort)
      throw new IdentityError('VALIDATION_ERROR', 400);
    const fetched = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const rows = await this.documents.listInProject(tx, {
          projectId,
          ...(input.query !== undefined ? { query: input.query } : {}),
          sort,
          ...(decoded !== null
            ? { cursor: { sortKey: decoded.sortKey, id: decoded.id } }
            : {}),
          limit,
        });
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
        const versionMap = await this.#currentVersionMap(tx, pageRows);
        const lowConfidenceMap =
          await this.documents.ocrLowConfidencePagesByVersionIds(
            tx,
            [...versionMap.values()].map((version) => version.id),
          );
        return { pageRows, versionMap, nextCursor, lowConfidenceMap };
      },
    );
    // Uploader display names resolve through the member directory AFTER the
    // tenant transaction closes — one batch for the whole page, never per
    // row. The ETag digests the final body so a name change invalidates.
    const uploaderIds = new Set<string>();
    for (const row of fetched.pageRows) {
      uploaderIds.add(row.uploadedByUserId);
      const version = fetched.versionMap.get(row.id);
      if (version) uploaderIds.add(version.uploadedByUserId);
    }
    const names = await this.#memberNames(
      currentVerifiedIdentity(),
      ctx.orgId,
      uploaderIds,
    );
    const body = {
      items: fetched.pageRows.map((row) =>
        this.#wire(
          row,
          fetched.versionMap.get(row.id) ?? null,
          names,
          fetched.lowConfidenceMap,
        ),
      ),
      pageInfo: { nextCursor: fetched.nextCursor },
    };
    const etag = `W/"${createHash('sha256')
      .update(JSON.stringify(body), 'utf8')
      .digest('hex')}"`;
    if (weakMatch(input.ifNoneMatch, etag))
      return { notModified: true as const, etag };
    return { notModified: false as const, body, etag };
  }

  /** Flat library filename search. The lane deliberately shares the matter
   * list's uploaded-descending keyset discipline, opaque cursor tuple, limit+1
   * fetch, post-transaction member-name resolution, and weak ETag behavior.
   * Unlike the matter list there is no sort parameter in F7.2 task 7: the
   * collection-wide search order is fixed. Folder-scoped browse parameters are
   * task 3 scope and intentionally absent here. Reads are not audited, exactly
   * mirroring the existing matter document list. */
  async listLibrary(
    ctx: TenantRequestContext,
    collection: {
      scope: 'personal' | 'firm';
      kind: 'files' | 'templates';
    },
    input: {
      query?: string;
      documentId?: string;
      type?: LibraryFileType;
      cursor?: string;
      limit?: number;
      ifNoneMatch?: string;
    },
  ): Promise<
    | {
        notModified: false;
        body: { items: unknown[]; pageInfo: { nextCursor: string | null } };
        etag: string;
      }
    | { notModified: true; etag: string }
  > {
    if (
      collection.scope === 'firm' &&
      currentIdentitySummary().organization.kind !== 'team'
    )
      throw notFound();
    const limit = input.limit ?? 50;
    const cursorRaw = input.cursor;
    const decoded =
      cursorRaw !== undefined ? decodeListCursor(cursorRaw) : null;
    if (cursorRaw !== undefined && decoded === null)
      throw new IdentityError('VALIDATION_ERROR', 400);
    if (decoded !== null && decoded.sort !== 'uploaded')
      throw new IdentityError('VALIDATION_ERROR', 400);
    const ownerUserId = collection.scope === 'personal' ? ctx.userId : null;
    const fetched = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const rows = await this.documents.listInLibrary(tx, {
          scope: collection.scope,
          kind: collection.kind,
          ownerUserId,
          ...(input.query !== undefined ? { query: input.query } : {}),
          ...(input.documentId !== undefined
            ? { documentId: input.documentId }
            : {}),
          ...(input.type !== undefined
            ? { mediaTypes: LIBRARY_FILE_TYPE_MEDIA_TYPES[input.type] }
            : {}),
          ...(decoded !== null
            ? { cursor: { sortKey: decoded.sortKey, id: decoded.id } }
            : {}),
          limit,
        });
        const pageRows = rows.slice(0, limit);
        const hasMore = rows.length > limit;
        const tail = pageRows[pageRows.length - 1];
        const nextCursor =
          hasMore && tail
            ? encodeListCursor('uploaded', tail.createdAt, tail.id)
            : null;
        const versionMap = await this.#currentVersionMap(tx, pageRows);
        const lowConfidenceMap =
          await this.documents.ocrLowConfidencePagesByVersionIds(
            tx,
            [...versionMap.values()].map((version) => version.id),
          );
        return { pageRows, versionMap, nextCursor, lowConfidenceMap };
      },
    );
    const uploaderIds = new Set<string>();
    for (const row of fetched.pageRows) {
      uploaderIds.add(row.uploadedByUserId);
      const version = fetched.versionMap.get(row.id);
      if (version) uploaderIds.add(version.uploadedByUserId);
    }
    const names = await this.#memberNames(
      currentVerifiedIdentity(),
      ctx.orgId,
      uploaderIds,
    );
    const body = {
      items: fetched.pageRows.map((row) =>
        this.#libraryWire(
          row,
          fetched.versionMap.get(row.id) ?? null,
          names,
          fetched.lowConfidenceMap,
        ),
      ),
      pageInfo: { nextCursor: fetched.nextCursor },
    };
    const etag = `W/"${createHash('sha256')
      .update(JSON.stringify(body), 'utf8')
      .digest('hex')}"`;
    if (weakMatch(input.ifNoneMatch, etag))
      return { notModified: true as const, etag };
    return { notModified: false as const, body, etag };
  }

  async detail(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
  ) {
    const fetched = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const currentVersion =
          (await this.documents.latestVersionsByDocumentIds(tx, [row.id])).get(
            row.id,
          ) ?? null;
        const lowConfidenceMap =
          await this.documents.ocrLowConfidencePagesByVersionIds(
            tx,
            currentVersion ? [currentVersion.id] : [],
          );
        return { row, currentVersion, lowConfidenceMap };
      },
    );
    const uploaderIds = new Set<string>([fetched.row.uploadedByUserId]);
    if (fetched.currentVersion)
      uploaderIds.add(fetched.currentVersion.uploadedByUserId);
    const names = await this.#memberNames(
      currentVerifiedIdentity(),
      ctx.orgId,
      uploaderIds,
    );
    return this.#wire(
      fetched.row,
      fetched.currentVersion,
      names,
      fetched.lowConfidenceMap,
    );
  }

  #libraryWire(
    row: LibraryDocumentRow,
    currentVersion: DocumentVersionRow | null,
    names?: ReadonlyMap<string, string>,
    lowConfidenceMap?: ReadonlyMap<string, number[]>,
  ) {
    return {
      ...this.#wire(row, currentVersion, names, lowConfidenceMap),
      folderId: row.folderId,
    };
  }

  #wire(
    row: Omit<DocumentRow, 'projectId'> & { projectId: string | null },
    currentVersion: DocumentVersionRow | null,
    names?: ReadonlyMap<string, string>,
    lowConfidenceMap?: ReadonlyMap<string, number[]>,
  ) {
    return {
      id: row.id,
      projectId: row.projectId,
      displayName: row.displayName,
      versionCount: row.versionCount,
      currentVersion:
        currentVersion === null
          ? null
          : versionSummaryWire(
              currentVersion,
              names,
              lowConfidenceMap?.get(currentVersion.id),
            ),
      uploadedByUserId: row.uploadedByUserId,
      ...(names?.get(row.uploadedByUserId) !== undefined
        ? { uploadedByName: names.get(row.uploadedByUserId) }
        : {}),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Batch-embeds current-version summaries — one query for the whole page
   * rather than per-row lookups. The wire's currentVersion is the LATEST
   * committed version in any status: processing rows must be visible for
   * polling to ever start, and retry/open target the newest upload. The
   * ready-only documents.current_version_id column stays internal to the
   * pipeline's promotion bookkeeping. */
  async #currentVersionMap(
    tx: TenantSession,
    rows: readonly { id: string }[],
  ): Promise<Map<string, DocumentVersionRow>> {
    return this.documents.latestVersionsByDocumentIds(
      tx,
      rows.map((row) => row.id),
    );
  }

  /** Every version of a visible document, wire-shaped per the contract.
   * Object keys never leave this layer — the summary carries no storage
   * internals by design. */
  async versions(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
  ) {
    const fetched = await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const versions = await this.documents.versionsOfDocument(tx, {
          documentId,
        });
        const lowConfidenceMap =
          await this.documents.ocrLowConfidencePagesByVersionIds(
            tx,
            versions.map((version) => version.id),
          );
        return { versions, lowConfidenceMap };
      },
    );
    const rows = fetched.versions;
    const uploaderIds = new Set(rows.map((row) => row.uploadedByUserId));
    const names = await this.#memberNames(
      currentVerifiedIdentity(),
      ctx.orgId,
      uploaderIds,
    );
    return {
      items: rows.map((version) =>
        versionSummaryWire(
          version,
          names,
          fetched.lowConfidenceMap.get(version.id),
        ),
      ),
      pageInfo: { nextCursor: null },
    };
  }

  /** Canonical parsed form of a single HTTP byte-range, produced by the
   * controller: span carries explicit offsets, suffix the tail length. */
  // Ranged reads fetch exactly the spanning segments — plaintext memory is
  // range-bounded; full reads stream segment-at-a-time through openActive,
  // so the whole-file buffering anti-pattern never happens on either path.
  async readVersionBytes(
    ctx: TenantRequestContext,
    input: {
      projectId: string;
      documentId: string;
      versionNumber: number;
      source?: DocumentContentSource;
    },
    range?:
      | { kind: 'span'; start: number; endInclusive: number | null }
      | { kind: 'suffix'; length: number },
  ): Promise<
    | {
        kind: 'full';
        stream: NodeJS.ReadableStream;
        mediaType: string;
        fileName: string;
        totalLength: number;
      }
    | {
        kind: 'range';
        bytes: Uint8Array;
        mediaType: string;
        fileName: string;
        start: number;
        endInclusive: number;
        totalLength: number;
      }
    | {
        kind: 'unsatisfiable';
        mediaType: string;
        fileName: string;
        totalLength: number;
      }
  > {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, input.projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId: input.projectId,
          documentId: input.documentId,
        });
        if (!row) throw notFound();
        const version = await this.documents.versionOfDocument(tx, {
          documentId: input.documentId,
          versionNumber: input.versionNumber,
        });
        if (!version || version.status !== 'ready' || !version.objectKey)
          throw notFound();

        // F7.1 source resolution is server-side only: the request carries
        // original|ocr|rendition, never an object key. rendition prefers the
        // DOCX preview rendition and falls back to the OCR conversion PDF
        // for image/scanned inputs. A missing selected object is the same
        // invisible NOT_FOUND as a missing document.
        const source = input.source ?? 'original';
        let objectKey: string = version.objectKey;
        let objectId = version.id;
        let mediaType = version.mediaType;
        if (source !== 'original') {
          let derivedObjectId: string | null;
          let kind: string;
          if (source === 'ocr') {
            derivedObjectId = version.ocrArtifactObjectId;
            kind = 'ocr-artifact';
          } else if (version.previewRenditionObjectId) {
            derivedObjectId = version.previewRenditionObjectId;
            kind = 'preview-rendition';
          } else {
            derivedObjectId = version.convertedPdfObjectId;
            kind = 'converted-pdf';
          }
          if (!derivedObjectId || !kind) throw notFound();
          objectKey = `active/${ctx.orgId}/${input.documentId}/${version.id}/${kind}/${derivedObjectId}`;
          objectId = derivedObjectId;
          mediaType = 'application/pdf';
        }

        const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
        const encryptedInput = {
          key: objectKey,
          orgId: ctx.orgId,
          objectId,
          dekId: dek.dekId,
          dek: dek.dek,
        };
        const totalLength =
          source === 'original'
            ? version.sizeBytes
            : (await this.encrypted.headActive(encryptedInput)).plaintextLength;
        const base = {
          mediaType,
          fileName: row.displayName,
          totalLength,
        };
        if (range !== undefined) {
          let start: number;
          let endInclusive: number;
          if (range.kind === 'suffix') {
            start = Math.max(0, totalLength - range.length);
            endInclusive = totalLength - 1;
          } else {
            start = range.start;
            endInclusive = Math.min(
              range.endInclusive ?? totalLength - 1,
              totalLength - 1,
            );
          }
          if (start >= totalLength)
            return { kind: 'unsatisfiable' as const, ...base };
          const bytes = await this.encrypted.readActive({
            ...encryptedInput,
            range: { start, endInclusive },
          });
          return {
            kind: 'range' as const,
            bytes,
            start,
            endInclusive,
            ...base,
          };
        }
        const opened = await this.encrypted.openActive(encryptedInput);
        return { kind: 'full' as const, stream: opened.stream, ...base };
      },
    );
  }

  /** The download path audits before bytes are released: once the response
   * streams, the download cannot be un-happened — so document.downloaded.v1
   * lands first in its own transaction, then the read path serves bytes. */
  async downloadVersionBytes(
    ctx: TenantRequestContext,
    input: { projectId: string; documentId: string; versionNumber: number },
  ): Promise<{
    stream: NodeJS.ReadableStream;
    mediaType: string;
    fileName: string;
  }> {
    const result = await this.readVersionBytes(ctx, input);
    if (result.kind !== 'full') throw new Error('Unexpected ranged read');
    await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const version = await this.documents.versionOfDocument(tx, {
          documentId: input.documentId,
          versionNumber: input.versionNumber,
        });
        if (!version) throw notFound();
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'document.downloaded.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            projectId: input.projectId,
            documentId: input.documentId,
            documentVersionId: version.id,
          },
        });
      },
    );
    return {
      stream: result.stream,
      mediaType: result.mediaType,
      fileName: result.fileName,
    };
  }

  /** The content path audits document.viewed.v1 exactly like the download
   * path: the event lands in its own committed transaction before the
   * response streams, carrying the caller session for the view trail. */
  async viewVersionBytes(
    ctx: TenantRequestContext,
    input: {
      projectId: string;
      documentId: string;
      versionNumber: number;
      source?: DocumentContentSource;
    },
    range?:
      | { kind: 'span'; start: number; endInclusive: number | null }
      | { kind: 'suffix'; length: number },
  ): Promise<
    | {
        kind: 'full';
        stream: NodeJS.ReadableStream;
        mediaType: string;
        fileName: string;
        totalLength: number;
      }
    | {
        kind: 'range';
        bytes: Uint8Array;
        mediaType: string;
        fileName: string;
        start: number;
        endInclusive: number;
        totalLength: number;
      }
    | {
        kind: 'unsatisfiable';
        mediaType: string;
        fileName: string;
        totalLength: number;
      }
  > {
    const result = await this.readVersionBytes(ctx, input, range);
    if (result.kind === 'unsatisfiable') return result;
    await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const version = await this.documents.versionOfDocument(tx, {
          documentId: input.documentId,
          versionNumber: input.versionNumber,
        });
        if (!version) throw notFound();
        // Spec: viewed means the FIRST view per user/document/session.
        // The application role cannot read the append-only audit log, so
        // the dedupe check-and-insert lives in the 0062 definer — one
        // atomic call inside this transaction.
        const sessionId = currentVerifiedIdentity().sessionId;
        await this.documents.recordFirstView(tx, {
          sessionId,
          container: { projectId: input.projectId },
          documentId: input.documentId,
          documentVersionId: version.id,
        });
      },
    );
    return result;
  }

  /** Rename enforces the fixed-extension rule at the server: the input name
   * must keep the document's current extension exactly — attempting to edit
   * it is a client error, never a silent rewrite. Denied shapes collapse to
   * the identical 404 through RLS. */
  async rename(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
    displayName: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        // M1: the document is visible to this member, so a write refusal is
        // the same ORG_FORBIDDEN 403 upload sessions answer — never the
        // invisible-collapse 404.
        if (access.access === 'viewer') throw forbidden();
        const extensionOf = (name: string) => {
          const dot = name.lastIndexOf('.');
          return dot > 0 ? name.slice(dot) : '';
        };
        if (
          displayName.length < 1 ||
          displayName.length > 240 ||
          extensionOf(displayName) !== extensionOf(row.displayName)
        )
          throw new IdentityError('VALIDATION_ERROR', 400);
        const renamed = await this.documents.renameDocument(tx, {
          documentId,
          displayName,
        });
        if (!renamed) throw notFound();
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'document.renamed.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: { projectId, documentId },
        });
      },
    );
  }

  /** Retry re-enters a failed version at its failed stage through the
   * document_retry definer — document_versions carries no app-lane UPDATE
   * policy at all, so every processing mutation is definer-only. The
   * deterministic process job id dedupes against any in-flight dispatch.
   * not_retryable surfaces as 409: the version state is already visible to
   * the caller through the versions list, so the conflict leaks nothing. */
  async retry(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
    versionId?: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const retried = await this.documents.composeRetry(tx, {
          documentId,
          ...(versionId !== undefined ? { versionId } : {}),
        });
        if (retried.result === 'not_found') throw notFound();
        if (retried.result === 'forbidden') throw forbidden();
        if (retried.result === 'not_retryable')
          throw new IdentityError('CONFLICT', 409);
        await this.outbox.append(
          tx,
          {
            type: 'document.process.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId! },
            payload: { documentVersionId: retried.versionId! },
          },
          {
            id: documentProcessJobId(retried.versionId!),
            queue: 'document',
          },
        );
      },
    );
  }

  /** Enrichment retries mirror the F7 retry composition: the SQL definer is
   * the authorization and state-transition choke point, and its generation
   * feeds the deterministic retry outbox id inside the same transaction. */
  async retryOcr(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
    versionId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const retried = await this.documents.composeOcrRetry(tx, {
          documentId,
          versionId,
        });
        if (retried.result === 'not_found') throw notFound();
        if (retried.result === 'forbidden') throw forbidden();
        if (retried.result === 'not_retryable')
          throw new IdentityError('CONFLICT', 409);
        if (typeof retried.generation !== 'number')
          throw new Error('OCR retry generation missing');
        await this.outbox.append(
          tx,
          {
            type: 'document.ocr.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId! },
            payload: { documentVersionId: versionId },
          },
          {
            id: documentOcrRetryJobId(versionId, retried.generation),
            queue: 'doc-ocr',
          },
        );
      },
    );
  }

  async retryPreview(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
    versionId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const retried = await this.documents.composePreviewRetry(tx, {
          documentId,
          versionId,
        });
        if (retried.result === 'not_found') throw notFound();
        if (retried.result === 'forbidden') throw forbidden();
        if (retried.result === 'not_retryable')
          throw new IdentityError('CONFLICT', 409);
        if (typeof retried.generation !== 'number')
          throw new Error('Preview retry generation missing');
        await this.outbox.append(
          tx,
          {
            type: 'document.preview.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId! },
            payload: { documentVersionId: versionId },
          },
          {
            id: documentPreviewRetryJobId(versionId, retried.generation),
            queue: 'doc-convert',
          },
        );
      },
    );
  }

  /** Owner deletes any document; editor only documents they uploaded;
   * a visible member without the right is forbidden (M1); everyone else
   * gets the identical 404. The composition —
   * tombstone plus the deletion work row — lands atomically in the caller's
   * tenant transaction; asynchronous convergence is the sweeper's job. */
  async delete(
    ctx: TenantRequestContext,
    projectId: string,
    documentId: string,
  ) {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const access = await this.#access(tx as never, ctx, projectId);
        const row = await this.documents.documentInProject(tx, {
          projectId,
          documentId,
        });
        if (!row) throw notFound();
        const mayDelete =
          access.access === 'owner' ||
          (access.access === 'editor' && row.uploadedByUserId === ctx.userId);
        if (!mayDelete) throw forbidden();
        await admitLifecycleDeletion(tx, {
          resourceType: 'document',
          resourceId: documentId,
          basis: 'document_delete',
          idempotencyKey: `document_delete:document:${documentId}`,
        });
        let composed: 'deleted' | 'not_found' | 'forbidden';
        try {
          const { client } = requireSession(tx);
          await client.query(
            'SELECT ops.tabular_reviews_delete_for_document($1,$2,$3,$4)',
            [ctx.orgId, documentId, ctx.userId, this.queuePrefix],
          );
          composed = await this.documents.composeDelete(tx, { documentId });
        } catch (error) {
          throw legalHoldConflict(error) ?? error;
        }
        if (composed === 'forbidden') throw forbidden();
        if (composed !== 'deleted') throw notFound();
        await this.outbox.append(
          tx,
          {
            type: 'document.cleanup.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId! },
            payload: { documentId },
          },
          { id: documentCleanupJobId(documentId), queue: 'document' },
        );
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'document.deleted.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            projectId,
            documentId,
            versionCount: row.versionCount,
          },
        });
      },
    );
  }
}
