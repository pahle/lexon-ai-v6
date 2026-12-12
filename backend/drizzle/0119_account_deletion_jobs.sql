CREATE TABLE app.account_deletion_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX account_deletion_one_active
  ON app.account_deletion_jobs(user_id)
  WHERE status IN ('queued','running');
CREATE INDEX account_deletion_status_created
  ON app.account_deletion_jobs(status,created_at,id)
  WHERE status IN ('queued','running');
ALTER TABLE app.account_deletion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.account_deletion_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY account_deletion_owner_select ON app.account_deletion_jobs
  FOR SELECT TO lexon_app
  USING (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY account_deletion_owner_insert ON app.account_deletion_jobs
  FOR INSERT TO lexon_app
  WITH CHECK (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY account_deletion_service ON app.account_deletion_jobs
  FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.account_deletion_jobs TO lexon_app;
REVOKE UPDATE,DELETE,TRUNCATE ON app.account_deletion_jobs FROM lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_request(p_job uuid,p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  INSERT INTO app.account_deletion_jobs(id,user_id) VALUES(p_job,p_user);
  DELETE FROM auth.session WHERE user_id=p_user;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_request(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_request(uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_revoke_sessions(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  DELETE FROM auth.session WHERE user_id=p_user;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_revoke_sessions(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_revoke_sessions(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_claim_next(p_now timestamptz)
RETURNS TABLE(id uuid,user_id uuid,status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
DECLARE job app.account_deletion_jobs%ROWTYPE;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT jobs.* INTO job FROM app.account_deletion_jobs jobs
   WHERE jobs.status IN ('queued','running')
   ORDER BY jobs.created_at,jobs.id LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE app.account_deletion_jobs
    SET status='running',started_at=coalesce(started_at,p_now)
   WHERE account_deletion_jobs.id=job.id;
  RETURN QUERY SELECT job.id,job.user_id,'running'::text;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_claim_next(timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_claim_next(timestamptz) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_set_error(p_job uuid,p_error_code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  UPDATE app.account_deletion_jobs SET error_code=p_error_code
   WHERE id=p_job AND status='running';
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_set_error(uuid,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_set_error(uuid,text) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.lifecycle_chat_delete_service(
  p_org uuid,p_chat uuid,p_actor uuid,p_now timestamptz,p_queue_prefix text,p_basis text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  chat app.chats%ROWTYPE;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'chat lifecycle deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT * INTO chat FROM app.chats
   WHERE org_id=p_org AND id=p_chat AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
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
    VALUES(p_org,'chat',chat.id,p_basis,p_actor,
      p_basis||':chat:'||chat.id::text,'running',p_now)
    ON CONFLICT (org_id,idempotency_key) DO NOTHING;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
    VALUES(p_org,gen_random_uuid(),2,'chat',chat.id,'[]'::jsonb,'[]'::jsonb,
      stream_keys,cache_keys,p_actor,p_basis,p_now);
  UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
    WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
      AND r.status IN ('queued','running','awaiting_approval')
      AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
        AND cr.chat_id=chat.id AND cr.run_id=r.id AND cr.kind='answer');
  INSERT INTO ops.outbox(id,type,org_id,user_id,payload)
    VALUES(gen_random_uuid(),'chat.cleanup.v1',p_org,chat.owner_user_id,
      jsonb_build_object('chatId',chat.id,'phase','grace'));
END $$;
REVOKE ALL ON FUNCTION ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_begin(
  p_user uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  personal_org uuid;
  user_email text;
  chat app.chats%ROWTYPE;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT email INTO user_email FROM auth."user" WHERE id=p_user FOR UPDATE;
  IF user_email IS NULL THEN RAISE EXCEPTION 'account missing' USING ERRCODE='22023'; END IF;
  IF EXISTS (
    SELECT 1 FROM auth.member m
    JOIN auth.organization o ON o.id=m.organization_id
    WHERE m.user_id=p_user AND m.role='owner' AND o.kind='team' AND o.state='active'
      AND NOT EXISTS (SELECT 1 FROM auth.member other WHERE other.organization_id=m.organization_id
        AND other.role='owner' AND other.user_id<>p_user)
  ) THEN
    RAISE EXCEPTION 'sole team owner' USING ERRCODE='SLO01';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  IF personal_org IS NULL THEN RAISE EXCEPTION 'personal organization missing' USING ERRCODE='22023'; END IF;

  -- Personal workspace content uses the same organization resource fanout.
  PERFORM ops.organization_deletion_initialize(personal_org,p_user,p_now,p_queue_prefix);

  -- Standalone chats remain owner-private even when created inside a team;
  -- they are personal cross-organization resources and therefore use the
  -- account-delete lane. Project-bound chats are organization work and are
  -- preserved through survivor reassignment in finalize.
  FOR chat IN SELECT * FROM app.chats
    WHERE owner_user_id=p_user AND project_id IS NULL AND org_id<>personal_org
      AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    PERFORM ops.lifecycle_chat_delete_service(chat.org_id,chat.id,p_user,p_now,p_queue_prefix,'account_delete');
  END LOOP;

  -- Strictly personal row-only resources are deleted immediately. Organization
  -- workflows, matter memory, library documents, projects, and project-bound
  -- chats deliberately survive as organization work.
  DELETE FROM app.memory_items WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.memory_settings WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.quick_actions WHERE user_id=p_user;
  DELETE FROM app.workflow_shares WHERE user_id=p_user;
  DELETE FROM app.workflow_shares ws USING app.workflows w
   WHERE ws.org_id=w.org_id AND ws.workflow_id=w.id
     AND w.scope='personal' AND w.created_by=p_user;
  DELETE FROM app.workflows WHERE scope='personal' AND created_by=p_user;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_finalize(
  p_job uuid,p_user uuid,p_now timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  personal_org uuid;
  user_email text;
  membership record;
  survivor uuid;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT email INTO user_email FROM auth."user" WHERE id=p_user FOR UPDATE;
  IF user_email IS NULL THEN RAISE EXCEPTION 'account missing' USING ERRCODE='22023'; END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  IF personal_org IS NULL THEN RAISE EXCEPTION 'personal organization missing' USING ERRCODE='22023'; END IF;

  -- Every account-delete chat fanout must reach the terminal complete phase
  -- before identity rows are erased. Chat workers hard-delete content rows in
  -- purge_db and use the complete phase as proof Valkey/permit cleanup is done.
  IF EXISTS (
    SELECT 1 FROM app.lifecycle_deletion_work lw
    JOIN app.chat_deletion_work cw ON cw.org_id=lw.org_id AND cw.chat_id=lw.resource_id
    WHERE lw.basis='account_delete' AND lw.resource_type='chat'
      AND lw.actor_user_id=p_user AND cw.phase<>'complete'
  ) THEN
    RETURN false;
  END IF;
  UPDATE app.lifecycle_deletion_work SET status='completed',completed_at=p_now
   WHERE basis='account_delete' AND actor_user_id=p_user AND status='running';

  IF NOT ops.organization_deletion_cleanup(personal_org) THEN RETURN false; END IF;
  IF NOT ops.organization_deletion_destroy_key(personal_org) THEN
    RAISE EXCEPTION 'account personal key destruction unverified' USING ERRCODE='KEY01';
  END IF;

  -- Departure-preserving survivor mapping: project-bound chats, their runs,
  -- approval decisions, and org deletion operator rows remain organization
  -- work. The survivor is the first remaining owner, then admin, then member
  -- in each organization. Strictly personal standalone chats have already
  -- entered the deletion lane above and never receive a survivor.
  FOR membership IN SELECT DISTINCT organization_id FROM auth.member WHERE user_id=p_user LOOP
    SELECT m.user_id INTO survivor FROM auth.member m
     WHERE m.organization_id=membership.organization_id AND m.user_id<>p_user
     ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,m.created_at,m.user_id
     LIMIT 1;
    IF survivor IS NOT NULL THEN
      UPDATE app.chats SET owner_user_id=survivor,updated_at=p_now
       WHERE org_id=membership.organization_id AND owner_user_id=p_user AND project_id IS NOT NULL;
      UPDATE app.ai_runs SET initiating_user_id=survivor,updated_at=p_now
       WHERE org_id=membership.organization_id AND initiating_user_id=p_user;
      UPDATE app.ai_operations SET decision_by_user_id=survivor
       WHERE org_id=membership.organization_id AND decision_by_user_id=p_user;
      UPDATE app.organization_deletion_jobs SET requested_by_user_id=survivor
       WHERE org_id=membership.organization_id AND requested_by_user_id=p_user;
    END IF;
  END LOOP;

  DELETE FROM auth.lexon_account_invitation WHERE invited_by=p_user OR accepted_user_id=p_user;
  PERFORM set_config('ops.account_deletion','on',true);
  DELETE FROM auth.member WHERE organization_id=personal_org AND user_id=p_user;
  DELETE FROM auth.organization WHERE id=personal_org;
  DELETE FROM auth.member WHERE user_id=p_user;
  DELETE FROM auth.verification WHERE identifier=user_email;
  DELETE FROM auth."user" WHERE id=p_user;

  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
    VALUES(personal_org,p_job,2,'account',p_user,'[]'::jsonb,'[]'::jsonb,
      '[]'::jsonb,'[]'::jsonb,p_user,'account_delete',p_now);
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,metadata)
    VALUES(gen_random_uuid(),1,'account.deletion_completed.v1',p_now,'success',
      jsonb_build_object('deletionJobId',p_job));
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,metadata)
    VALUES(gen_random_uuid(),1,'deletion.completed.v1',p_now,'success',
      jsonb_build_object('deletionJobId',p_job));
  UPDATE app.account_deletion_jobs
    SET status='completed',completed_at=p_now,error_code=NULL
   WHERE id=p_job AND user_id=p_user AND status='running';
  IF NOT FOUND THEN RAISE EXCEPTION 'account deletion completion missing' USING ERRCODE='22023'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_finalize(uuid,uuid,timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_finalize(uuid,uuid,timestamptz) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION IF EXISTS ops.account_deletion_execute(uuid,uuid,timestamptz,text);
