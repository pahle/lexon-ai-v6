import { createHash, randomUUID } from 'node:crypto';
import { EditorSuggestionInputSchema } from '@lexon/contracts';
import {
  documentProcessJobId,
  OutboxRepository,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import { AuditService } from '../audit/index.js';
import type { EditorPort } from '@lexon/contracts';
import { EditorError } from '../editor/index.js';
import { ToolExecutionRefusalError } from './tool-execution-refusal.js';
import type {
  ToolProposalValidationContext,
  ToolProposalValidationResult,
  TransactionalWriteToolDefinition,
} from './run-contracts.js';

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface EditDocumentToolDependencies {
  readonly encrypted: EncryptedObjectStorage;
  readonly keys: OrganizationKeyProvider;
  readonly storage: StoragePort;
  readonly editor: EditorPort;
}

let dependencies: EditDocumentToolDependencies | null = null;

/** Runtime wiring is process-local, exactly like the webresearch provider:
 * the static registry keeps a stable tool contract while execution reads the
 * configured storage/worker dependencies only after approval. */
export function configureEditDocumentTool(
  value: EditDocumentToolDependencies,
): void {
  dependencies = value;
}

interface DocumentRow {
  project_id: string | null;
  library_scope: string | null;
  library_kind: string | null;
  current_version_id: string | null;
  version_count: number;
  display_name: string;
  access: string;
}

async function lockDocument(
  tx: TenantSession,
  documentId: string,
): Promise<DocumentRow | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<DocumentRow>(
    `SELECT d.project_id::text,d.library_scope,d.library_kind,
       d.current_version_id::text,d.version_count,d.display_name,
       ops.lexon_document_access(d.org_id,d.id,
         NULLIF(current_setting('app.user_id',true),'')::uuid) AS access
     FROM app.documents d
     WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL
     FOR UPDATE`,
    [ctx.orgId, documentId],
  );
  return result.rows[0] ?? null;
}

async function hasPendingEdit(
  tx: TenantSession,
  documentId: string,
): Promise<boolean> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query(
    `SELECT 1 FROM app.document_edits
     WHERE org_id=$1 AND document_id=$2 AND status='pending' LIMIT 1`,
    [ctx.orgId, documentId],
  );
  return result.rows[0] !== undefined;
}

function reasonSummary(
  substitutions: readonly { readonly reason: string }[],
): string | null {
  const joined = substitutions
    .map((substitution) => substitution.reason)
    .join('; ');
  const withoutControls = Array.from(joined, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 8 ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
      ? ' '
      : character;
  }).join('');
  const scrubbed = Array.from(withoutControls.replace(/\s+/gu, ' ').trim())
    .slice(0, 500)
    .join('');
  return scrubbed.length > 0 ? scrubbed : null;
}

function containerMetadata(row: DocumentRow) {
  return row.project_id
    ? { projectId: row.project_id }
    : {
        libraryScope: row.library_scope,
        libraryKind: row.library_kind,
      };
}

async function resolveDocumentVersion(
  tx: TenantSession,
  input: {
    readonly documentId?: string | undefined;
    readonly versionId: string;
  },
): Promise<{
  readonly documentId: string;
  readonly versionNumber: number;
} | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    document_id: string;
    version_number: number;
  }>(
    `SELECT v.document_id::text,v.version_number
     FROM app.document_versions v
     JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
     WHERE v.org_id=$1 AND v.id=$2 AND d.deleted_at IS NULL`,
    [ctx.orgId, input.versionId],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (input.documentId && input.documentId !== row.document_id) return null;
  return { documentId: row.document_id, versionNumber: row.version_number };
}

/** validateProposal stores server-enriched display metadata inside the hashed
 * operation args. That metadata is approval chrome, never model input, so
 * execute strips it before applying the strict tool schema — the same pattern
 * memory proposals use. */
function coreInput(rawInput: unknown): unknown {
  if (
    rawInput === null ||
    typeof rawInput !== 'object' ||
    Array.isArray(rawInput)
  )
    return rawInput;
  const value = rawInput as Record<string, unknown>;
  return {
    ...(value.documentId !== undefined ? { documentId: value.documentId } : {}),
    versionId: value.versionId,
    substitutions: value.substitutions,
  };
}

async function validateProposal(
  input: unknown,
  context: ToolProposalValidationContext,
): Promise<ToolProposalValidationResult> {
  const parsed = EditorSuggestionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, refusal: 'invalid_input' };
  const resolved = await resolveDocumentVersion(context.tenant, parsed.data);
  if (!resolved) return { ok: false, refusal: 'stale_or_unavailable' };
  const row = await lockDocument(context.tenant, resolved.documentId);
  if (
    !row ||
    (row.access !== 'owner' && row.access !== 'editor') ||
    row.current_version_id !== parsed.data.versionId ||
    (await hasPendingEdit(context.tenant, resolved.documentId))
  )
    return { ok: false, refusal: 'stale_or_unavailable' };
  return {
    ok: true,
    enrichedArgs: {
      ...parsed.data,
      display: {
        documentName: row.display_name,
        targetVersionLabel: `v${resolved.versionNumber} · current when proposed`,
      },
    },
  };
}

async function execute(
  input: unknown,
  context: {
    readonly runId: string;
    readonly tenant: TenantSession;
    readonly actor: { readonly userId: string };
  },
) {
  const deps = dependencies;
  if (!deps) throw new Error('editor_unavailable');
  const args = EditorSuggestionInputSchema.parse(coreInput(input));
  const { client, ctx } = requireSession(context.tenant);
  const userId = ctx.userId;
  if (!userId) throw new ToolExecutionRefusalError('editor_access_denied');
  const resolved = await resolveDocumentVersion(context.tenant, args);
  if (!resolved) throw new ToolExecutionRefusalError('editor_stale');
  const documentId = resolved.documentId;
  const row = await lockDocument(context.tenant, documentId);
  if (!row || (row.access !== 'owner' && row.access !== 'editor'))
    throw new ToolExecutionRefusalError('editor_access_denied');
  if (row.current_version_id !== args.versionId)
    throw new ToolExecutionRefusalError('editor_stale');
  if (await hasPendingEdit(context.tenant, documentId))
    throw new ToolExecutionRefusalError('editor_stale');
  const projectId = row.project_id;
  const hold = await client.query(
    `SELECT 1 FROM app.legal_holds
     WHERE org_id=$1 AND lifted_at IS NULL AND (
       (resource_type='document' AND resource_id=$2) OR
       (resource_type='project' AND resource_id=$3)) LIMIT 1`,
    [ctx.orgId, documentId, projectId],
  );
  if (hold.rows[0]) throw new ToolExecutionRefusalError('editor_legal_hold');
  const version = await client.query<{
    object_key: string | null;
    status: string;
    media_type: string;
  }>(
    `SELECT object_key,status,media_type FROM app.document_versions
     WHERE org_id=$1 AND id=$2 AND document_id=$3`,
    [ctx.orgId, args.versionId, documentId],
  );
  const source = version.rows[0];
  if (
    !source ||
    source.status !== 'ready' ||
    !source.object_key ||
    source.media_type !== docxMedia
  )
    throw new ToolExecutionRefusalError('editor_stale');

  const dek = await deps.keys.getOrCreateDek(context.tenant, ctx.orgId);
  const plaintext = await deps.encrypted.readActive({
    key: source.object_key,
    orgId: ctx.orgId,
    objectId: args.versionId,
    dekId: dek.dekId,
    dek: dek.dek,
  });
  const user = await client.query<{ name: string | null }>(
    'SELECT auth.lexon_current_user_display_name($1,$2) AS name',
    [ctx.orgId, userId],
  );
  const actorName = user.rows[0]?.name?.slice(0, 240) || 'Lexon user';
  let applied: Awaited<ReturnType<typeof deps.editor.applySuggestions>>;
  try {
    applied = await deps.editor.applySuggestions({
      bytes: plaintext,
      author: `Lexon AI (on behalf of ${actorName})`,
      substitutions: args.substitutions,
    });
  } catch (error) {
    if (
      error instanceof EditorError &&
      (error.code === 'editor_anchor_not_found' ||
        error.code === 'editor_anchor_ambiguous')
    )
      throw new ToolExecutionRefusalError(error.code);
    throw error;
  }
  const resultVersionId = randomUUID();
  const editId = randomUUID();
  const summary = reasonSummary(args.substitutions);
  const quarantineKey = `quarantine/${ctx.orgId}/editor/${documentId}/${randomUUID()}`;
  let objectWritten = false;
  try {
    await deps.encrypted.writeActive({
      key: quarantineKey,
      orgId: ctx.orgId,
      objectId: resultVersionId,
      plaintextLength: applied.bytes.byteLength,
      plaintext: applied.bytes,
      dekId: dek.dekId,
      dek: dek.dek,
    });
    objectWritten = true;
    const sha256 = createHash('sha256').update(applied.bytes).digest('hex');
    const versionNumber = row.version_count + 1;
    await client.query(
      `INSERT INTO app.document_versions(
         org_id,id,document_id,version_number,original_file_name,media_type,
         size_bytes,sha256,status,created_by_user_id,origin,parent_version_id,
         editor_quarantine_object_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,decode($8,'hex'),'uploaded',$9,'ai_edit',$10,$11)`,
      [
        ctx.orgId,
        resultVersionId,
        documentId,
        versionNumber,
        row.display_name,
        docxMedia,
        applied.bytes.byteLength,
        sha256,
        ctx.userId,
        args.versionId,
        quarantineKey,
      ],
    );
    await client.query(
      `UPDATE app.documents SET version_count=version_count+1,updated_at=clock_timestamp()
       WHERE org_id=$1 AND id=$2`,
      [ctx.orgId, documentId],
    );
    await client.query(
      `INSERT INTO app.document_edits(
         org_id,id,document_id,source_version_id,result_version_id,run_id,
         revision_anchor,status,reason_summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)`,
      [
        ctx.orgId,
        editId,
        documentId,
        args.versionId,
        resultVersionId,
        context.runId,
        JSON.stringify(applied.revisionAnchor),
        summary,
      ],
    );
    await new AuditService().append(context.tenant, {
      version: 1,
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      type: 'document.ai_edit.applied.v1',
      outcome: 'success',
      orgId: ctx.orgId,
      actorUserId: userId,
      metadata: {
        ...containerMetadata(row),
        documentId: documentId,
        editId,
        runId: context.runId,
        sourceVersionId: args.versionId,
        resultVersionId,
        revisionCount: applied.revisionAnchor.revisions.length,
      } as never,
    });
    await new OutboxRepository().append(
      context.tenant,
      {
        type: 'document.process.v1',
        ctx: { orgId: ctx.orgId, userId },
        payload: { documentVersionId: resultVersionId },
      },
      { id: documentProcessJobId(resultVersionId), queue: 'document' },
    );
    return {
      status: 'pending_decision' as const,
      editId,
      documentId,
      documentName: row.display_name,
      ...containerMetadata(row),
      sourceVersionId: args.versionId,
      resultVersionId,
      revisionCount: applied.revisionAnchor.revisions.length,
      reasonSummary: summary,
      revisionAnchor: applied.revisionAnchor,
      runId: context.runId,
      createdAt: new Date().toISOString(),
      sha256,
    };
  } catch (error) {
    if (objectWritten)
      await deps.storage.delete(quarantineKey).catch(() => undefined);
    throw error;
  }
}

export const editDocumentTool: TransactionalWriteToolDefinition = {
  id: 'edit_document',
  version: 1,
  kind: 'write',
  pauseKind: 'approval',
  idempotency: { mode: 'transactional' },
  inputSchema: EditorSuggestionInputSchema,
  timeoutMs: 20_000,
  maxInputBytes: 16_384,
  maxResultBytes: 16_384,
  capabilities: ['editor.write'],
  validateProposal,
  execute,
};
