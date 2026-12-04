-- F7 task 13: pipeline audit events. document_processing_complete/fail run
-- in the machine context (org set, user null) where RLS hides document rows
-- from plain service reads — the emission therefore lives inside the
-- definers themselves, atomic with the state transition and bypassing RLS
-- lawfully through SECURITY DEFINER. Admission trigger validation still
-- applies: ids and reason codes only, never names, keys, or parser output.
-- DROP + CREATE rather than editing 0053 in place — that migration is
-- merged; the exact grants are restored below.
DROP FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text);
--> statement-breakpoint
DROP FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text);
--> statement-breakpoint
CREATE FUNCTION ops.document_processing_complete(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_status text, input_object_key text, input_page_count integer,
  input_low_text_pages jsonb, input_language text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; owner_document uuid;
  owner_project uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_status NOT IN ('ready','blocked') THEN
    RETURN jsonb_build_object('completed',false); END IF;
  UPDATE app.document_versions SET
    status=input_status,
    object_key=COALESCE(input_object_key,object_key),
    page_count=COALESCE(input_page_count,page_count),
    low_text_pages=COALESCE(input_low_text_pages,low_text_pages),
    language=COALESCE(input_language,language),
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
   RETURNING document_id INTO owner_document;
  IF NOT FOUND THEN RETURN jsonb_build_object('completed',false); END IF;
  -- Highest ready version becomes current in the same transaction, so a
  -- version is never promoted before its chunks exist (chunks are written
  -- first through document_chunks_replace inside the claim).
  UPDATE app.documents d SET current_version_id=(
    SELECT v.id FROM app.document_versions v
     WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
     ORDER BY v.version_number DESC LIMIT 1), updated_at=clock_timestamp()
   WHERE d.org_id=input_org_id AND d.id=owner_document
   RETURNING d.project_id INTO owner_project;
  -- Terminal blocked is a malware outcome: blocked is never reachable from
  -- any other stage, so the audit reason is fixed here rather than trusted
  -- to the caller. Machine-driven: actor_user_id stays NULL by design.
  IF input_status='blocked' THEN
    INSERT INTO ops.audit_events
      (event_id,version,type,occurred_at,outcome,org_id,metadata)
    VALUES
      (gen_random_uuid(),1,'document.blocked.v1',clock_timestamp(),'failure',input_org_id,
       jsonb_build_object('projectId',owner_project,'documentId',owner_document,
         'documentVersionId',input_document_version_id,'reason','malware_detected'));
  END IF;
  RETURN jsonb_build_object('completed',true);
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.document_processing_fail(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_stage text, input_reason_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner_document uuid; owner_project uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('failed',false); END IF;
  UPDATE app.document_versions SET
    status='failed',
    stage=input_stage,
    reason_code=input_reason_code,
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
   RETURNING document_id INTO owner_document;
  IF NOT FOUND THEN RETURN jsonb_build_object('failed',false); END IF;
  SELECT project_id INTO owner_project FROM app.documents
   WHERE org_id=input_org_id AND id=owner_document;
  INSERT INTO ops.audit_events
    (event_id,version,type,occurred_at,outcome,org_id,metadata)
  VALUES
    (gen_random_uuid(),1,'document.processing_failed.v1',clock_timestamp(),'failure',input_org_id,
     jsonb_build_object('projectId',owner_project,'documentId',owner_document,
       'documentVersionId',input_document_version_id,'reason',input_reason_code));
  RETURN jsonb_build_object('failed',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) FROM PUBLIC,lexon_auth;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) FROM PUBLIC,lexon_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) TO lexon_app;
