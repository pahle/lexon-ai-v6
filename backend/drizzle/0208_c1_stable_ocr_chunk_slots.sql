-- C1 Track B: stable OCR citation identity. Before 0208, OCR replacement
-- deleted a page's chunks and re-inserted them after the current maximum
-- chunk_index. That was accidentally stable only when the replaced page batch
-- was the newest batch; once incremental OCR had committed a later page, a
-- rerun of an earlier page moved every one of its chunks above that later
-- page and invalidated (document_version_id, chunk_index) citations.
--
-- The replacement below treats each OCR chunk as page slot + ordinal: the
-- ordinal is the chunk's position within that page's input ordering, and the
-- slot is the chunk_index previously assigned to that page/ordinal. The
-- definer captures the mapping before deleting the selected pages, reuses it
-- when reinserting, and appends genuinely new ordinals above every prior or
-- remaining slot. Pipeline-written rows (page_no NULL) are never deleted or
-- renumbered. Extra ordinals can appear when OCR text extraction changes;
-- once written, they join the same stable mapping on the next rerun.
--
-- The migration also replaces both context-read overloads because stable
-- slots make chunk_index an identity rather than a logical ordering key.
--
-- The rest of the 0080 language-aware write-path contract is intentionally
-- unchanged: machine-context fencing, terminal-ready fencing, page outcome
-- upsert, per-page low-confidence stamping, input-language precedence, and
-- batch-scoped idempotency.

CREATE OR REPLACE FUNCTION ops.document_ocr_integrate(
  input_org_id uuid, input_document_version_id uuid,
  input_pages jsonb, input_chunks jsonb, input_language text,
  input_artifact_object uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner uuid; written integer:=0; page_row jsonb; chunk record;
  next_index integer; reuse_index integer; slot_key text;
  max_prior_slot integer; existing_slots jsonb;
  stored_language text; effective_config text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL
    OR input_pages IS NULL OR jsonb_typeof(input_pages) <> 'array'
    OR input_chunks IS NULL OR jsonb_typeof(input_chunks) <> 'array' THEN
    RETURN jsonb_build_object('integrated',false); END IF;
  SELECT document_id, language INTO owner, stored_language
    FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('integrated',false); END IF;
  effective_config:=ops.lexon_search_config_for_language(COALESCE(input_language,stored_language));
  FOR page_row IN SELECT value FROM jsonb_array_elements(input_pages) LOOP
    INSERT INTO app.document_version_ocr_pages
      (org_id,version_id,page_no,outcome,confidence)
    VALUES (
      input_org_id,input_document_version_id,
      (page_row->>'page')::integer,
      page_row->>'outcome',
      (page_row->>'confidence')::integer)
    ON CONFLICT (version_id,page_no) DO UPDATE SET
      outcome=EXCLUDED.outcome, confidence=EXCLUDED.confidence;
  END LOOP;

  -- Capture page/ordinal slots before deletion. Within a page the ordinal is
  -- the stable position in chunk_index order; jsonb object keys carry the
  -- compact page:ordinal pair without adding any schema surface.
  SELECT COALESCE(jsonb_object_agg(prior.slot_key,prior.chunk_index),'{}'::jsonb),
       COALESCE(max(prior.chunk_index),-1)
    INTO existing_slots, max_prior_slot
    FROM (
      SELECT c.page_no::text || ':' ||
             (row_number() OVER (PARTITION BY c.page_no ORDER BY c.chunk_index)-1)::text
             AS slot_key,
             c.chunk_index
        FROM app.document_chunks c
       WHERE c.org_id=input_org_id
         AND c.document_version_id=input_document_version_id
         AND c.page_no IN (SELECT (value->>'page')::integer
           FROM jsonb_array_elements(input_pages))
    ) prior;

  DELETE FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id
     AND page_no IN (SELECT (value->>'page')::integer
       FROM jsonb_array_elements(input_pages));

  SELECT COALESCE(MAX(chunk_index),-1)+1 INTO next_index
    FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id;
  -- New ordinals must never collide with a reused slot when the selected
  -- pages were the only rows above the pipeline chunks.
  next_index:=greatest(next_index,max_prior_slot+1);

  FOR chunk IN
    SELECT input.value,
           (row_number() OVER (
             PARTITION BY (input.value->>'page')::integer
             ORDER BY input.ordinality)-1)::integer AS slot_ordinal
      FROM jsonb_array_elements(input_chunks) WITH ORDINALITY
        AS input(value,ordinality)
     ORDER BY input.ordinality
  LOOP
    slot_key:=(chunk.value->>'page') || ':' || chunk.slot_ordinal::text;
    reuse_index:=(existing_slots->>slot_key)::integer;
    INSERT INTO app.document_chunks
      (org_id,document_version_id,chunk_index,text,search_config,search_vector,anchor,page_no,ocr_low_confidence)
    VALUES (
      input_org_id,input_document_version_id,
      COALESCE(reuse_index,next_index),
      chunk.value->>'text',
      effective_config,
      to_tsvector(effective_config::regconfig,chunk.value->>'text'),
      chunk.value->'anchor',
      (chunk.value->>'page')::integer,
      EXISTS (SELECT 1 FROM jsonb_array_elements(input_pages) p
        WHERE (p.value->>'page')::integer=(chunk.value->>'page')::integer
          AND p.value->>'outcome'='low_confidence'));
    IF reuse_index IS NULL THEN next_index:=next_index+1; END IF;
    written:=written+1;
  END LOOP;
  UPDATE app.document_versions SET
    language=COALESCE(input_language,language),
    ocr_pages_done=(SELECT count(*) FROM app.document_version_ocr_pages p
      WHERE p.org_id=input_org_id AND p.version_id=input_document_version_id
        AND p.outcome <> 'not_read'),
    ocr_artifact_object_id=COALESCE(input_artifact_object,ocr_artifact_object_id),
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id;
  RETURN jsonb_build_object('integrated',true,'chunksWritten',written);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) TO lexon_app;
--> statement-breakpoint
-- Logical read ordering. OCR slots are citation identity, not document
-- position: incremental OCR can legitimately commit page 3 at a lower
-- chunk_index than page 2. Both context-read overloads therefore compute
-- explicit anchor keys (page first, then paragraph, then character offset,
-- with chunk_index only as the deterministic tie-breaker) and use those keys
-- for byte-capping as well as result aggregation. The authorization and
-- bounded-read shapes are unchanged.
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
  ), keyed AS (
    SELECT c.chunk_index,c.text,c.anchor,c.page_no,c.ocr_low_confidence,c.search_config,
      COALESCE((c.anchor->>'pageStart')::integer,c.page_no,2147483647) AS logical_page,
      COALESCE((c.anchor->>'paragraphStart')::integer,2147483647) AS logical_paragraph,
      COALESCE((c.anchor->>'charStart')::integer,2147483647) AS logical_char
    FROM authorized a
    JOIN app.document_chunks c
      ON c.org_id=a.org_id AND c.document_version_id=a.version_id
  ), ordered AS (
    SELECT keyed.*,
      octet_length(keyed.text)::integer AS byte_length,
      (sum(octet_length(keyed.text)) OVER ())::integer AS total_bytes,
      (count(*) OVER ())::integer AS total_chunks,
      (sum(octet_length(keyed.text)) OVER (
        ORDER BY keyed.logical_page,keyed.logical_paragraph,keyed.logical_char,keyed.chunk_index
        ROWS UNBOUNDED PRECEDING))::integer AS cumulative_bytes
    FROM keyed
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
      ) ORDER BY selected.logical_page,selected.logical_paragraph,selected.logical_char,selected.chunk_index)
      FROM selected
    ), '[]'::jsonb)
  )
  FROM totals;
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
  ), keyed AS (
    SELECT c.chunk_index,c.text,c.anchor,c.page_no,c.ocr_low_confidence,c.search_config,
      COALESCE((c.anchor->>'pageStart')::integer,c.page_no,2147483647) AS logical_page,
      COALESCE((c.anchor->>'paragraphStart')::integer,2147483647) AS logical_paragraph,
      COALESCE((c.anchor->>'charStart')::integer,2147483647) AS logical_char
    FROM authorized a
    JOIN app.document_chunks c
      ON c.org_id=a.org_id AND c.document_version_id=a.version_id
  ), ordered AS (
    SELECT keyed.*,
      octet_length(keyed.text)::integer AS byte_length,
      (sum(octet_length(keyed.text)) OVER ())::integer AS total_bytes,
      (count(*) OVER ())::integer AS total_chunks,
      (sum(octet_length(keyed.text)) OVER (
        ORDER BY keyed.logical_page,keyed.logical_paragraph,keyed.logical_char,keyed.chunk_index
        ROWS UNBOUNDED PRECEDING))::integer AS cumulative_bytes
    FROM keyed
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
      ) ORDER BY selected.logical_page,selected.logical_paragraph,selected.logical_char,selected.chunk_index)
      FROM selected
    ), '[]'::jsonb)
  )
  FROM totals;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_context_read(uuid,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_context_read(uuid,integer) TO lexon_app;
REVOKE ALL ON FUNCTION ops.document_context_read(uuid,integer,uuid[]) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_context_read(uuid,integer,uuid[]) TO lexon_app;
