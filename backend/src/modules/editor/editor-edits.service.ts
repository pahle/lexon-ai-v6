import { createHash, randomUUID } from 'node:crypto';
import {
  EditorRevisionAnchorSchema,
  type DocumentEditDecisionInput,
  type DocumentEditDecisionResult,
  type DocumentEditListResult,
  type EditorPort,
  type EditorRevisionAnchor,
} from '@lexon/contracts';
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
import { EditorError } from './editor.errors.js';
import { validateDocx } from '../documents/pipeline/validate-stage.js';

const conflict = () => new IdentityError('CONFLICT', 409);
const forbidden = () => new IdentityError('ORG_FORBIDDEN', 403);
const notFound = () => new IdentityError('NOT_FOUND', 404);
const legalHold = () => new IdentityError('LEGAL_HOLD_ACTIVE', 409);
const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function containerMetadata(container: EditorContainer) {
  return container.kind === 'project'
    ? { projectId: container.projectId }
    : { libraryScope: container.scope, libraryKind: container.libraryKind };
}

function response(
  editId: string,
  anchor: EditorRevisionAnchor,
  row: {
    status: 'accepted' | 'rejected';
    decided_at: Date;
  },
): DocumentEditDecisionResult {
  return {
    editId,
    status: row.status,
    decision: row.status === 'accepted' ? 'accept' : 'reject',
    decidedAt: row.decided_at.toISOString(),
    revisionAnchor: anchor,
  };
}

type DecisionTransactionResult =
  { kind: 'decided'; result: DocumentEditDecisionResult } | { kind: 'stale' };

/** Canonical AI-edit decisions are document mutations even when they are made
 * from chat. The document row lock is held across fingerprint matching,
 * worker-pool OOXML resolution, encrypted quarantine write, version insertion,
 * and decision persistence, so concurrent saves/AI edits/decisions serialize
 * on the same database authority. Handles never leave the worker job. */
export class EditorEditsService {
  private readonly audit = new AuditService();
  private readonly outbox = new OutboxRepository();

  constructor(
    private readonly database: TenantDatabase,
    private readonly encrypted: EncryptedObjectStorage,
    private readonly keys: OrganizationKeyProvider,
    private readonly storage: StoragePort,
    private readonly editor: EditorPort,
  ) {}

  private async assertNoLegalHold(
    tx: TenantSession,
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ) {
    const { client } = requireSession(tx);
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
  }

  private async markStale(
    tx: TenantSession,
    ctx: TenantRequestContext,
    editId: string,
  ) {
    const { client } = requireSession(tx);
    await client.query(
      `UPDATE app.document_edits SET status='stale'
       WHERE org_id=$1 AND id=$2 AND status='pending'`,
      [ctx.orgId, editId],
    );
  }

  async list(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
  ): Promise<DocumentEditListResult> {
    return this.database.withTenant(
      { orgId: ctx.orgId, userId: ctx.userId },
      async (tx) => {
        await resolveEditorAccess(tx, container, documentId);
        const { client } = requireSession(tx);
        const rows = await client.query<{
          id: string;
          status: 'pending' | 'accepted' | 'rejected' | 'stale';
          reason_summary: string | null;
          revision_anchor: unknown;
          decided_by_user_id: string | null;
          decided_at: Date | null;
          created_at: Date;
          source_version_id: string;
          result_version_id: string | null;
          run_id: string;
        }>(
          `SELECT id::text,status,reason_summary,revision_anchor,
             decided_by_user_id::text,decided_at,created_at,
             source_version_id::text,result_version_id::text,run_id::text
           FROM app.document_edits
           WHERE org_id=$1 AND document_id=$2
           ORDER BY created_at DESC,id DESC LIMIT 100`,
          [ctx.orgId, documentId],
        );
        return {
          edits: rows.rows.map((row) => ({
            editId: row.id,
            status: row.status,
            reasonSummary: row.reason_summary,
            revisionAnchor: EditorRevisionAnchorSchema.parse(
              row.revision_anchor,
            ),
            decidedByUserId: row.decided_by_user_id,
            decidedAt: row.decided_at?.toISOString() ?? null,
            createdAt: row.created_at.toISOString(),
            sourceVersionId: row.source_version_id,
            resultVersionId: row.result_version_id,
            runId: row.run_id,
          })),
        };
      },
    );
  }

  async decide(
    ctx: TenantRequestContext,
    container: EditorContainer,
    documentId: string,
    editId: string,
    input: DocumentEditDecisionInput,
  ): Promise<DocumentEditDecisionResult> {
    const quarantineKey = `quarantine/${ctx.orgId}/editor/${documentId}/${randomUUID()}`;
    try {
      const outcome = await this.database.withTenant(
        { orgId: ctx.orgId, userId: ctx.userId },
        async (tx): Promise<DecisionTransactionResult> => {
          const access = await resolveEditorAccess(tx, container, documentId);
          if (access === 'viewer') throw forbidden();
          const { client } = requireSession(tx);
          const editResult = await client.query<{
            status: 'pending' | 'accepted' | 'rejected' | 'stale';
            result_version_id: string;
            revision_anchor: unknown;
            decided_at: Date | null;
          }>(
            `SELECT status,result_version_id::text,revision_anchor,decided_at
             FROM app.document_edits
             WHERE org_id=$1 AND id=$2 AND document_id=$3
             FOR UPDATE`,
            [ctx.orgId, editId, documentId],
          );
          const edit = editResult.rows[0];
          if (!edit) throw notFound();
          const anchor = EditorRevisionAnchorSchema.parse(edit.revision_anchor);
          if (edit.status === 'accepted' || edit.status === 'rejected') {
            if (
              (input.decision === 'accept' ? 'accepted' : 'rejected') ===
                edit.status &&
              edit.decided_at
            )
              return {
                kind: 'decided',
                result: response(editId, anchor, {
                  status: edit.status,
                  decided_at: edit.decided_at,
                }),
              };
            throw conflict();
          }
          if (edit.status === 'stale') throw conflict();

          await this.assertNoLegalHold(tx, ctx, container, documentId);
          const document = await client.query<{
            current_version_id: string | null;
            display_name: string;
            version_count: number;
          }>(
            `SELECT current_version_id::text,display_name,version_count
             FROM app.documents
             WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL
             FOR UPDATE`,
            [ctx.orgId, documentId],
          );
          const documentRow = document.rows[0];
          if (!documentRow?.current_version_id) throw notFound();
          const versions = await client.query<{
            id: string;
            object_key: string | null;
            status: string;
          }>(
            `SELECT id::text,object_key,status FROM app.document_versions
             WHERE org_id=$1 AND id=ANY($2::uuid[]) AND document_id=$3`,
            [
              ctx.orgId,
              [documentRow.current_version_id, edit.result_version_id],
              documentId,
            ],
          );
          const currentVersion = versions.rows.find(
            (row) => row.id === documentRow.current_version_id,
          );
          const resultVersion = versions.rows.find(
            (row) => row.id === edit.result_version_id,
          );
          if (
            !currentVersion ||
            currentVersion.status !== 'ready' ||
            !currentVersion.object_key
          )
            throw conflict();
          if (!resultVersion || resultVersion.status !== 'ready') {
            if (
              resultVersion &&
              (resultVersion.status === 'failed' ||
                resultVersion.status === 'blocked')
            ) {
              await this.markStale(tx, ctx, editId);
              return { kind: 'stale' };
            }
            throw conflict();
          }

          const dek = await this.keys.getOrCreateDek(tx, ctx.orgId);
          const plaintext = await this.encrypted.readActive({
            key: currentVersion.object_key,
            orgId: ctx.orgId,
            objectId: currentVersion.id,
            dekId: dek.dekId,
            dek: dek.dek,
          });
          let resolved: { bytes: Uint8Array };
          try {
            resolved = await this.editor.resolveChanges({
              bytes: plaintext,
              revisionAnchor: anchor,
              action: input.decision,
            });
          } catch (error) {
            if (
              error instanceof EditorError &&
              (error.code === 'editor_anchor_not_found' ||
                error.code === 'editor_anchor_ambiguous')
            ) {
              await this.markStale(tx, ctx, editId);
              return { kind: 'stale' };
            }
            throw error;
          }
          if ((await validateDocx(resolved.bytes)) !== 'valid')
            throw new EditorError('editor_operation_failed');
          const sha256 = createHash('sha256')
            .update(resolved.bytes)
            .digest('hex');
          const decisionVersionId = randomUUID();
          await this.encrypted.writeActive({
            key: quarantineKey,
            orgId: ctx.orgId,
            objectId: decisionVersionId,
            plaintextLength: resolved.bytes.byteLength,
            plaintext: resolved.bytes,
            dekId: dek.dekId,
            dek: dek.dek,
          });

          const versionNumber = documentRow.version_count + 1;
          await client.query(
            `INSERT INTO app.document_versions(
               org_id,id,document_id,version_number,original_file_name,media_type,
               size_bytes,sha256,status,created_by_user_id,origin,parent_version_id,
               editor_quarantine_object_key)
             VALUES ($1,$2,$3,$4,$5,$6,$7,decode($8,'hex'),'uploaded',$9,'user_edit',$10,$11)`,
            [
              ctx.orgId,
              decisionVersionId,
              documentId,
              versionNumber,
              documentRow.display_name,
              docxMedia,
              resolved.bytes.byteLength,
              sha256,
              ctx.userId,
              currentVersion.id,
              quarantineKey,
            ],
          );
          await client.query(
            `UPDATE app.documents SET version_count=version_count+1,updated_at=clock_timestamp()
             WHERE org_id=$1 AND id=$2`,
            [ctx.orgId, documentId],
          );
          const status = input.decision === 'accept' ? 'accepted' : 'rejected';
          const decided = await client.query<{ decided_at: Date }>(
            `UPDATE app.document_edits
             SET status=$4,decided_by_user_id=$5,decided_at=clock_timestamp()
             WHERE org_id=$1 AND id=$2 AND document_id=$3 AND status='pending'
             RETURNING decided_at`,
            [ctx.orgId, editId, documentId, status, ctx.userId],
          );
          if (!decided.rows[0]) throw conflict();
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type: 'document.version.saved.v1',
            outcome: 'success',
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            metadata: {
              ...containerMetadata(container),
              documentId,
              documentVersionId: decisionVersionId,
              versionCount: versionNumber,
              sha256,
            } as never,
          });
          await this.audit.append(tx, {
            version: 1,
            eventId: randomUUID(),
            occurredAt: new Date().toISOString(),
            type:
              input.decision === 'accept'
                ? 'document.ai_edit.accepted.v1'
                : 'document.ai_edit.rejected.v1',
            outcome: 'success',
            orgId: ctx.orgId,
            actorUserId: ctx.userId,
            metadata: {
              ...containerMetadata(container),
              documentId,
              editId,
              resultVersionId: edit.result_version_id,
              revisionCount: anchor.revisions.length,
            } as never,
          });
          await this.outbox.append(
            tx,
            {
              type: 'document.process.v1',
              ctx: { orgId: ctx.orgId, userId: ctx.userId },
              payload: { documentVersionId: decisionVersionId },
            },
            { id: documentProcessJobId(decisionVersionId), queue: 'document' },
          );
          return {
            kind: 'decided',
            result: response(editId, anchor, {
              status,
              decided_at: decided.rows[0].decided_at,
            }),
          };
        },
      );
      if (outcome.kind === 'stale') throw conflict();
      return outcome.result;
    } catch (error) {
      await this.storage.delete(quarantineKey).catch(() => {});
      throw error;
    }
  }
}
