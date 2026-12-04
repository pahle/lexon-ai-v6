-- F7 task 10: manual retry of failed document versions. document_versions
-- carries no app-lane UPDATE policy at all (0053 grants select/insert only),
-- so the retry transition — like every processing mutation — goes through a
-- SECURITY DEFINER that validates the tenant binding and the owner/editor
-- discipline internally. The definer re-enters the version AT its failed
-- stage with a fresh manual-attempt budget; blocked versions can never be
-- retried, and non-failed versions report not_retryable so the service can
-- answer 409 without collapsing — the state is already visible to the
--  caller through the versions list, so nothing leaks.
CREATE FUNCTION ops.document_retry(input_org_id uuid,input_user_id uuid,input_document_id uuid,input_version_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  row_version app.document_versions%ROWTYPE;
  target uuid;
  access text;
  resume_stage text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_document_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  -- M1: invisible collapses; visible-without-right is forbidden.
  IF access='none' THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  IF access NOT IN ('owner','editor') THEN
    RETURN jsonb_build_object('result','forbidden');
  END IF;
  target:=COALESCE(input_version_id,locked_document.current_version_id);
  IF target IS NULL THEN RETURN jsonb_build_object('result','not_found'); END IF;
  SELECT * INTO row_version FROM app.document_versions
    WHERE org_id=context_org AND id=target AND document_id=input_document_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  -- Blocked can never be retried, and neither can anything that has not
  -- failed — both surface as not_retryable; the anti-goal is the transition
  -- never happening, not the status code shape.
  IF row_version.status IS DISTINCT FROM 'failed' THEN
    RETURN jsonb_build_object('result','not_retryable');
  END IF;
  -- Resume at the failed stage; a missing stage means failure before any
  -- stage was entered, so scanning is the honest restart point.
  resume_stage:=COALESCE(row_version.stage,'scanning');
  IF resume_stage NOT IN ('scanning','validating','extracting','chunking') THEN
    resume_stage:='scanning';
  END IF;
  UPDATE app.document_versions SET
    status=resume_stage,
    stage=NULL,
    reason_code=NULL,
    processing_attempts=0,
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
    WHERE org_id=context_org AND id=target;
  RETURN jsonb_build_object('result','retried','versionId',target);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_retry(uuid,uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_retry(uuid,uuid,uuid,uuid) TO lexon_app;
