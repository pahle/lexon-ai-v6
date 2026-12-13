ALTER TABLE auth.organization DROP CONSTRAINT organization_state_valid;
ALTER TABLE auth.organization
  ADD CONSTRAINT organization_state_valid CHECK (state IN ('active','provisioning','deleting','deleted'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auth.lexon_check_team(org_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth,pg_temp AS $$
DECLARE organization_state text;
BEGIN
  SELECT state INTO organization_state FROM auth.organization WHERE id=org_id AND kind='team';
  IF NOT FOUND THEN RETURN; END IF;
  IF organization_state='active' THEN
    IF NOT EXISTS(SELECT 1 FROM auth.member WHERE organization_id=org_id AND role='owner') THEN
      RAISE EXCEPTION 'Active team requires an owner' USING ERRCODE='23514',CONSTRAINT='lexon_team_owner';
    END IF;
  ELSIF organization_state='provisioning' THEN
    IF EXISTS(SELECT 1 FROM auth.member WHERE organization_id=org_id)
      OR (SELECT count(*) FROM auth.invitation WHERE organization_id=org_id AND purpose='first_owner' AND replaced_by_invitation_id IS NULL)<>1
      OR EXISTS(SELECT 1 FROM auth.invitation WHERE organization_id=org_id AND purpose='first_owner' AND replaced_by_invitation_id IS NULL AND status NOT IN ('pending','rejected')) THEN
      RAISE EXCEPTION 'Invalid provisioning organization' USING ERRCODE='23514',CONSTRAINT='lexon_team_provisioning';
    END IF;
  ELSIF organization_state='deleted' THEN
    IF EXISTS(SELECT 1 FROM auth.member WHERE organization_id=org_id)
      OR EXISTS(SELECT 1 FROM auth.invitation WHERE organization_id=org_id) THEN
      RAISE EXCEPTION 'Deleted organization cannot retain members or invitations' USING ERRCODE='23514',CONSTRAINT='lexon_team_deleted';
    END IF;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.lexon_org_member(input_org_id uuid, input_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  IF context_org IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS NULL THEN RETURN false; END IF;
  RETURN EXISTS(SELECT 1 FROM auth.member m
    JOIN auth.organization o ON o.id=m.organization_id
    WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
      AND o.state='active');
END $$;
REVOKE ALL ON FUNCTION ops.lexon_org_member(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_org_member(uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_claim_next(p_now timestamptz)
RETURNS TABLE(id uuid,org_id uuid,requested_by_user_id uuid,status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE job app.organization_deletion_jobs%ROWTYPE;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT jobs.* INTO job FROM app.organization_deletion_jobs jobs
   WHERE jobs.status IN ('queued','running')
   ORDER BY jobs.created_at,jobs.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE app.organization_deletion_jobs
    SET status='running',started_at=coalesce(started_at,p_now)
   WHERE organization_deletion_jobs.id=job.id;
  UPDATE auth.organization SET state='deleting'
   WHERE organization.id=job.org_id AND kind='team' AND state='active';
  RETURN QUERY SELECT job.id,job.org_id,job.requested_by_user_id,'running'::text;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_claim_next(timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_claim_next(timestamptz) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_initialize(
  p_org uuid,p_actor uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  doc app.documents%ROWTYPE;
  chat app.chats%ROWTYPE;
  workflow app.workflows%ROWTYPE;
  keys jsonb;
  version_ids jsonb;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF p_org IS NULL OR p_actor IS NULL OR p_now IS NULL THEN
    RAISE EXCEPTION 'invalid organization deletion input' USING ERRCODE='22023';
  END IF;
  -- Manual organization deletion is still deletion: a live legal hold wins
  -- fail-closed before any fanout mutation. Lifting/overriding the hold makes
  -- the running job retryable because initialization is idempotent.
  IF EXISTS (SELECT 1 FROM app.legal_holds WHERE org_id=p_org AND lifted_at IS NULL) THEN
    RAISE EXCEPTION 'legal hold active' USING ERRCODE='LGLH1';
  END IF;

  FOR doc IN SELECT * FROM app.documents
    WHERE org_id=p_org AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    keys:=ops.document_deletion_object_keys(p_org,doc.id);
    version_ids:=ops.document_deletion_version_ids(p_org,doc.id);
    INSERT INTO app.document_deletion_work(org_id,document_id,object_keys)
      VALUES(p_org,doc.id,keys) ON CONFLICT (org_id,document_id) DO NOTHING;
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'document',doc.id,'organization_delete',p_actor,
        'organization_delete:document:'||doc.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    UPDATE app.documents SET deleted_at=p_now,updated_at=p_now
      WHERE org_id=p_org AND id=doc.id;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'document',doc.id,doc.id,version_ids,keys,
        '[]'::jsonb,'[]'::jsonb,p_actor,'organization_delete',p_now);
    INSERT INTO ops.outbox(id,type,org_id,user_id,payload,queue_name)
      VALUES(gen_random_uuid(),'document.cleanup.v1',p_org,doc.uploaded_by_user_id,
        jsonb_build_object('documentId',doc.id),'document');
  END LOOP;

  FOR chat IN SELECT * FROM app.chats
    WHERE org_id=p_org AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO run_ids
      FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=chat.id;
    SELECT COALESCE(jsonb_agg(p_queue_prefix||':{run-streams}:'||id::text||':events'),'[]'::jsonb)
      INTO stream_keys FROM unnest(run_ids) AS ids(id);
    SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) INTO cache_keys FROM (
      SELECT p_queue_prefix||':{run-streams}:'||id::text||':guard' AS key FROM unnest(run_ids) AS ids(id)
      UNION ALL SELECT p_queue_prefix||':{run-streams}:'||id::text||':generation' FROM unnest(run_ids) AS ids(id)
    ) all_keys;
    UPDATE app.chats SET deleted_at=p_now,updated_at=p_now
      WHERE org_id=p_org AND id=chat.id;
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES(p_org,chat.owner_user_id,chat.id,'grace',run_ids,'[]'::jsonb,p_now)
      ON CONFLICT (org_id,chat_id) DO NOTHING;
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'chat',chat.id,'organization_delete',p_actor,
        'organization_delete:chat:'||chat.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'chat',chat.id,'[]'::jsonb,'[]'::jsonb,
        stream_keys,cache_keys,p_actor,'organization_delete',p_now);
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
      WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
          AND cr.chat_id=chat.id AND cr.run_id=r.id AND cr.kind='answer');
    INSERT INTO ops.outbox(id,type,org_id,user_id,payload)
      VALUES(gen_random_uuid(),'chat.cleanup.v1',p_org,chat.owner_user_id,
        jsonb_build_object('chatId',chat.id,'phase','grace'));
  END LOOP;

  FOR workflow IN SELECT * FROM app.workflows WHERE org_id=p_org ORDER BY id FOR UPDATE
  LOOP
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'workflow',workflow.id,'organization_delete',p_actor,
        'organization_delete:workflow:'||workflow.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'workflow',workflow.id,'[]'::jsonb,'[]'::jsonb,
        '[]'::jsonb,'[]'::jsonb,p_actor,'organization_delete',p_now);
    DELETE FROM app.workflow_shares WHERE org_id=p_org AND workflow_id=workflow.id;
    DELETE FROM app.workflows WHERE org_id=p_org AND id=workflow.id;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_initialize(uuid,uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_initialize(uuid,uuid,timestamptz,text) TO lexon_app;
