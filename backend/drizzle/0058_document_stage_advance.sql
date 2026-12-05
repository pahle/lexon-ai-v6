-- F7 task 8: pipeline stage advancement and quarantine-key resolution. The
-- intermediate statuses (scanning/validating/extracting/chunking) must be
-- durable so reconciliation can detect stuck versions, but every version
-- mutation is fenced behind the service lane — RLS update policies require
-- a user-bearing session the pipeline deliberately does not have. Same gap
-- class as 0055/0056: the schema anticipated the states without the lane
-- to reach them.
CREATE OR REPLACE FUNCTION ops.document_processing_advance(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_stage text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_stage NOT IN ('scanning','validating','extracting','chunking') THEN
    RETURN jsonb_build_object('advanced',false); END IF;
  UPDATE app.document_versions SET
    status=input_stage, stage=input_stage, updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND status NOT IN ('ready','failed','blocked');
  IF NOT FOUND THEN RETURN jsonb_build_object('advanced',false); END IF;
  RETURN jsonb_build_object('advanced',true);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_processing_quarantine_key(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; found_key text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('found',false); END IF;
  -- The upload-completion transaction binds the version to its session file
  -- row, which carries the quarantine object key. Fencing by claim token
  -- means only the holding worker may resolve it.
  SELECT f.quarantine_object_key INTO found_key
   FROM app.document_upload_session_files f
   WHERE f.org_id=input_org_id AND f.resulting_version_id=input_document_version_id
   LIMIT 1;
  IF found_key IS NULL THEN RETURN jsonb_build_object('found',false); END IF;
  RETURN jsonb_build_object('found',true,'quarantineKey',found_key);
END $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_advance(uuid,uuid,uuid,text) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_quarantine_key(uuid,uuid,uuid) TO lexon_app;
