-- F7.1 task 9 (design spec §4.3 step 4): OCR chunk integration persistence.
-- OCR runs outside the processing claim, so these definers are fenced by the
-- machine-context guard and the version's terminal readiness instead of the
-- pipeline claim token: document_versions and document_chunks are FORCE RLS
-- with user-scoped policies, so machine-context writes must not bypass them
-- through plain client statements. document_chunks gains the nullable
-- page_no keying column: NULL for pipeline-written chunks, the OCR'd page
-- number for OCR-written chunks, making replacement idempotent per
-- (version, page) exactly as the spec requires — re-running OCR replaces
-- precisely the OCR-written rows and never touches pipeline chunks.

ALTER TABLE app.document_chunks
  ADD COLUMN page_no integer NULL;
--> statement-breakpoint
ALTER TABLE app.document_chunks ADD CONSTRAINT document_chunks_page_no_check
  CHECK (page_no IS NULL OR page_no >= 1);
--> statement-breakpoint
-- Read lane: the integrator re-detects the version language over the combined
-- corpus (existing pipeline chunk text plus the fresh OCR text), and machine
-- context cannot read chunks through the user-scoped policy.
CREATE FUNCTION ops.document_ocr_chunk_texts(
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
   WHERE c.org_id=input_org_id AND c.document_version_id=input_document_version_id
     AND c.page_no IS NULL;
  RETURN jsonb_build_object('found',true,'texts',texts);
END $$;
--> statement-breakpoint
-- The atomic integration commit point: page outcomes, OCR chunk replacement,
-- the re-detected language, and the artifact object reference land in one
-- transaction. Chunk indexes continue after the current post-delete maximum,
-- which is deterministic across re-runs because pipeline chunks are immutable
-- once the version is ready — the count invariant holds exactly.
CREATE FUNCTION ops.document_ocr_integrate(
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
     AND page_no IS NOT NULL;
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
    ocr_artifact_object_id=COALESCE(input_artifact_object,ocr_artifact_object_id),
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id;
  RETURN jsonb_build_object('integrated',true,'chunksWritten',written);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_ocr_chunk_texts(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_ocr_chunk_texts(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_integrate(uuid,uuid,jsonb,jsonb,text,uuid) TO lexon_app;
