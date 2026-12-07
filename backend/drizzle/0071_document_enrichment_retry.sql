-- F7.1 task 12 (design spec §4.5): user-facing OCR/preview retry
-- compositions. The 0069/0070 requeue definers are deliberately machine-only
-- (they require a NULL user context), while document_versions is FORCE RLS
-- user-scoped; therefore the owner/editor API route needs its own SECURITY
-- DEFINER user-binding lane. These functions mirror ops.document_retry's M1
-- discipline exactly: org membership is proved first, invisible documents
-- collapse to not_found, visible viewers are forbidden, and non-retryable
-- states surface a contract refusal without leaking which state blocked the
-- transition. State transition and outbox insert commit in the caller's
-- tenant transaction.

CREATE FUNCTION ops.document_ocr_user_requeue(
  input_org_id uuid, input_user_id uuid,
  input_document_id uuid, input_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  row_version app.document_versions%ROWTYPE;
  access text; generation integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_document_id IS NULL OR input_version_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id
    OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  IF access='none' THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  IF access NOT IN ('owner','editor') THEN
    RETURN jsonb_build_object('result','forbidden');
  END IF;
  SELECT * INTO row_version FROM app.document_versions
    WHERE org_id=context_org AND id=input_version_id
      AND document_id=input_document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  IF row_version.status IS DISTINCT FROM 'ready'
    OR row_version.ocr_state IS DISTINCT FROM 'failed' THEN
    RETURN jsonb_build_object('result','not_retryable');
  END IF;
  UPDATE app.document_versions
    SET ocr_state='queued', ocr_failure_reason=NULL,
        ocr_pages_done=0, updated_at=clock_timestamp()
   WHERE org_id=context_org AND id=input_version_id
  RETURNING COALESCE(ocr_attempts,0) INTO generation;
  RETURN jsonb_build_object(
    'result','requeued','versionId',input_version_id,'generation',generation);
END $$;
--> statement-breakpoint

CREATE FUNCTION ops.document_preview_user_requeue(
  input_org_id uuid, input_user_id uuid,
  input_document_id uuid, input_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  row_version app.document_versions%ROWTYPE;
  access text; generation integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_document_id IS NULL OR input_version_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id
    OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  IF access='none' THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  IF access NOT IN ('owner','editor') THEN
    RETURN jsonb_build_object('result','forbidden');
  END IF;
  SELECT * INTO row_version FROM app.document_versions
    WHERE org_id=context_org AND id=input_version_id
      AND document_id=input_document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  IF row_version.status IS DISTINCT FROM 'ready'
    OR row_version.preview_state IS DISTINCT FROM 'unavailable' THEN
    RETURN jsonb_build_object('result','not_retryable');
  END IF;
  UPDATE app.document_versions
    SET preview_state='preparing', preview_failure_reason=NULL,
        preview_attempts=COALESCE(preview_attempts,0)+1,
        updated_at=clock_timestamp()
   WHERE org_id=context_org AND id=input_version_id
  RETURNING preview_attempts INTO generation;
  RETURN jsonb_build_object(
    'result','requeued','versionId',input_version_id,'generation',generation);
END $$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION ops.document_ocr_user_requeue(uuid,uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_preview_user_requeue(uuid,uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_ocr_user_requeue(uuid,uuid,uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_preview_user_requeue(uuid,uuid,uuid,uuid) TO lexon_app;
