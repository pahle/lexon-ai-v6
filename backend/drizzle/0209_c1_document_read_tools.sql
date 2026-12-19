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
    v.status,v.reason_code,v.ocr_state,v.page_count,v.media_type
  FROM authorized a
  CROSS JOIN LATERAL (
    SELECT candidate.id,candidate.version_number,candidate.status,candidate.reason_code,candidate.ocr_state,candidate.page_count,candidate.media_type,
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
  'mediaType',selected.media_type,
  'pageCount',selected.page_count,
  'status',selected.status,
  'reasonCode',selected.reason_code,
  'ocrState',selected.ocr_state,
  'containerKind',CASE
    WHEN selected.project_id IS NOT NULL THEN 'matter'
    WHEN selected.library_scope='personal' THEN 'personal_library'
    ELSE 'firm_library'
  END
) ORDER BY lower(selected.display_name),selected.document_id),'[]'::jsonb)
FROM selected;
$$;

--> statement-breakpoint
CREATE FUNCTION ops.document_tool_read(
  p_document_version_id uuid,
  p_start_chunk integer,
  p_matter_id uuid,
  p_attached_version_ids uuid[],
  p_document_ids uuid[]
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
WITH target AS (
  SELECT d.id AS document_id,d.display_name,d.current_version_id,
    v.id AS version_id,v.version_number,v.status,v.media_type,v.page_count
  FROM app.document_versions v
  JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
  WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND v.id=p_document_version_id AND d.deleted_at IS NULL
    AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
    AND ((d.project_id IS NOT NULL
        AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
      OR (d.library_kind IN ('files','templates')
        AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
        AND ((d.library_scope='personal'
            AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
          OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
    AND ((p_matter_id IS NOT NULL AND d.project_id=p_matter_id)
      OR v.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[])))
)
SELECT COALESCE((
  SELECT jsonb_build_object(
    'found',true,
    'current',target.version_id=target.current_version_id,
    'documentId',target.document_id,
    'documentVersionId',target.version_id,
    'versionNumber',target.version_number,
    'displayName',target.display_name,
    'mediaType',target.media_type,
    'status',target.status,
    'pageCount',target.page_count,
    'maxChunkIndex',(SELECT max(c.chunk_index) FROM app.document_chunks c WHERE c.document_version_id=target.version_id),
    'chunks',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'chunkIndex',c.chunk_index,'text',c.text,'anchor',c.anchor,'pageNo',c.page_no
      ) ORDER BY c.chunk_index)
      FROM (SELECT c.* FROM app.document_chunks c
        WHERE c.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
          AND c.document_version_id=target.version_id
          AND c.chunk_index>=GREATEST(COALESCE(p_start_chunk,0),0)
        ORDER BY c.chunk_index LIMIT 64) c
    ),'[]'::jsonb)
  ) FROM target
),jsonb_build_object('found',false));
$$;

--> statement-breakpoint
CREATE FUNCTION ops.document_tool_find(
  p_document_version_id uuid,
  p_phrase text,
  p_max_matches integer,
  p_matter_id uuid,
  p_attached_version_ids uuid[],
  p_document_ids uuid[]
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
WITH target AS (
  SELECT d.id AS document_id,d.display_name,d.current_version_id,
    v.id AS version_id,v.status
  FROM app.document_versions v
  JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
  WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND v.id=p_document_version_id AND d.deleted_at IS NULL
    AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
    AND ((d.project_id IS NOT NULL
        AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
      OR (d.library_kind IN ('files','templates')
        AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
        AND ((d.library_scope='personal'
            AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
          OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
    AND ((p_matter_id IS NOT NULL AND d.project_id=p_matter_id)
      OR v.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[])))
), normalized AS (
  SELECT c.chunk_index,c.anchor,
    lower(regexp_replace(c.text,'\s+',' ','g')) AS normalized_text
  FROM target t
  JOIN app.document_chunks c
    ON c.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
   AND c.document_version_id=t.version_id
  WHERE t.version_id=t.current_version_id AND t.status='ready'
), matches AS (
  SELECT n.chunk_index,n.anchor,n.normalized_text,
    strpos(n.normalized_text,lower(regexp_replace(p_phrase,'\s+',' ','g'))) AS position
  FROM normalized n
  WHERE strpos(n.normalized_text,lower(regexp_replace(p_phrase,'\s+',' ','g')))>0
  ORDER BY n.chunk_index,position
  LIMIT LEAST(GREATEST(COALESCE(p_max_matches,10),1),25)
)
SELECT COALESCE((
  SELECT jsonb_build_object(
    'found',true,
    'current',target.version_id=target.current_version_id,
    'documentId',target.document_id,
    'documentVersionId',target.version_id,
    'displayName',target.display_name,
    'matches',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'chunkIndex',matches.chunk_index,
        'pageStart',NULLIF(matches.anchor->>'pageStart','')::integer,
        'pageEnd',NULLIF(matches.anchor->>'pageEnd','')::integer,
        'paragraphStart',NULLIF(matches.anchor->>'paragraphStart','')::integer,
        'paragraphEnd',NULLIF(matches.anchor->>'paragraphEnd','')::integer,
        'excerpt',substr(matches.normalized_text,GREATEST(matches.position-120,1),360)
      ) ORDER BY matches.chunk_index,matches.position)
      FROM matches
    ),'[]'::jsonb)
  ) FROM target
),jsonb_build_object('found',false));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_find(uuid,text,integer,uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_find(uuid,text,integer,uuid,uuid[],uuid[]) TO lexon_app;

--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_read(uuid,integer,uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_read(uuid,integer,uuid,uuid[],uuid[]) TO lexon_app;

--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) TO lexon_app;
