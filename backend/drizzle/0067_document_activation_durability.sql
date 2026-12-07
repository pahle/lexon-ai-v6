-- F7.1 task 7: activation durability. activateDocument returns the active
-- object key in memory and the key was previously persisted only at terminal
-- pipeline completion — but quarantine is deleted during activation, so any
-- post-activation failure (conversion kill timeout, extraction crash) left
-- retries without object_key and the active object orphaned at an
-- unrecoverable random key. The retry path re-entering at converting/
-- extracting then threw 'Active object missing' instead of resuming. This
-- definer persists the key at activation time, claim-token-guarded, inside
-- the pipeline's SECURITY DEFINER pattern: document_versions is FORCE RLS
-- with a user-scoped policy, so machine-context writes must not bypass it
-- through plain client statements.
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
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND object_key IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('recorded',false); END IF;
  RETURN jsonb_build_object('recorded',true);
END $$;
