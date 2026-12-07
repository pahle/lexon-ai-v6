-- F7.1 task 10b: batched incremental OCR checkpoints. OCR batches rerun the
-- driver on the previous batch's artifact; the durable checkpoint commit point
-- is therefore the existing integration transaction. This migration makes that
-- transaction batch-correct: chunk replacement is scoped to exactly the pages
-- being integrated (earlier checkpoint chunks survive), the exact completed
-- page count is written atomically with the outcomes/chunks/artifact pointer,
-- and begin/requeue no longer erase durable progress when a running job is
-- retried. The language corpus read includes prior OCR chunks so detection in
-- a later batch sees the text already committed by earlier batches. No new
-- state values or grants are introduced.

CREATE OR REPLACE FUNCTION ops.document_ocr_facts(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; row_record record;
  is_superseded boolean; is_deleted boolean;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('found',false); END IF;
  SELECT v.id, v.document_id, v.status, v.ocr_state, v.ocr_pages_done,
         v.ocr_pages_total, v.ocr_page_limit_total, v.ocr_attempts,
         v.page_count, v.object_key, v.converted_pdf_object_id,
         v.low_text_pages, v.ocr_artifact_object_id
    INTO row_record
    FROM app.document_versions v
   WHERE v.org_id=input_org_id AND v.id=input_document_version_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found',false); END IF;
  SELECT (d.current_version_id IS DISTINCT FROM input_document_version_id),
         (d.deleted_at IS NOT NULL)
    INTO is_superseded, is_deleted
    FROM app.documents d
   WHERE d.org_id=input_org_id AND d.id=row_record.document_id;
  RETURN jsonb_build_object(
    'found',true,
    'documentId',row_record.document_id,
    'status',row_record.status,
    'state',row_record.ocr_state,
    'pagesDone',row_record.ocr_pages_done,
    'completedPages',(SELECT COALESCE(jsonb_agg(p.page_no ORDER BY p.page_no),'[]'::jsonb)
      FROM app.document_version_ocr_pages p
      WHERE p.org_id=input_org_id AND p.version_id=input_document_version_id
        AND p.outcome <> 'not_read'),
    'pagesTotal',row_record.ocr_pages_total,
    'pageLimitTotal',row_record.ocr_page_limit_total,
    'attempts',COALESCE(row_record.ocr_attempts,0),
    'pageCount',row_record.page_count,
    'objectKey',row_record.object_key,
    'convertedPdfObjectId',row_record.converted_pdf_object_id,
    'lowTextPages',row_record.low_text_pages,
    'artifactObjectId',row_record.ocr_artifact_object_id,
    'superseded',COALESCE(is_superseded,false),
    'documentDeleted',COALESCE(is_deleted,false));
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.document_ocr_begin(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; attempt_count integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('begun',false); END IF;
  UPDATE app.document_versions
    SET ocr_state='running',
        ocr_attempts=COALESCE(ocr_attempts,0)+1,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND ocr_state IN ('queued','waiting_capacity','running')
  RETURNING ocr_attempts INTO attempt_count;
  IF NOT FOUND THEN RETURN jsonb_build_object('begun',false); END IF;
  RETURN jsonb_build_object('begun',true,'attempts',attempt_count);
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.document_ocr_requeue(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; generation integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('requeued',false); END IF;
  UPDATE app.document_versions
    SET ocr_state='queued', ocr_failure_reason=NULL,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' AND ocr_state='failed'
  RETURNING COALESCE(ocr_attempts,0) INTO generation;
  IF NOT FOUND THEN RETURN jsonb_build_object('requeued',false); END IF;
  RETURN jsonb_build_object('requeued',true,'generation',generation);
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.document_ocr_chunk_texts(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; texts jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('found',false); END IF;
  IF NOT EXISTS (SELECT 1 FROM app.document_versions
     WHERE org_id=input_org_id AND id=input_document_version_id) THEN
    RETURN jsonb_build_object('found',false); END IF;
  SELECT COALESCE(jsonb_agg(c.text ORDER BY c.chunk_index),'[]'::jsonb)
    INTO texts FROM app.document_chunks c
   WHERE c.org_id=input_org_id AND c.document_version_id=input_document_version_id;
  RETURN jsonb_build_object('found',true,'texts',texts);
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.document_ocr_integrate(
  input_org_id uuid, input_document_version_id uuid,
  input_pages jsonb, input_chunks jsonb, input_language text,
  input_artifact_object uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner uuid; written integer:=0; page_row jsonb; chunk jsonb;
  next_index integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL
    OR input_pages IS NULL OR jsonb_typeof(input_pages) <> 'array'
    OR input_chunks IS NULL OR jsonb_typeof(input_chunks) <> 'array' THEN
    RETURN jsonb_build_object('integrated',false); END IF;
  SELECT document_id INTO owner FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('integrated',false); END IF;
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
  DELETE FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id
     AND page_no IN (SELECT (value->>'page')::integer
       FROM jsonb_array_elements(input_pages));
  SELECT COALESCE(MAX(chunk_index),-1)+1 INTO next_index
    FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id;
  FOR chunk IN SELECT value FROM jsonb_array_elements(input_chunks) LOOP
    INSERT INTO app.document_chunks
      (org_id,document_version_id,chunk_index,text,search_vector,anchor,page_no)
    VALUES (
      input_org_id,input_document_version_id,
      next_index,
      chunk->>'text',
      to_tsvector('english',chunk->>'text'),
      chunk->'anchor',
      (chunk->>'page')::integer);
    next_index:=next_index+1;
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
