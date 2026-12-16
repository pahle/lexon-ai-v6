-- F12: optional validated document-id narrowing inside the controlled
-- retrieval boundary. These overloads deliberately preserve the existing F8
-- signatures while ensuring scoped subagent filtering is part of the same SQL
-- authorization/scope computation, never TypeScript post-filtering.
CREATE OR REPLACE FUNCTION ops.document_chunk_read(p_document_version_id uuid,p_chunk_index integer,p_document_ids uuid[])
RETURNS TABLE(org_id uuid,document_version_id uuid,chunk_index integer,text text,anchor jsonb,page_no integer,ocr_low_confidence boolean,search_config text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
  WITH authorized AS (
    SELECT v.org_id,v.id AS version_id
    FROM app.document_versions v
    JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
    WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
      AND v.id=p_document_version_id AND d.deleted_at IS NULL
      AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
      AND ((d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
        OR (d.library_kind IN ('files','templates') AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
          AND ((d.library_scope='personal' AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
            OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
  )
  SELECT c.org_id,c.document_version_id,c.chunk_index,c.text,c.anchor,c.page_no,c.ocr_low_confidence,c.search_config
  FROM authorized a JOIN app.document_chunks c ON c.org_id=a.org_id AND c.document_version_id=a.version_id
  WHERE c.chunk_index=p_chunk_index;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_retrieval_search(
  p_english_query tsquery,p_indonesian_query tsquery,p_raw_query text,
  p_cursor_score numeric,p_cursor_version uuid,p_cursor_chunk integer,p_limit integer,
  p_matter_id uuid,p_document_id uuid,p_scope text,p_trigram_active boolean,p_trigram_floor double precision,p_document_ids uuid[]
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
WITH x AS (
WITH scope_versions AS MATERIALIZED (
  SELECT v.org_id, v.id AS version_id, v.document_id, v.status, v.ocr_state
  FROM app.document_versions v
  JOIN app.documents d ON d.org_id = v.org_id AND d.id = v.document_id
  WHERE d.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid AND d.deleted_at IS NULL
    AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
    AND ((d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none') OR (d.library_kind IN ('files','templates') AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid) AND ((d.library_scope='personal' AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid) OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
  AND (p_scope IS NULL OR
    (p_scope='matter' AND d.project_id=p_matter_id) OR
    (p_scope='personal_library' AND d.project_id IS NULL AND d.library_scope='personal' AND d.library_kind IN ('files','templates')) OR
    (p_scope='firm_library' AND d.project_id IS NULL AND d.library_scope='firm' AND d.library_kind IN ('files','templates')) OR
    (p_scope='document' AND d.id=p_document_id))
), coverage AS (
  SELECT jsonb_build_object(
    'total', count(*)::integer,
    'indexed', (count(*) FILTER (WHERE status='ready'))::integer,
    'pending', (count(*) FILTER (WHERE status IN ('uploaded','scanning','validating','converting','extracting','chunking')))::integer,
    'failed', (count(*) FILTER (WHERE status IN ('failed','blocked')))::integer,
    'ocr_incomplete', (count(*) FILTER (WHERE status='ready' AND ocr_state IN ('queued','waiting_capacity','running','done_partial','failed')))::integer
  ) AS coverage
  FROM scope_versions
), query_input AS MATERIALIZED (
  SELECT p_english_query AS english_query,
         p_indonesian_query AS indonesian_query,
         p_matter_id::uuid AS matter_id,
         p_document_id::uuid AS document_id
), ready_scope AS (
  SELECT org_id, version_id, document_id
  FROM scope_versions
  WHERE status='ready'
), fts_candidates AS (
  SELECT c.org_id, scope.document_id, c.document_version_id, c.chunk_index, c.text, c.anchor,
         c.page_no, c.ocr_low_confidence, c.search_config,
         ts_rank(c.search_vector,
           CASE c.search_config
             WHEN 'lexon_indonesian' THEN query_input.indonesian_query
             ELSE query_input.english_query
           END) AS arm_score
  FROM ready_scope scope
  JOIN app.document_chunks c
    ON c.org_id = scope.org_id AND c.document_version_id = scope.version_id
  CROSS JOIN query_input
  WHERE (c.search_config = 'english'
           AND query_input.english_query IS NOT NULL
           AND c.search_vector @@ query_input.english_query)
     OR (c.search_config = 'lexon_indonesian'
           AND query_input.indonesian_query IS NOT NULL
           AND c.search_vector @@ query_input.indonesian_query)
), fts_ranked AS (
  SELECT fts.*,
         row_number() OVER (
           ORDER BY fts.arm_score DESC, fts.document_version_id ASC, fts.chunk_index ASC
         )::integer AS arm_rank
  FROM fts_candidates fts
), trgm_candidates AS (
  SELECT c.org_id, scope.document_id, c.document_version_id, c.chunk_index, c.text, c.anchor,
         c.page_no, c.ocr_low_confidence, c.search_config,
         public.word_similarity(p_raw_query, c.text) AS arm_score
  FROM ready_scope scope
  JOIN app.document_chunks c
    ON c.org_id = scope.org_id AND c.document_version_id = scope.version_id
  WHERE p_trigram_active::boolean
    AND p_raw_query OPERATOR(public.<%) c.text
    AND public.word_similarity(p_raw_query, c.text) >= p_trigram_floor::double precision
), trgm_ranked AS (
  SELECT trgm.*,
         row_number() OVER (
           ORDER BY trgm.arm_score DESC, trgm.document_version_id ASC, trgm.chunk_index ASC
         )::integer AS arm_rank
  FROM trgm_candidates trgm
), fused AS (
  SELECT COALESCE(fts.org_id, trgm.org_id) AS org_id,
         COALESCE(fts.document_id, trgm.document_id) AS document_id,
         COALESCE(fts.document_version_id, trgm.document_version_id) AS document_version_id,
         COALESCE(fts.chunk_index, trgm.chunk_index) AS chunk_index,
         COALESCE(fts.text, trgm.text) AS text,
         COALESCE(fts.anchor, trgm.anchor) AS anchor,
         COALESCE(fts.page_no, trgm.page_no) AS page_no,
         COALESCE(fts.ocr_low_confidence, trgm.ocr_low_confidence) AS ocr_low_confidence,
         COALESCE(fts.search_config, trgm.search_config) AS search_config,
         fts.arm_score AS fts_score,
         trgm.arm_score AS trigram_score,
         fts.arm_rank AS fts_rank,
         trgm.arm_rank AS trigram_rank,
         (COALESCE(1.0/(60+fts.arm_rank), 0) +
          COALESCE(1.0/(60+trgm.arm_rank), 0))::numeric(24,18) AS rrf_score
  FROM fts_ranked fts
  FULL OUTER JOIN trgm_ranked trgm
    ON trgm.org_id = fts.org_id
   AND trgm.document_version_id = fts.document_version_id
   AND trgm.chunk_index = fts.chunk_index
), page AS (
  SELECT fused.*,
         row_number() OVER (
           ORDER BY fused.rrf_score DESC, fused.document_version_id ASC, fused.chunk_index ASC
         )::integer AS position
  FROM fused
  WHERE p_cursor_score::numeric IS NULL
     OR fused.rrf_score < p_cursor_score::numeric
     OR (fused.rrf_score = p_cursor_score::numeric
           AND fused.document_version_id > p_cursor_version::uuid)
     OR (fused.rrf_score = p_cursor_score::numeric
           AND fused.document_version_id = p_cursor_version::uuid
           AND fused.chunk_index > p_cursor_chunk::integer)
  ORDER BY fused.rrf_score DESC, fused.document_version_id ASC, fused.chunk_index ASC
  LIMIT p_limit + 1
)
SELECT coverage.coverage,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'documentId', page.document_id,
           'documentVersionId', page.document_version_id,
           'chunkIndex', page.chunk_index,
           'text', page.text,
           'anchor', page.anchor,
           'pageNo', page.page_no,
           'ocrLowConfidence', page.ocr_low_confidence,
           'searchConfig', page.search_config,
           'rrfScore', page.rrf_score::text,
           'ftsRank', page.fts_rank,
           'trigramRank', page.trigram_rank,
           'ftsScore', page.fts_score::text,
           'trigramScore', page.trigram_score::text
         ) ORDER BY page.position)
         FROM page
       ), '[]'::jsonb) AS matches
FROM coverage)
SELECT jsonb_build_object('coverage',x.coverage,'matches',x.matches) FROM x
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_context_read(p_document_version_id uuid,p_max_bytes integer,p_document_ids uuid[])
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
  WITH authorized AS (
    SELECT v.org_id,v.id AS version_id
    FROM app.document_versions v
    JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
    WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
      AND v.id=p_document_version_id AND v.status='ready' AND d.deleted_at IS NULL
      AND (p_document_ids IS NULL OR d.id=ANY(p_document_ids))
      AND ((d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
        OR (d.library_kind IN ('files','templates') AND ops.lexon_org_member(d.org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
          AND ((d.library_scope='personal' AND d.library_owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
            OR (d.library_scope='firm' AND d.library_owner_user_id IS NULL))))
  ), ordered AS (
    SELECT c.chunk_index,c.text,c.anchor,c.page_no,c.ocr_low_confidence,c.search_config,
      octet_length(c.text)::integer AS byte_length,
      (sum(octet_length(c.text)) OVER ())::integer AS total_bytes,
      (count(*) OVER ())::integer AS total_chunks,
      (sum(octet_length(c.text)) OVER (ORDER BY c.chunk_index ROWS UNBOUNDED PRECEDING))::integer AS cumulative_bytes
    FROM authorized a
    JOIN app.document_chunks c
      ON c.org_id=a.org_id AND c.document_version_id=a.version_id
  ), totals AS (
    SELECT coalesce(max(total_bytes),0)::integer AS total_bytes,
      coalesce(max(total_chunks),0)::integer AS total_chunks
    FROM ordered
  ), selected AS (
    SELECT * FROM ordered
    WHERE cumulative_bytes <= least(greatest(coalesce(p_max_bytes,0),0),131072)
  )
  SELECT jsonb_build_object(
    'totalBytes',totals.total_bytes,
    'totalChunks',totals.total_chunks,
    'returnedBytes',coalesce((SELECT sum(byte_length)::integer FROM selected),0),
    'returnedChunks',coalesce((SELECT count(*)::integer FROM selected),0),
    'chunks',coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'documentVersionId',p_document_version_id,
        'chunkIndex',selected.chunk_index,
        'text',selected.text,
        'anchor',selected.anchor,
        'pageNo',selected.page_no,
        'ocrLowConfidence',selected.ocr_low_confidence,
        'searchConfig',selected.search_config
      ) ORDER BY selected.chunk_index)
      FROM selected
    ), '[]'::jsonb)
  )
  FROM totals;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_chunk_read(uuid,integer,uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_chunk_read(uuid,integer,uuid[]) TO lexon_app;
REVOKE ALL ON FUNCTION ops.document_retrieval_search(tsquery,tsquery,text,numeric,uuid,integer,integer,uuid,uuid,text,boolean,double precision,uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_retrieval_search(tsquery,tsquery,text,numeric,uuid,integer,integer,uuid,uuid,text,boolean,double precision,uuid[]) TO lexon_app;
REVOKE ALL ON FUNCTION ops.document_context_read(uuid,integer,uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_context_read(uuid,integer,uuid[]) TO lexon_app;
