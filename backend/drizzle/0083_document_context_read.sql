-- F8 task 5: the context provider needs whole-document text, but lexon_app
-- must not regain direct document_chunks reads. This bounded SECURITY DEFINER
-- read mirrors document_chunk_read's authorization arms exactly and returns
-- chunk text only for a ready version visible to the current tenant user.
-- Empty counters are the uniform unavailable/unauthorized/incomplete shape.
CREATE OR REPLACE FUNCTION ops.document_context_read(p_document_version_id uuid,p_max_bytes integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
  WITH authorized AS (
    SELECT v.org_id,v.id AS version_id
    FROM app.document_versions v
    JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
    WHERE v.org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
      AND v.id=p_document_version_id AND v.status='ready' AND d.deleted_at IS NULL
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
REVOKE ALL ON FUNCTION ops.document_context_read(uuid,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_context_read(uuid,integer) TO lexon_app;
