import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { IdentityError } from '../identity-access/index.js';

export type EditorContainer =
  | { kind: 'project'; projectId: string }
  | {
      kind: 'library';
      scope: 'personal' | 'firm';
      libraryKind: 'files' | 'templates';
    };

const notFound = () => new IdentityError('NOT_FOUND', 404);

/** Resolve the caller's document-container role and prove the path container
 * matches the document's real container. A matter id that does not own the
 * document, a wrong library universe, a missing row, and a denied row all
 * collapse to the same NOT_FOUND. */
export async function resolveEditorAccess(
  tx: TenantSession,
  container: EditorContainer,
  documentId: string,
): Promise<'owner' | 'editor' | 'viewer'> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    access: string;
    project_id: string | null;
    library_scope: string | null;
    library_kind: string | null;
  }>(
    `SELECT ops.lexon_document_access($1,$2,
       NULLIF(current_setting('app.user_id',true),'')::uuid) AS access,
       d.project_id::text,d.library_scope,d.library_kind
     FROM app.documents d
     WHERE d.org_id=$1 AND d.id=$2 AND d.deleted_at IS NULL`,
    [ctx.orgId, documentId],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  const matches =
    container.kind === 'project'
      ? row.project_id === container.projectId
      : row.project_id === null &&
        row.library_scope === container.scope &&
        row.library_kind === container.libraryKind;
  if (
    !matches ||
    (row.access !== 'owner' &&
      row.access !== 'editor' &&
      row.access !== 'viewer')
  )
    throw notFound();
  return row.access;
}
