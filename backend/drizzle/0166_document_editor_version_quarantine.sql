-- F14 task 6: editor saves are user-controlled original bytes and therefore
-- enter the same scan/validate/activate pipeline as uploads. Unlike upload
-- sessions they have no session-file row, so the version carries a temporary
-- quarantine reference until activation. The key is operator-internal only
-- and is cleared when activation is recorded.
ALTER TABLE app.document_versions ADD COLUMN editor_quarantine_object_key text NULL;
CREATE UNIQUE INDEX document_versions_editor_quarantine_key
  ON app.document_versions(editor_quarantine_object_key)
  WHERE editor_quarantine_object_key IS NOT NULL;
--> statement-breakpoint
ALTER FUNCTION ops.document_processing_quarantine_key(uuid,uuid,uuid) RENAME TO document_processing_quarantine_key_pre_0166;
CREATE FUNCTION ops.document_processing_quarantine_key(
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
  SELECT f.quarantine_object_key INTO found_key
   FROM app.document_upload_session_files f
   WHERE f.org_id=input_org_id AND f.resulting_version_id=input_document_version_id
   LIMIT 1;
  IF found_key IS NULL THEN
    SELECT v.editor_quarantine_object_key INTO found_key
     FROM app.document_versions v
     WHERE v.org_id=input_org_id AND v.id=input_document_version_id
       AND v.processing_claim_token=input_claim_token;
  END IF;
  IF found_key IS NULL THEN RETURN jsonb_build_object('found',false); END IF;
  RETURN jsonb_build_object('found',true,'quarantineKey',found_key);
END $$;
REVOKE ALL ON FUNCTION ops.document_processing_quarantine_key(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.document_processing_quarantine_key(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
ALTER FUNCTION ops.document_processing_record_activation(uuid,uuid,uuid,text) RENAME TO document_processing_record_activation_pre_0166;
CREATE FUNCTION ops.document_processing_record_activation(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_object_key text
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
    OR input_object_key IS NULL OR length(input_object_key) > 1024 THEN
    RETURN jsonb_build_object('recorded',false); END IF;
  UPDATE app.document_versions SET
    object_key=input_object_key,
    editor_quarantine_object_key=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND object_key IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('recorded',false); END IF;
  RETURN jsonb_build_object('recorded',true);
END $$;
REVOKE ALL ON FUNCTION ops.document_processing_record_activation(uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.document_processing_record_activation(uuid,uuid,uuid,text) TO lexon_app;
