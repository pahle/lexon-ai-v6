-- C1 Track A: controlled model-facing document list/read/find primitives.
-- Chunk text and document existence are readable only inside these SECURITY
-- DEFINER functions, whose authorization predicate is the same canonical
-- project/library boundary used by F8 retrieval. Scope is an additional SQL
-- predicate supplied by the server-side run context; callers cannot widen it.
CREATE FUNCTION ops.document_tool_list(
  p_matter_id uuid,
  p_attached_version_ids uuid[],
  p_document_ids uuid[]
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
WITH authorized AS (
  SELECT d.org_id,d.id AS document_id,d.project_id,d.library_scope,d.library_kind,
    d.library_owner_user_id,d.display_name,d.current_version_id
  FROM app.documents d
  WHERE d.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND d.deleted_at IS NULL
    AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
    AND ((d.project_id IS NOT NULL
        AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
      OR (d.library_kind IN ('files','templates')
        AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
        AND ((d.library_scope='personal'
            AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
          OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
), selected AS (
  SELECT a.org_id,a.document_id,a.project_id,a.library_scope,a.library_kind,
    a.library_owner_user_id,a.display_name,v.id AS version_id,v.version_number,
    v.status,v.ocr_state,v.page_count
  FROM authorized a
  CROSS JOIN LATERAL (
    SELECT candidate.id,candidate.version_number,candidate.status,candidate.ocr_state,candidate.page_count,
      CASE WHEN candidate.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[])) THEN 0 ELSE 1 END AS attached_rank,
      CASE WHEN candidate.id=a.current_version_id THEN 0 ELSE 1 END AS current_rank
    FROM app.document_versions candidate
    WHERE candidate.org_id=a.org_id AND candidate.document_id=a.document_id
    ORDER BY attached_rank,current_rank,candidate.version_number DESC
    LIMIT 1
  ) v
  WHERE (p_matter_id IS NOT NULL AND a.project_id=p_matter_id)
     OR v.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[]))
)
SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'documentId',selected.document_id,
  'currentDocumentVersionId',selected.version_id,
  'displayName',selected.display_name,
  'versionNumber',selected.version_number,
  'container',CASE
    WHEN selected.project_id IS NOT NULL THEN jsonb_build_object('kind','matter','matterId',selected.project_id)
    WHEN selected.library_scope='personal' THEN jsonb_build_object('kind','personal_library','ownerUserId',selected.library_owner_user_id)
    ELSE jsonb_build_object('kind','firm_library')
  END,
  'readiness',CASE
    WHEN selected.status='ready' THEN 'ready'
    WHEN selected.status IN ('failed','blocked') THEN 'failed'
    ELSE 'processing'
  END,
  'ocrIncomplete',selected.status='ready' AND selected.ocr_state IN ('queued','waiting_capacity','running','done_partial','failed'),
  'pageCount',selected.page_count,
  'excerpt',NULL
) ORDER BY lower(selected.display_name),selected.document_id),'[]'::jsonb)
FROM selected;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) TO lexon_app;
