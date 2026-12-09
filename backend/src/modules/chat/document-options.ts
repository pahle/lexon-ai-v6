import {
  ChatDocumentOptionsSchema,
  type ChatDocumentOption,
} from '@lexon/contracts';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';

/** Composer document options are an authorization-filtered read, not a
 * search oracle: the query runs inside the caller's tenant session so the
 * document/project RLS predicates decide visibility, and only ready current
 * versions are offered because those are the versions the run-start
 * full-context path can actually consume. */
export async function listChatDocumentOptions(
  tx: TenantSession,
): Promise<readonly ChatDocumentOption[]> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{
    document_id: string;
    document_version_id: string;
    title: string;
    project_id: string | null;
    project_name: string | null;
    library_scope: string | null;
  }>(
    `SELECT d.id AS document_id,v.id AS document_version_id,d.display_name AS title,
       d.project_id,p.name AS project_name,d.library_scope
     FROM app.documents d
     JOIN app.document_versions v
       ON v.org_id=d.org_id AND v.id=d.current_version_id
     LEFT JOIN app.projects p
       ON p.org_id=d.org_id AND p.id=d.project_id
     WHERE d.org_id=$1
       AND d.deleted_at IS NULL
       AND v.status='ready'
     ORDER BY lower(d.display_name),d.id
     LIMIT 50`,
    [ctx.orgId],
  );
  return ChatDocumentOptionsSchema.parse(
    result.rows.map((row) => ({
      documentId: row.document_id,
      documentVersionId: row.document_version_id,
      title: row.title,
      projectId: row.project_id,
      containerLabel:
        row.project_name ??
        (row.library_scope === 'firm' ? 'Firm library' : 'Personal library'),
    })),
  );
}
