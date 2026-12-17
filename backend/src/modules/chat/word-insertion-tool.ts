import { createHash } from 'node:crypto';
import { wordInsertionInputSchema } from '@lexon/contracts';
import {
  insertionTargetFingerprint,
} from '../word-addin/addin-insertion.service.js';
import { requireSession, type TenantSession } from '../../infrastructure/db/index.js';
import type {
  EncryptedObjectStorage,
  OrganizationKeyProvider,
  StoragePort,
} from '../../infrastructure/storage/index.js';
import type {
  TransactionalWriteToolDefinition,
} from './run-contracts.js';

/**
 * F19 task 9 word_insertion client tool (spec §4.7): an approval-required
 * write operation whose execution NEVER mutates the server document or the
 * user's local Word document — approval records client-execution intent and
 * the insertion-package endpoint performs generation later, after freshness
// revalidation. Validation enriches the operation args with the exact
 * freshness facts the endpoint will revalidate: current document bytes hash
 * and the target fingerprint, plus display-only approval chrome.
 */

export interface WordInsertionToolDependencies {
  readonly encrypted: EncryptedObjectStorage;
  readonly keys: OrganizationKeyProvider;
  readonly storage: StoragePort;
}

let dependencies: WordInsertionToolDependencies | null = null;

export function configureWordInsertionTool(
  value: WordInsertionToolDependencies,
): void {
  dependencies = value;
}

const docxMedia =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function lockDocument(
  tx: TenantSession,
  documentId: string,
): Promise<{
  project_id: string | null;
  library_scope: string | null;
  library_kind: string | null;
  current_version_id: string | null;
  display_name: string;
  access: string;
} | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    project_id: string | null;
    library_scope: string | null;
    library_kind: string | null;
    current_version_id: string | null;
    display_name: string;
    access: string;
  }>(
    `SELECT d.project_id::text,d.library_scope,d.library_kind,
       d.current_version_id::text,d.display_name,
       ops.lexon_document_access(d.org_id,d.id,
         NULLIF(current_setting('app.user_id',true),'')::uuid) AS access
     FROM app.documents d
     WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL
     FOR UPDATE`,
    [ctx.orgId, documentId],
  );
  return result.rows[0] ?? null;
}

async function loadVersionBytes(
  tx: TenantSession,
  versionId: string,
): Promise<Uint8Array | null> {
  if (!dependencies) return null;
  const { client, ctx } = requireSession(tx);
  const row = await client.query<{
    object_key: string | null;
    status: string;
    media_type: string;
  }>(
    `SELECT object_key,status,media_type FROM app.document_versions
     WHERE org_id=$1 AND id=$2`,
    [ctx.orgId, versionId],
  );
  const version = row.rows[0];
  if (
    !version ||
    version.status !== 'ready' ||
    version.media_type !== docxMedia ||
    !version.object_key
  )
    return null;
  const dek = await dependencies.keys.getOrCreateDek(tx, ctx.orgId);
  const opened = await dependencies.encrypted.openActive({
    key: version.object_key,
    orgId: ctx.orgId,
    objectId: versionId,
    dekId: dek.dekId,
    dek: dek.dek,
  });
  const chunks: Buffer[] = [];
  for await (const chunk of opened.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** validateProposal stores server-enriched freshness/display facts inside the
 * hashed operation args. Those facts are freshness bindings and approval
 * chrome, never model input, so execute strips them before applying the
 * strict tool schema — the same pattern edit_document uses. */
function coreInput(rawInput: unknown): unknown {
  if (rawInput === null || typeof rawInput !== 'object') return rawInput;
  const record = { ...(rawInput as Record<string, unknown>) };
  delete record['documentSha256'];
  delete record['targetFingerprint'];
  delete record['documentDisplayName'];
  return record;
}

export const wordInsertionTool: TransactionalWriteToolDefinition = {
  id: 'word_insertion',
  version: 1,
  kind: 'write',
  idempotency: { mode: 'transactional' },
  pauseKind: 'approval',
  inputSchema: wordInsertionInputSchema,
  timeoutMs: 10_000,
  maxInputBytes: 65_536,
  maxResultBytes: 4_096,
  capabilities: ['word.insertion'],
  maxPerRun: 4,
  async validateProposal(args, context) {
    if (!dependencies) return { ok: false, refusal: 'unavailable' };
    const parsed = wordInsertionInputSchema.safeParse(args);
    if (!parsed.success) return { ok: false, refusal: 'invalid' };
    // Malformed identifiers fail closed BEFORE any query — invalid input is
    // indistinguishable from absence (no oracle, no database error leak).
    if (!/^[0-9a-fA-F-]{36}$/.test(parsed.data.documentId))
      return { ok: false, refusal: 'document_unavailable' };
    const document = await lockDocument(
      context.tenant,
      parsed.data.documentId,
    );
    // Uniform refusal for missing, inaccessible, or read-only access — the
    // proposal surface is no oracle into document existence. Access levels
    // mirror edit_document: owner and editor may write.
    if (
      !document ||
      (document.access !== 'owner' && document.access !== 'editor') ||
      !document.current_version_id
    )
      return { ok: false, refusal: 'document_unavailable' };
    const bytes = await loadVersionBytes(
      context.tenant,
      document.current_version_id,
    );
    if (!bytes) return { ok: false, refusal: 'document_unavailable' };
    // The approved args bind exact freshness facts: the current document
    // bytes hash and the target fingerprint. Display metadata is approval
    // chrome, stripped before execution.
    return {
      ok: true,
      enrichedArgs: {
        ...parsed.data,
        documentSha256: createHash('sha256').update(bytes).digest('hex'),
        targetFingerprint: insertionTargetFingerprint(
          parsed.data.substitutions,
        ),
        documentDisplayName: document.display_name,
      },
    };
  },
  async execute(input) {
    // Post-approval execution records client-execution intent ONLY — the
    // run mutates neither the server document nor the local Word document
    // (spec §4.7.3). The fragment is generated later by the insertion-
    // package endpoint after freshness revalidation.
    const parsed = wordInsertionInputSchema.safeParse(coreInput(input));
    if (!parsed.success) throw new Error('word_insertion_invalid');
    return {
      recorded: 'client_execution_intent',
      documentId: parsed.data.documentId,
      substitutionCount: parsed.data.substitutions.length,
    };
  },
};
