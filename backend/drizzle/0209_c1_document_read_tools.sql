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
), attached_documents AS (
  SELECT DISTINCT v.document_id
  FROM app.document_versions v
  WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND v.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[]))
), latest_versions AS (
  SELECT DISTINCT ON (v.document_id)
    v.document_id,v.id,v.version_number,v.status,v.reason_code,v.ocr_state,v.page_count,v.media_type
  FROM app.document_versions v
  WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
  ORDER BY v.document_id,v.version_number DESC
), selected AS (
  SELECT a.org_id,a.document_id,a.project_id,a.library_scope,a.library_kind,
    a.library_owner_user_id,a.display_name,v.id AS version_id,v.version_number,
    v.status,v.reason_code,v.ocr_state,v.page_count,v.media_type
  FROM authorized a
  JOIN latest_versions latest ON latest.document_id=a.document_id
  -- The activation pointer is ready-only. Use it whenever it exists; the
  -- latest row is only the visibility row for a first version still in the
  -- processing pipeline. A newer processing version never displaces ready
  -- current content.
  JOIN app.document_versions v
    ON v.org_id=a.org_id
   AND v.id=COALESCE(a.current_version_id,latest.id)
  WHERE (p_matter_id IS NOT NULL AND a.project_id=p_matter_id)
     OR a.document_id IN (SELECT document_id FROM attached_documents)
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
  p_start_page integer,
  p_start_paragraph integer,
  p_start_char integer,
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
      OR d.id IN (
        SELECT attached.document_id FROM app.document_versions attached
        WHERE attached.org_id=v.org_id
          AND attached.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[]))
      ))
), keyed AS (
  SELECT c.chunk_index,c.text,c.anchor,c.page_no,
    COALESCE(NULLIF(c.anchor->>'pageStart','')::integer,c.page_no,2147483647) AS logical_page,
    COALESCE(NULLIF(c.anchor->>'paragraphStart','')::integer,2147483647) AS logical_paragraph,
    COALESCE(NULLIF(c.anchor->>'charStart','')::integer,2147483647) AS logical_char
  FROM target
  JOIN app.document_chunks c
    ON c.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
   AND c.document_version_id=target.version_id
  -- SQL itself is the content boundary: non-current and non-ready versions
  -- expose metadata for the typed refusal, never chunk text.
  WHERE target.version_id=target.current_version_id AND target.status='ready'
), ordered AS (
  SELECT keyed.*,
    lead(logical_page) OVER logical_order AS next_logical_page,
    lead(logical_paragraph) OVER logical_order AS next_logical_paragraph,
    lead(logical_char) OVER logical_order AS next_logical_char,
    lead(chunk_index) OVER logical_order AS next_chunk_index
  FROM keyed
  WINDOW logical_order AS (ORDER BY logical_page,logical_paragraph,logical_char,chunk_index)
), selected AS (
  SELECT * FROM ordered
  WHERE p_start_chunk IS NULL
     OR (logical_page,logical_paragraph,logical_char,chunk_index) >= (
       COALESCE(p_start_page,-1),
       COALESCE(p_start_paragraph,-1),
       COALESCE(p_start_char,-1),
       p_start_chunk
     )
  ORDER BY logical_page,logical_paragraph,logical_char,chunk_index
  LIMIT 64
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
    'chunks',COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'chunkIndex',selected.chunk_index,
        'text',selected.text,
        'anchor',selected.anchor,
        'pageNo',selected.page_no,
        'logicalPage',selected.logical_page,
        'logicalParagraph',selected.logical_paragraph,
        'logicalChar',selected.logical_char,
        'nextLogicalPage',selected.next_logical_page,
        'nextLogicalParagraph',selected.next_logical_paragraph,
        'nextLogicalChar',selected.next_logical_char,
        'nextChunkIndex',selected.next_chunk_index
      ) ORDER BY selected.logical_page,selected.logical_paragraph,selected.logical_char,selected.chunk_index)
      FROM selected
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
      OR d.id IN (
        SELECT attached.document_id FROM app.document_versions attached
        WHERE attached.org_id=v.org_id
          AND attached.id=ANY(COALESCE(p_attached_version_ids,'{}'::uuid[]))
      ))
), normalized AS (
  SELECT c.chunk_index,c.anchor,
    regexp_replace(c.text,'\s+',' ','g') AS display_text,
    COALESCE(NULLIF(c.anchor->>'pageStart','')::integer,c.page_no,2147483647) AS logical_page,
    COALESCE(NULLIF(c.anchor->>'paragraphStart','')::integer,2147483647) AS logical_paragraph,
    COALESCE(NULLIF(c.anchor->>'charStart','')::integer,2147483647) AS logical_char
  FROM target t
  JOIN app.document_chunks c
    ON c.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
   AND c.document_version_id=t.version_id
  WHERE t.version_id=t.current_version_id AND t.status='ready'
), occurrences AS (
  SELECT n.*,occurrence.n AS occurrence,
    regexp_instr(
      n.display_text,
      regexp_replace(regexp_replace(p_phrase,'\s+',' ','g'),'([.\\/+*?^\$(){}|\[\]-])','\\\1','g'),
      1,occurrence.n,0,'i'
    ) AS position
  FROM normalized n
  CROSS JOIN generate_series(1,25) AS occurrence(n)
), matches AS (
  SELECT * FROM occurrences
  WHERE position>0
  ORDER BY logical_page,logical_paragraph,logical_char,chunk_index,position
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
        'chunkRef',jsonb_build_object(
          'documentVersionId',target.version_id,
          'chunkIndex',matches.chunk_index
        ),
        'chunkIndex',matches.chunk_index,
        'pageStart',NULLIF(matches.anchor->>'pageStart','')::integer,
        'pageEnd',NULLIF(matches.anchor->>'pageEnd','')::integer,
        'paragraphStart',NULLIF(matches.anchor->>'paragraphStart','')::integer,
        'paragraphEnd',NULLIF(matches.anchor->>'paragraphEnd','')::integer,
        'excerpt',substr(matches.display_text,GREATEST(matches.position-120,1),360)
      ) ORDER BY matches.logical_page,matches.logical_paragraph,matches.logical_char,matches.chunk_index,matches.position)
      FROM matches
    ),'[]'::jsonb)
  ) FROM target
),jsonb_build_object('found',false));
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_find(uuid,text,integer,uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_find(uuid,text,integer,uuid,uuid[],uuid[]) TO lexon_app;

--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_read(uuid,integer,integer,integer,integer,uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_read(uuid,integer,integer,integer,integer,uuid,uuid[],uuid[]) TO lexon_app;

--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_tool_list(uuid,uuid[],uuid[]) TO lexon_app;
