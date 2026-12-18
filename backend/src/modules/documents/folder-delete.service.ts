import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  admitLifecycleDeletion,
  requireSession,
  TenantDatabase,
} from '../../infrastructure/db/index.js';
import { AuditService } from '../audit/index.js';
import {
  OutboxRepository,
  documentCleanupJobId,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';

const notFound = () => new IdentityError('NOT_FOUND', 404);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const conflict = () => new IdentityError('CONFLICT', 409);

/** The route container the folder or documents are addressed through. The
 * container boundary is a hard wall: a library folder addressed through a
 * matter route — or the reverse — is the identical 404, because containers
 * are separate universes. For the personal library the route always means
 * the caller's own library, so no owner id travels on the wire. */
export type DeleteContainer =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
    };

interface CascadeDocument {
  documentId: string;
  versionCount: number;
  projectId: string | null;
  libraryScope: string | null;
  libraryKind: string | null;
}

interface CascadeResult {
  result: string;
  folderCount?: number;
  documentCount?: number;
  projectId?: string | null;
  libraryScope?: string | null;
  libraryKind?: string | null;
  documents?: CascadeDocument[];
}

function containerMatches(
  row: {
    projectId: string | null;
    libraryScope: string | null;
    libraryKind: string | null;
    libraryOwnerUserId: string | null;
  },
  container: DeleteContainer,
  userId: string | undefined,
): boolean {
  if (container.kind === 'project')
    return row.projectId === container.projectId;
  if (row.projectId !== null) return false;
  if (row.libraryScope !== container.scope) return false;
  if (row.libraryKind !== container.libraryKind) return false;
  if (container.scope === 'personal') return row.libraryOwnerUserId === userId;
  return true;
}

/** Audit container metadata is the ROUTE container, never a per-row value:
 * the container boundary trigger makes every row in a cascade share the
 * root's universe, and the pre-check pins the root to the route — so the
 * route container is the correct, fully typed container for every event. */
function auditContainer(
  container: DeleteContainer,
):
  | { projectId: string }
  | { libraryScope: 'personal' | 'firm'; libraryKind: 'files' | 'templates' } {
  if (container.kind === 'project') return { projectId: container.projectId };
  return { libraryScope: container.scope, libraryKind: container.libraryKind };
}

/** Folder cascade delete and bulk document delete. Neither is a new deletion
 * mechanism: the cascade delegates every tombstone to the same
 * ops.document_mark_deleted path as single deletes inside one transaction
 * (partial cascades are impossible), and the bulk endpoint composes the same
 * per-item path with per-item refusal collection. Counts are computed under
 * lock inside the definer — the wire confirmation is verified, never
 * trusted. */
@Injectable()
export class FolderDeleteService {
  private readonly outbox = new OutboxRepository();
  private readonly audit = new AuditService();

  constructor(
    private readonly database: TenantDatabase,
    private readonly queuePrefix = 'bull',
  ) {}

  /** Exact fresh counts for the confirmation dialog: subtree folders
   * including the root, plus live documents anywhere in the subtree. The
   * enumeration runs through the app lane, so RLS collapses invisible,
   * cross-container and absent folders into the same 404. */
  async deleteCounts(
    ctx: TenantRequestContext,
    container: DeleteContainer,
    folderId: string,
  ): Promise<{ folderCount: number; documentCount: number }> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const tree = await client.query<{
          id: string;
          project_id: string | null;
          library_scope: string | null;
          library_kind: string | null;
          library_owner_user_id: string | null;
        }>(
          `WITH RECURSIVE walk AS (
             SELECT f.id, f.project_id, f.library_scope, f.library_kind,
                    f.library_owner_user_id, 0 AS depth
               FROM app.folders f
               WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
                 AND f.id=$1
             UNION ALL
             SELECT f.id, f.project_id, f.library_scope, f.library_kind,
                    f.library_owner_user_id, w.depth+1
               FROM app.folders f
               JOIN walk w ON f.parent_id=w.id
               WHERE f.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
                 AND w.depth<10
           )
           SELECT id, project_id, library_scope, library_kind,
                  library_owner_user_id
             FROM walk`,
          [folderId],
        );
        const root = tree.rows.find((row) => row.id === folderId);
        // RLS makes invisible folders absent; a missing root means the whole
        // walk is empty. Cross-container addressing is the same 404.
        if (!root) throw notFound();
        if (
          !containerMatches(
            {
              projectId: root.project_id,
              libraryScope: root.library_scope,
              libraryKind: root.library_kind,
              libraryOwnerUserId: root.library_owner_user_id,
            },
            container,
            ctx.userId,
          )
        )
          throw notFound();
        const ids = tree.rows.map((row) => row.id);
        const counted = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM app.documents d
             WHERE d.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
               AND d.folder_id=ANY($1::uuid[]) AND d.deleted_at IS NULL`,
          [ids],
        );
        return {
          folderCount: tree.rows.length,
          documentCount: counted.rows[0]?.n ?? 0,
        };
      },
    );
  }

  /** The confirmed cascade. The definer verifies the counts under lock in
   * the same transaction that tombstones and hard-deletes, so a concurrent
   * mutation is a 409 — never a partial cascade. Per-document audit and
   * outbox rows fan out inside the same transaction, identical in shape to
   * what the single-document path writes. */
  async deleteFolder(
    ctx: TenantRequestContext,
    container: DeleteContainer,
    folderId: string,
    counts: { folderCount: number; documentCount: number },
  ): Promise<void> {
    await this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const { client } = requireSession(tx);
        // Container pre-check through the app lane: invisible and absent
        // collapse identically, and a folder from the wrong universe is the
        // same 404 before the definer ever runs.
        const probe = await client.query<{
          project_id: string | null;
          library_scope: string | null;
          library_kind: string | null;
          library_owner_user_id: string | null;
        }>(
          `SELECT project_id, library_scope, library_kind,
                  library_owner_user_id
             FROM app.folders
             WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
               AND id=$1`,
          [folderId],
        );
        const row = probe.rows[0];
        if (
          !row ||
          !containerMatches(
            {
              projectId: row.project_id,
              libraryScope: row.library_scope,
              libraryKind: row.library_kind,
              libraryOwnerUserId: row.library_owner_user_id,
            },
            container,
            ctx.userId,
          )
        )
          throw notFound();
        if (!ctx.userId) throw notFound();
        const result = await client.query<{ r: CascadeResult }>(
          'SELECT ops.folder_delete_cascade($1,$2,$3,$4,$5) AS r',
          [
            ctx.orgId,
            ctx.userId,
            folderId,
            counts.folderCount,
            counts.documentCount,
          ],
        );
        const outcome = result.rows[0]?.r;
        if (!outcome) throw notFound();
        if (outcome.result === 'not_found') throw notFound();
        if (outcome.result === 'forbidden') throw forbidden();
        if (outcome.result === 'counts_changed') throw conflict();
        if (outcome.result !== 'deleted')
          throw new Error('Cascade outcome unknown');
        const documents = outcome.documents ?? [];
        for (const document of documents) {
          await this.outbox.append(
            tx,
            {
              type: 'document.cleanup.v1',
              ctx: { orgId: ctx.orgId, userId: ctx.userId },
              payload: { documentId: document.documentId },
            },
            {
              id: documentCleanupJobId(document.documentId),
              queue: 'document',
            },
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
              ...auditContainer(container),
              documentId: document.documentId,
              versionCount: document.versionCount,
            },
          });
        }
        if (
          typeof outcome.folderCount !== 'number' ||
          typeof outcome.documentCount !== 'number'
        )
          throw new Error('Cascade counts missing');
        await this.audit.append(tx, {
          version: 1,
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          type: 'folder.deleted.v1',
          outcome: 'success',
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          metadata: {
            ...auditContainer(container),
            folderId,
            folderCount: outcome.folderCount,
            documentCount: outcome.documentCount,
          },
        });
      },
    );
  }

  /** Bulk document delete: each id independently through the same tombstone
   * path as the single-delete endpoint, with per-item refusal collection.
   * The container boundary scopes every item — a document outside the
   * addressed container refuses exactly like an absent id. Ordering follows
   * the input, so the response is stable for the caller. */
  async deleteDocuments(
    ctx: TenantRequestContext,
    container: DeleteContainer,
    ids: readonly string[],
  ): Promise<{
    succeeded: string[];
    refused: {
      id: string;
      reason: 'not_found' | 'forbidden' | 'legal_hold';
    }[];
  }> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        const { client } = requireSession(tx);
        const succeeded: string[] = [];
        const refused: {
          id: string;
          reason: 'not_found' | 'forbidden' | 'legal_hold';
        }[] = [];
        for (const documentId of ids) {
          const probe = await client.query<{
            project_id: string | null;
            library_scope: string | null;
            library_kind: string | null;
            library_owner_user_id: string | null;
            version_count: number;
          }>(
            `SELECT project_id, library_scope, library_kind,
                    library_owner_user_id, version_count
               FROM app.documents
               WHERE org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
                 AND id=$1`,
            [documentId],
          );
          const row = probe.rows[0];
          if (
            !row ||
            !containerMatches(
              {
                projectId: row.project_id,
                libraryScope: row.library_scope,
                libraryKind: row.library_kind,
                libraryOwnerUserId: row.library_owner_user_id,
              },
              container,
              ctx.userId,
            )
          ) {
            refused.push({ id: documentId, reason: 'not_found' });
            continue;
          }
          if (!ctx.userId) {
            refused.push({ id: documentId, reason: 'not_found' });
            continue;
          }
          let outcome: string | undefined;
          try {
            await admitLifecycleDeletion(tx, {
              resourceType: 'document',
              resourceId: documentId,
              basis: 'document_delete',
              idempotencyKey: `document_delete:document:${documentId}`,
            });
            await client.query(
              'SELECT ops.tabular_reviews_delete_for_document($1,$2,$3,$4)',
              [ctx.orgId, documentId, ctx.userId, this.queuePrefix],
            );
            const tombstoned = await client.query<{ deleted: string }>(
              'SELECT ops.document_mark_deleted($1,$2,$3) AS deleted',
              [ctx.orgId, ctx.userId, documentId],
            );
            outcome = tombstoned.rows[0]?.deleted;
          } catch (error) {
            if ((error as { code?: unknown }).code === 'LGLH1') {
              refused.push({ id: documentId, reason: 'legal_hold' });
              continue;
            }
            throw error;
          }
          if (outcome === 'forbidden') {
            refused.push({ id: documentId, reason: 'forbidden' });
            continue;
          }
          if (outcome !== 'deleted') {
            refused.push({ id: documentId, reason: 'not_found' });
            continue;
          }
          await this.outbox.append(
            tx,
            {
              type: 'document.cleanup.v1',
              ctx: { orgId: ctx.orgId, userId: ctx.userId },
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
              ...auditContainer(container),
              documentId,
              versionCount: row.version_count,
            },
          });
          succeeded.push(documentId);
        }
        return { succeeded, refused };
      },
    );
  }
}
