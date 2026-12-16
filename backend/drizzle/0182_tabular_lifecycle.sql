-- F13 task 14: tabular reviews join the coordinated lifecycle lane. The
-- deleting transaction captures export object keys and review stream keys
-- before relational rows tombstone/cascade away; the service-lane cleaner
-- then converges bytes/keys and marks exactly one work row complete.

-- Share rows may expose only the minimum member identity needed by the
-- owner-facing share list. auth.user is not granted to lexon_app, so this
-- owner-only definer is the narrow read boundary for email/display name.
CREATE FUNCTION ops.lexon_tabular_review_share_list(input_org_id uuid, input_review_id uuid)
RETURNS TABLE(user_id uuid,email text,name text,role text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR ops.lexon_tabular_review_access(input_org_id,input_review_id,context_user)<>'owner' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.user_id,u.email,u.name,s.role,s.created_at
    FROM app.tabular_review_shares s JOIN auth."user" u ON u.id=s.user_id
    WHERE s.org_id=input_org_id AND s.review_id=input_review_id
    ORDER BY s.created_at,s.user_id;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_tabular_review_share_list(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_tabular_review_share_list(uuid,uuid) TO lexon_app;
--> statement-breakpoint

ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_resource_type_check;
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger
  ADD CONSTRAINT deletion_ledger_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts','skill','tabular_review'));
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_cause_check;
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger
  ADD CONSTRAINT deletion_ledger_cause_check CHECK (cause IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete','review_delete'));
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_resource_type_check;
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work
  ADD CONSTRAINT lifecycle_deletion_work_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts','skill','tabular_review'));
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_basis_check;
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work
  ADD CONSTRAINT lifecycle_deletion_work_basis_check CHECK (basis IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete','review_delete'));
--> statement-breakpoint
ALTER TABLE app.legal_holds DROP CONSTRAINT IF EXISTS legal_holds_resource_type_check;
--> statement-breakpoint
ALTER TABLE app.legal_holds
  ADD CONSTRAINT legal_holds_resource_type_check CHECK (resource_type IN ('project','document','tabular_review'));
--> statement-breakpoint
ALTER TABLE app.retention_warning_items DROP CONSTRAINT IF EXISTS retention_warning_items_resource_type_check;
--> statement-breakpoint
ALTER TABLE app.retention_warning_items
  ADD CONSTRAINT retention_warning_items_resource_type_check CHECK (resource_type IN ('chat','document','ai_run_artifacts','tabular_review'));
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.lifecycle_ledger_append_v2(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis text,p_object_keys jsonb,p_stream_keys jsonb,p_cache_keys jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $$
DECLARE ledger_id uuid := gen_random_uuid();
BEGIN
  IF p_org IS NULL OR p_resource_id IS NULL
    OR p_resource_type NOT IN ('chat','workflow','project','account','organization','ai_run_artifacts','document','skill','tabular_review')
    OR p_basis NOT IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete','review_delete') THEN
    RETURN NULL;
  END IF;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
    VALUES (p_org,ledger_id,2,p_resource_type,p_resource_id,'[]'::jsonb,coalesce(p_object_keys,'[]'::jsonb),coalesce(p_stream_keys,'[]'::jsonb),coalesce(p_cache_keys,'[]'::jsonb),p_actor,p_basis);
  RETURN ledger_id;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.lifecycle_assert_no_legal_hold(p_org uuid,p_resource_type text,p_resource_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF p_resource_type='document' AND EXISTS (
    SELECT 1 FROM app.legal_holds h
    WHERE h.org_id=p_org AND h.lifted_at IS NULL
      AND ((h.resource_type='document' AND h.resource_id=p_resource_id)
        OR (h.resource_type='project' AND h.resource_id=(SELECT d.project_id FROM app.documents d WHERE d.org_id=p_org AND d.id=p_resource_id)))
  ) THEN
    RAISE EXCEPTION 'legal_hold_active' USING ERRCODE='LGLH1';
  END IF;
  IF p_resource_type='project' AND EXISTS (
    SELECT 1 FROM app.legal_holds h
    WHERE h.org_id=p_org AND h.lifted_at IS NULL
      AND ((h.resource_type='project' AND h.resource_id=p_resource_id)
        OR (h.resource_type='document' AND h.resource_id IN (SELECT d.id FROM app.documents d WHERE d.org_id=p_org AND d.project_id=p_resource_id))
        OR (h.resource_type='tabular_review' AND h.resource_id IN (SELECT r.id FROM app.tabular_reviews r WHERE r.org_id=p_org AND r.matter_id=p_resource_id)))
  ) THEN
    RAISE EXCEPTION 'legal_hold_active' USING ERRCODE='LGLH1';
  END IF;
  IF p_resource_type='tabular_review' AND EXISTS (
    SELECT 1 FROM app.legal_holds h
    WHERE h.org_id=p_org AND h.lifted_at IS NULL
      AND ((h.resource_type='tabular_review' AND h.resource_id=p_resource_id)
        OR (h.resource_type='project' AND h.resource_id=(SELECT r.matter_id FROM app.tabular_reviews r WHERE r.org_id=p_org AND r.id=p_resource_id)))
  ) THEN
    RAISE EXCEPTION 'legal_hold_active' USING ERRCODE='LGLH1';
  END IF;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.lexon_legal_hold_manage(p_org uuid,p_user uuid,p_resource_type text,p_resource_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  IF p_org IS NULL OR p_user IS NULL OR p_resource_id IS NULL THEN RETURN false; END IF;
  IF ops.lexon_org_owner_admin(p_org,p_user) THEN RETURN true; END IF;
  IF p_resource_type='project' THEN
    RETURN EXISTS (SELECT 1 FROM app.projects p WHERE p.org_id=p_org AND p.id=p_resource_id AND p.owner_user_id=p_user);
  END IF;
  IF p_resource_type='document' THEN
    RETURN EXISTS (
      SELECT 1 FROM app.documents d JOIN app.projects p ON p.org_id=d.org_id AND p.id=d.project_id
      WHERE d.org_id=p_org AND d.id=p_resource_id AND p.owner_user_id=p_user
    );
  END IF;
  IF p_resource_type='tabular_review' THEN
    RETURN EXISTS (
      SELECT 1 FROM app.tabular_reviews r
      LEFT JOIN app.projects p ON p.org_id=r.org_id AND p.id=r.matter_id
      WHERE r.org_id=p_org AND r.id=p_resource_id
        AND (r.created_by_user_id=p_user OR p.owner_user_id=p_user)
    );
  END IF;
  RETURN false;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.legal_hold_set(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE hold_id uuid := gen_random_uuid();
BEGIN
  IF NOT ops.lexon_legal_hold_manage(p_org,p_actor,p_resource_type,p_resource_id) THEN RETURN NULL; END IF;
  IF p_resource_type='document' THEN
    PERFORM 1 FROM app.documents WHERE org_id=p_org AND id=p_resource_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF p_resource_type='project' THEN
    PERFORM 1 FROM app.projects WHERE org_id=p_org AND id=p_resource_id FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSIF p_resource_type='tabular_review' THEN
    PERFORM 1 FROM app.tabular_reviews WHERE org_id=p_org AND id=p_resource_id AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  ELSE
    RETURN NULL;
  END IF;
  INSERT INTO app.legal_holds (org_id,id,resource_type,resource_id,set_by_user_id,basis_note)
    VALUES (p_org,hold_id,p_resource_type,p_resource_id,p_actor,NULLIF(left(coalesce(p_basis_note,''),500),''))
    ON CONFLICT (org_id,resource_type,resource_id) WHERE lifted_at IS NULL DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN hold_id;
END $$;
--> statement-breakpoint

CREATE FUNCTION ops.tabular_review_activity_moment(p_org uuid,p_review uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
  SELECT GREATEST(
    review.updated_at,
    coalesce((SELECT max(col.updated_at) FROM app.tabular_columns col
      WHERE col.org_id=review.org_id AND col.review_id=review.id),review.updated_at),
    coalesce((SELECT max(row.updated_at) FROM app.tabular_rows row
      WHERE row.org_id=review.org_id AND row.review_id=review.id),review.updated_at),
    coalesce((SELECT max(cell.updated_at) FROM app.tabular_cells cell
      WHERE cell.org_id=review.org_id AND cell.review_id=review.id),review.updated_at),
    coalesce((SELECT max(run.created_at) FROM app.tabular_runs run
      WHERE run.org_id=review.org_id AND run.review_id=review.id),review.updated_at),
    coalesce((SELECT max(run.completed_at) FROM app.tabular_runs run
      WHERE run.org_id=review.org_id AND run.review_id=review.id),review.updated_at)
  )
  FROM app.tabular_reviews review
  WHERE review.org_id=p_org AND review.id=p_review;
$$;
REVOKE ALL ON FUNCTION ops.tabular_review_activity_moment(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint

CREATE FUNCTION ops.tabular_review_capture_deletion(
  p_org uuid,p_review uuid,p_actor uuid,p_basis text,p_queue_prefix text,p_include_stream boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  object_keys jsonb;
  stream_keys jsonb := '[]'::jsonb;
  work_id uuid;
BEGIN
  IF p_org IS NULL OR p_review IS NULL OR p_basis IS NULL
    OR p_basis NOT IN ('review_delete','document_delete','project_cascade','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention')
    OR p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid tabular deletion capture' USING ERRCODE='22023';
  END IF;
  PERFORM ops.lifecycle_assert_no_legal_hold(p_org,'tabular_review',p_review);
  SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) INTO object_keys
    FROM (
      SELECT e.object_key AS key
        FROM app.tabular_exports e
        WHERE e.org_id=p_org AND e.review_id=p_review AND e.object_key IS NOT NULL
      UNION
      SELECT 'active/'||e.org_id::text||'/tabular-exports/'||e.review_id::text||'/'||e.id::text
        FROM app.tabular_exports e
        WHERE e.org_id=p_org AND e.review_id=p_review
    ) captured_keys;
  IF p_include_stream THEN
    stream_keys := jsonb_build_array(p_queue_prefix||':tabular-review:'||p_review::text||':events');
  END IF;
  INSERT INTO app.lifecycle_deletion_work
    (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at,object_keys,stream_keys,cache_keys)
    VALUES(p_org,'tabular_review',p_review,p_basis,p_actor,
      p_basis||':tabular_review:'||p_review::text,'running',clock_timestamp(),object_keys,stream_keys,'[]'::jsonb)
    ON CONFLICT (org_id,idempotency_key) DO NOTHING
    RETURNING id INTO work_id;
  IF work_id IS NOT NULL THEN
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'tabular_review',p_review,'[]'::jsonb,object_keys,stream_keys,'[]'::jsonb,p_actor,p_basis,clock_timestamp());
  END IF;
END $$;
REVOKE ALL ON FUNCTION ops.tabular_review_capture_deletion(uuid,uuid,uuid,text,text,boolean) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.tabular_review_capture_deletion(uuid,uuid,uuid,text,text,boolean) TO lexon_app;
--> statement-breakpoint

CREATE FUNCTION ops.lexon_tabular_review_delete(input_org_id uuid,input_review_id uuid,input_queue_prefix text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_review_id IS NULL OR input_queue_prefix IS NULL
    OR input_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$'
    OR ops.lexon_tabular_review_access(input_org_id,input_review_id,context_user)<>'owner' THEN
    RETURN 'not_found';
  END IF;
  PERFORM 1 FROM app.tabular_reviews
    WHERE org_id=input_org_id AND id=input_review_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  PERFORM ops.lifecycle_assert_no_legal_hold(input_org_id,'tabular_review',input_review_id);
  PERFORM ops.tabular_review_capture_deletion(input_org_id,input_review_id,context_user,'review_delete',input_queue_prefix,true);
  DELETE FROM app.tabular_cells WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_runs WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_exports WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_review_chats WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_review_shares WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_columns WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_rows WHERE org_id=input_org_id AND review_id=input_review_id;
  DELETE FROM app.tabular_reviews WHERE org_id=input_org_id AND id=input_review_id;
  RETURN 'deleted';
END $$;
REVOKE ALL ON FUNCTION ops.lexon_tabular_review_delete(uuid,uuid,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_tabular_review_delete(uuid,uuid,text) TO lexon_app;
--> statement-breakpoint

CREATE FUNCTION ops.tabular_cleanup_pending()
RETURNS TABLE(org_id uuid,id uuid,resource_id uuid,object_keys jsonb,stream_keys jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'tabular cleanup requires service lane' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
    SELECT w.org_id,w.id,w.resource_id,w.object_keys,w.stream_keys
    FROM app.lifecycle_deletion_work w
    WHERE w.resource_type='tabular_review' AND w.status IN ('planned','running','failed')
    ORDER BY w.created_at,w.id;
END $$;
REVOKE ALL ON FUNCTION ops.tabular_cleanup_pending() FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.tabular_cleanup_pending() TO lexon_app;
--> statement-breakpoint

CREATE FUNCTION ops.tabular_cleanup_finish(p_org uuid,p_work uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
DECLARE
  v_review uuid;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'tabular cleanup requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT resource_id INTO v_review FROM app.lifecycle_deletion_work
    WHERE org_id=p_org AND id=p_work AND resource_type='tabular_review';
  IF v_review IS NULL THEN RETURN false; END IF;
  -- The caller invokes finish only after captured object bytes and stream keys
  -- are gone. Row removal is intentionally idempotent so a crashed cleaner can
  -- re-enter even when the work row already reached completed.
  DELETE FROM app.tabular_cells WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_runs WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_exports WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_review_chats WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_review_shares WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_columns WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_rows WHERE org_id=p_org AND review_id=v_review;
  DELETE FROM app.tabular_reviews WHERE org_id=p_org AND id=v_review;
  UPDATE app.lifecycle_deletion_work
    SET status='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp(),error_code=NULL
    WHERE org_id=p_org AND id=p_work AND resource_type='tabular_review' AND status<>'completed';
  RETURN EXISTS (
    SELECT 1 FROM app.lifecycle_deletion_work
    WHERE org_id=p_org AND id=p_work AND resource_type='tabular_review' AND status='completed'
  );
END $$;
REVOKE ALL ON FUNCTION ops.tabular_cleanup_finish(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.tabular_cleanup_finish(uuid,uuid) TO lexon_app;
--> statement-breakpoint

-- Legal-hold audit facts remain ids/counts-only; the wrapper admits the new
-- tabular_review resource type while every other event type continues down
-- the pre-existing validator chain unchanged.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0182;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[] := ARRAY['legalHoldId','resourceType','resourceId','action','basisNotePresent','basisNoteLength'];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR event->>'type' NOT IN ('legal_hold.set.v1','legal_hold.lifted.v1','legal_hold.override_lifted.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0182(event);
    RETURN;
  END IF;
  IF NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(event) LOOP
    IF NOT (field = ANY(ARRAY['version','eventId','type','occurredAt','outcome','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId','metadata'])) THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['eventId','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId'] LOOP
    IF event ? field AND (jsonb_typeof(event->field) IS DISTINCT FROM 'string'
      OR event->>field !~* uuid_re) THEN
      RAISE EXCEPTION 'Invalid audit identifier' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF jsonb_typeof(event->'occurredAt') IS DISTINCT FROM 'string'
    OR event->>'occurredAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?Z$' THEN
    RAISE EXCEPTION 'Invalid audit timestamp' USING ERRCODE = '23514';
  END IF;
  PERFORM (event->>'occurredAt')::timestamptz;
  valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
    AND jsonb_typeof(metadata->'legalHoldId')='string' AND metadata->>'legalHoldId' ~* uuid_re
    AND metadata->>'resourceType' IN ('project','document','tabular_review')
    AND jsonb_typeof(metadata->'resourceId')='string' AND metadata->>'resourceId' ~* uuid_re
    AND ((event->>'type'='legal_hold.set.v1' AND metadata->>'action'='set')
      OR (event->>'type'='legal_hold.lifted.v1' AND metadata->>'action'='lifted')
      OR (event->>'type'='legal_hold.override_lifted.v1' AND metadata->>'action'='override'))
    AND jsonb_typeof(metadata->'basisNotePresent')='boolean'
    AND jsonb_typeof(metadata->'basisNoteLength')='number'
    AND (metadata->>'basisNoteLength')::numeric BETWEEN 0 AND 500;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer,p_queue_prefix text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_project app.projects%ROWTYPE;
  chat_row app.chats%ROWTYPE;
  review_row app.tabular_reviews%ROWTYPE;
  chat_run_ids uuid[];
  chat_permit_refs jsonb;
  stream_keys jsonb;
  cache_keys jsonb;
  run_id uuid;
  chats jsonb := '[]'::jsonb;
  document_count integer := 0;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_project_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR input_grace_ms IS NULL OR input_grace_ms < 1
    OR p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$'
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
  SELECT * INTO locked_project FROM app.projects
    WHERE org_id=context_org AND id=input_project_id FOR UPDATE;
  IF NOT FOUND OR locked_project.owner_user_id IS DISTINCT FROM context_user THEN
    RETURN NULL;
  END IF;
  PERFORM ops.lifecycle_assert_no_legal_hold(context_org,'project',input_project_id);
  -- Document fanout: capture every version object key into deletion work
  -- rows BEFORE the project row delete cascades the document rows away —
  -- the sweeper converges bytes from the work rows afterwards. Tombstoning
  -- is unnecessary here because the cascade removes the rows wholesale.
  INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
  SELECT d.org_id, d.id, COALESCE(keys.keys, '[]'::jsonb)
  FROM app.documents d
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(key) AS keys FROM (
      SELECT v.object_key AS key FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.object_key IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/ocr-artifact/' || v.ocr_artifact_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.ocr_artifact_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/converted-pdf/' || v.converted_pdf_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.converted_pdf_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/preview-rendition/' || v.preview_rendition_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.preview_rendition_object_id IS NOT NULL
      UNION
      SELECT f.quarantine_object_key FROM app.document_upload_session_files f
      JOIN app.document_versions v
        ON v.org_id=f.org_id AND v.id=f.resulting_version_id
      WHERE v.org_id=d.org_id AND v.document_id=d.id
        AND f.quarantine_object_key IS NOT NULL
    ) all_keys
  ) keys ON true
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  GET DIAGNOSTICS document_count = ROW_COUNT;
  -- The ledger row is written in the same transaction and before the cascade
  -- delete. It intentionally preserves ids/object-key references after the
  -- document rows themselves are gone.
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
  SELECT d.org_id,gen_random_uuid(),1,'document',d.id,d.id,
    ops.document_deletion_version_ids(d.org_id,d.id),
    ops.document_deletion_object_keys(d.org_id,d.id),'[]'::jsonb,'[]'::jsonb,context_user,
    'project_cascade',clock_timestamp()
  FROM app.documents d
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  INSERT INTO app.lifecycle_deletion_work
    (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
  SELECT context_org,'document',d.id,'project_cascade',context_user,
    'project_cascade:document:'||d.id::text,'running',clock_timestamp()
  FROM app.documents d
  WHERE d.org_id=context_org AND d.project_id=input_project_id
  ON CONFLICT (org_id,idempotency_key) DO NOTHING;
  FOR chat_row IN
    SELECT * FROM app.chats
      WHERE org_id=context_org AND project_id=input_project_id AND deleted_at IS NULL
      ORDER BY id FOR UPDATE
  LOOP
    UPDATE app.chats SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE org_id=chat_row.org_id AND id=chat_row.id;
    SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO chat_run_ids
      FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id AND cr.chat_id=chat_row.id;
    SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
      INTO chat_run_ids,stream_keys,cache_keys
      FROM ops.lifecycle_run_key_inventory(chat_row.org_id,chat_run_ids,p_queue_prefix) inventory;
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'orgId',p.org_id,'runId',p.run_id,'sequence',p.sequence,
        'expectedVersion',p.expected_version,'stepId',p.step_id,
        'fence',p.fence,'slot',p.slot,'ownerToken',p.owner_token)
        ORDER BY p.run_id,p.sequence),'[]'::jsonb) INTO chat_permit_refs
      FROM app.ai_step_permit_references p
      WHERE p.org_id=chat_row.org_id AND p.user_id=chat_row.owner_user_id
        AND p.run_id=ANY(chat_run_ids);
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES (chat_row.org_id,chat_row.owner_user_id,chat_row.id,'grace',
        chat_run_ids,chat_permit_refs,clock_timestamp()+input_grace_ms*interval '1 millisecond');
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES (context_org,'chat',chat_row.id,'project_cascade',context_user,
        'project_cascade:chat:'||chat_row.id::text,'running',clock_timestamp())
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES (context_org,gen_random_uuid(),2,'chat',chat_row.id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,context_user,
        'project_cascade',clock_timestamp());
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=clock_timestamp()
      WHERE r.org_id=chat_row.org_id AND r.initiating_user_id=chat_row.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND (
          EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
            AND cr.chat_id=chat_row.id AND cr.run_id=r.id AND cr.kind='answer')
          OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
            AND cr.chat_id=chat_row.id AND cr.run_id=r.root_run_id AND cr.kind='answer')
        );
    FOREACH run_id IN ARRAY chat_run_ids LOOP
      PERFORM pg_notify('lexon_chat_deleted',run_id::text);
    END LOOP;
    chats:=chats || jsonb_build_object(
      'chatId',chat_row.id,'ownerUserId',chat_row.owner_user_id,'runIds',chat_run_ids);
  END LOOP;
  -- Tabular fanout captures export objects and review streams before the
  -- project cascade hard-deletes every review row. The cleaner owns byte and
  -- Valkey convergence afterwards; the relational cascade is intentional.
  FOR review_row IN
    SELECT * FROM app.tabular_reviews
      WHERE org_id=context_org AND matter_id=input_project_id AND deleted_at IS NULL
      ORDER BY id FOR UPDATE
  LOOP
    PERFORM ops.tabular_review_capture_deletion(context_org,review_row.id,context_user,
      'project_cascade',p_queue_prefix,true);
  END LOOP;
  DELETE FROM app.projects WHERE org_id=context_org AND id=input_project_id;
  RETURN jsonb_build_object('chatCount',jsonb_array_length(chats),'chats',chats,
    'documentCount',document_count);
END $$;
REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) TO lexon_app;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.organization_deletion_initialize(
  p_org uuid,p_actor uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  doc app.documents%ROWTYPE;
  chat app.chats%ROWTYPE;
  workflow app.workflows%ROWTYPE;
  review app.tabular_reviews%ROWTYPE;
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
    SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
      INTO run_ids,stream_keys,cache_keys
      FROM ops.lifecycle_run_key_inventory(p_org,run_ids,p_queue_prefix) inventory;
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
        AND (
          EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
            AND cr.chat_id=chat.id AND cr.run_id=r.id AND cr.kind='answer')
          OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
            AND cr.chat_id=chat.id AND cr.run_id=r.root_run_id AND cr.kind='answer')
        );
    INSERT INTO ops.outbox(id,type,org_id,user_id,payload)
      VALUES(gen_random_uuid(),'chat.cleanup.v1',p_org,chat.owner_user_id,
        jsonb_build_object('chatId',chat.id,'phase','grace'));
  END LOOP;

  FOR review IN SELECT * FROM app.tabular_reviews
    WHERE org_id=p_org AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    PERFORM ops.tabular_review_capture_deletion(p_org,review.id,p_actor,
      'organization_delete',p_queue_prefix,true);
    DELETE FROM app.tabular_cells WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_runs WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_exports WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_review_chats WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_review_shares WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_columns WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_rows WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_reviews WHERE org_id=p_org AND id=review.id;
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

--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.organization_deletion_cleanup(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM app.document_deletion_work WHERE org_id=p_org)
    OR EXISTS (SELECT 1 FROM app.chat_deletion_work WHERE org_id=p_org AND phase<>'complete')
    OR EXISTS (SELECT 1 FROM app.lifecycle_deletion_work WHERE org_id=p_org AND resource_type='tabular_review' AND status<>'completed') THEN
    RETURN false;
  END IF;

  -- Org-scoped rows converge child-to-parent. Audit events and the deletion
  -- ledger are deliberately excluded: they are append-only evidence and carry
  -- ids/metadata rather than content. organization_keys is also retained as a
  -- destroyed-key tombstone rather than a reusable secret row.
  DELETE FROM ops.outbox WHERE org_id=p_org;
  DELETE FROM app.usage_events WHERE org_id=p_org;
  DELETE FROM app.ai_operations WHERE org_id=p_org;
  DELETE FROM app.ai_attempts WHERE org_id=p_org;
  DELETE FROM app.ai_steps WHERE org_id=p_org;
  DELETE FROM app.ai_checkpoints WHERE org_id=p_org;
  DELETE FROM app.ai_step_permit_references WHERE org_id=p_org;
  DELETE FROM app.ai_runs WHERE org_id=p_org;

  DELETE FROM app.message_workflow_applications WHERE org_id=p_org;
  DELETE FROM app.message_citations WHERE org_id=p_org;
  DELETE FROM app.message_feedback WHERE org_id=p_org;
  DELETE FROM app.message_search_activity WHERE org_id=p_org;
  DELETE FROM app.chat_mutation_requests WHERE org_id=p_org;
  DELETE FROM app.chat_create_requests WHERE org_id=p_org;
  DELETE FROM app.chat_messages WHERE org_id=p_org;
  DELETE FROM app.chat_runs WHERE org_id=p_org;
  DELETE FROM app.chat_shares WHERE org_id=p_org;
  DELETE FROM app.chat_deleted_ids WHERE org_id=p_org;
  DELETE FROM app.chat_deletion_work WHERE org_id=p_org;
  DELETE FROM app.chats WHERE org_id=p_org;

  DELETE FROM app.tabular_cells WHERE org_id=p_org;
  DELETE FROM app.tabular_runs WHERE org_id=p_org;
  DELETE FROM app.tabular_exports WHERE org_id=p_org;
  DELETE FROM app.tabular_review_chats WHERE org_id=p_org;
  DELETE FROM app.tabular_review_shares WHERE org_id=p_org;
  DELETE FROM app.tabular_columns WHERE org_id=p_org;
  DELETE FROM app.tabular_rows WHERE org_id=p_org;
  DELETE FROM app.tabular_reviews WHERE org_id=p_org;

  DELETE FROM app.document_version_ocr_pages WHERE org_id=p_org;
  DELETE FROM app.document_chunks WHERE org_id=p_org;
  DELETE FROM app.document_versions WHERE org_id=p_org;
  DELETE FROM app.document_upload_session_files WHERE org_id=p_org;
  DELETE FROM app.document_upload_sessions WHERE org_id=p_org;
  DELETE FROM app.document_deletion_work WHERE org_id=p_org;
  DELETE FROM app.documents WHERE org_id=p_org;
  DELETE FROM app.folders WHERE org_id=p_org;

  DELETE FROM app.project_instructions WHERE org_id=p_org;
  DELETE FROM app.project_denies WHERE org_id=p_org;
  DELETE FROM app.project_members WHERE org_id=p_org;
  DELETE FROM app.projects WHERE org_id=p_org;

  DELETE FROM app.quick_actions WHERE org_id=p_org;
  DELETE FROM app.workflow_shares WHERE org_id=p_org;
  DELETE FROM app.workflows WHERE org_id=p_org;
  DELETE FROM app.memory_items WHERE org_id=p_org;
  DELETE FROM app.memory_settings WHERE org_id=p_org;
  DELETE FROM app.retention_warning_items WHERE org_id=p_org;
  DELETE FROM app.retention_warning_batches WHERE org_id=p_org;
  DELETE FROM app.legal_holds WHERE org_id=p_org;
  DELETE FROM app.organization_retention_policies WHERE org_id=p_org;
  DELETE FROM app.audit_export_jobs WHERE org_id=p_org OR requester_org_id=p_org;
  DELETE FROM app.personal_export_jobs WHERE storage_org_id=p_org;
  DELETE FROM app.organization_usage_quotas WHERE org_id=p_org;
  DELETE FROM app.lifecycle_deletion_work WHERE org_id=p_org;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_cleanup(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_cleanup(uuid) TO lexon_app;
--> statement-breakpoint

CREATE FUNCTION ops.tabular_reviews_delete_for_document(
  p_org uuid,p_document uuid,p_actor uuid,p_queue_prefix text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  review app.tabular_reviews%ROWTYPE;
  deleted_count integer := 0;
BEGIN
  IF p_org IS NULL OR p_document IS NULL OR p_queue_prefix IS NULL
    OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid tabular document deletion input' USING ERRCODE='22023';
  END IF;
  FOR review IN
    SELECT r.* FROM app.tabular_reviews r
    WHERE r.org_id=p_org AND r.deleted_at IS NULL
      AND r.id IN (
        SELECT tr.review_id FROM app.tabular_rows tr
        JOIN app.document_versions v ON v.org_id=tr.org_id AND v.id=tr.document_version_id
        WHERE tr.org_id=p_org AND v.document_id=p_document
      )
    ORDER BY r.id FOR UPDATE
  LOOP
    PERFORM ops.lifecycle_assert_no_legal_hold(p_org,'tabular_review',review.id);
    PERFORM ops.tabular_review_capture_deletion(p_org,review.id,p_actor,'document_delete',p_queue_prefix,true);
    DELETE FROM app.tabular_cells WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_runs WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_exports WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_review_chats WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_review_shares WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_columns WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_rows WHERE org_id=p_org AND review_id=review.id;
    DELETE FROM app.tabular_reviews WHERE org_id=p_org AND id=review.id;
    deleted_count := deleted_count + 1;
  END LOOP;
  RETURN deleted_count;
END $$;
REVOKE ALL ON FUNCTION ops.tabular_reviews_delete_for_document(uuid,uuid,uuid,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.tabular_reviews_delete_for_document(uuid,uuid,uuid,text) TO lexon_app;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION ops.retention_sweep_org(p_org uuid,p_now timestamptz,p_queue_prefix text,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  policy app.organization_retention_policies%ROWTYPE;
  batch_id uuid;
  item RECORD;
  cand RECORD;
  doc RECORD;
  chat RECORD;
  run RECORD;
  review RECORD;
  hold_id uuid;
  keys jsonb;
  version_ids jsonb;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
  cutoff interval;
  warning_count integer := 0;
  executed_count integer := 0;
  held_count integer := 0;
  cancelled_count integer := 0;
  failed_count integer := 0;
  still_eligible boolean;
  resource_moment timestamptz;
  retention_days integer;
  run_id uuid;
BEGIN
  IF p_org IS NULL OR p_now IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'invalid retention sweep input' USING ERRCODE='22023';
  END IF;
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'retention sweep requires service lane' USING ERRCODE='42501';
  END IF;
  IF p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$' THEN
    p_queue_prefix := 'bull';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.retention_sweep:' || p_org::text,0));
  SELECT * INTO policy FROM app.organization_retention_policies WHERE org_id=p_org;

  -- Cancel pending items whose policy was disabled/extended or whose resource
  -- disappeared through another deletion lane before execution.
  FOR item IN
    SELECT i.* FROM app.retention_warning_items i
    JOIN app.retention_warning_batches b ON b.org_id=i.org_id AND b.id=i.batch_id
    WHERE i.org_id=p_org AND i.status='pending' AND b.status='open'
    FOR UPDATE OF i
  LOOP
    still_eligible := false;
    resource_moment := NULL;
    retention_days := NULL;
    IF item.resource_type='chat' THEN
      SELECT c.last_activity_at INTO resource_moment FROM app.chats c
       WHERE c.org_id=p_org AND c.id=item.resource_id AND c.deleted_at IS NULL;
      retention_days := policy.conversations_retention_days;
    ELSIF item.resource_type='document' THEN
      SELECT d.created_at INTO resource_moment FROM app.documents d
       WHERE d.org_id=p_org AND d.id=item.resource_id AND d.deleted_at IS NULL;
      retention_days := policy.documents_retention_days;
    ELSIF item.resource_type='tabular_review' THEN
      SELECT ops.tabular_review_activity_moment(p_org,tr.id) INTO resource_moment
       FROM app.tabular_reviews tr
       WHERE tr.org_id=p_org AND tr.id=item.resource_id AND tr.deleted_at IS NULL;
      retention_days := policy.ai_results_retention_days;
    ELSE
      SELECT coalesce(r.completed_at,r.created_at) INTO resource_moment FROM app.ai_runs r
       WHERE r.org_id=p_org AND r.id=item.resource_id
        AND r.depth=0
        AND r.status IN ('completed','failed','cancelled')
        AND NOT EXISTS (
          SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
          WHERE m.org_id=p_org AND m.run_id=item.resource_id AND c.deleted_at IS NULL
        );
      retention_days := policy.ai_results_retention_days;
    END IF;
    still_eligible := resource_moment IS NOT NULL AND retention_days IS NOT NULL
      AND resource_moment + retention_days * interval '1 day' <= p_now;
    IF NOT still_eligible THEN
      UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp()
       WHERE org_id=p_org AND id=item.id;
      cancelled_count := cancelled_count + 1;
    END IF;
  END LOOP;

  -- Warning creation. Resources entering eligibility inside the next seven
  -- days are itemized now; deletion is always exactly seven days after the
  -- warning batch timestamp, never before the full warning window elapses.
  FOR cand IN
    SELECT 'chat'::text AS resource_type,c.id AS resource_id
      FROM app.chats c
      WHERE c.org_id=p_org AND c.deleted_at IS NULL
        AND policy.conversations_retention_days IS NOT NULL
        AND c.last_activity_at + policy.conversations_retention_days * interval '1 day' <= p_now + interval '7 days'
    UNION ALL
    SELECT 'document',d.id FROM app.documents d
      WHERE d.org_id=p_org AND d.deleted_at IS NULL
        AND policy.documents_retention_days IS NOT NULL
        AND d.created_at + policy.documents_retention_days * interval '1 day' <= p_now + interval '7 days'
    UNION ALL
    SELECT 'tabular_review',tr.id FROM app.tabular_reviews tr
      WHERE tr.org_id=p_org AND tr.deleted_at IS NULL
        AND policy.ai_results_retention_days IS NOT NULL
        AND ops.tabular_review_activity_moment(p_org,tr.id) + policy.ai_results_retention_days * interval '1 day' <= p_now + interval '7 days'
    UNION ALL
    SELECT 'ai_run_artifacts',r.id FROM app.ai_runs r
      WHERE r.org_id=p_org AND r.depth=0 AND r.status IN ('completed','failed','cancelled')
        AND policy.ai_results_retention_days IS NOT NULL
        AND coalesce(r.completed_at,r.created_at) + policy.ai_results_retention_days * interval '1 day' <= p_now + interval '7 days'
        AND NOT EXISTS (
          SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
          WHERE m.org_id=p_org AND m.run_id=r.id AND c.deleted_at IS NULL
        )
    ORDER BY 1,2
  LOOP
    IF warning_count >= p_limit THEN EXIT; END IF;
    IF EXISTS (
      SELECT 1 FROM app.retention_warning_items existing
      WHERE existing.org_id=p_org AND existing.resource_type=cand.resource_type
        AND existing.resource_id=cand.resource_id AND existing.status IN ('pending','held')
    ) THEN CONTINUE; END IF;
    IF batch_id IS NULL THEN
      batch_id := gen_random_uuid();
      INSERT INTO app.retention_warning_batches(org_id,id,delete_after)
       VALUES(p_org,batch_id,p_now + interval '7 days');
    END IF;
    INSERT INTO app.retention_warning_items(org_id,id,batch_id,resource_type,resource_id,delete_after)
      VALUES(p_org,gen_random_uuid(),batch_id,cand.resource_type,cand.resource_id,p_now + interval '7 days')
      ON CONFLICT (org_id,resource_type,resource_id) WHERE status IN ('pending','held') DO NOTHING;
    IF FOUND THEN warning_count := warning_count + 1; END IF;
  END LOOP;

  -- Execute only items whose warning window has fully elapsed. Every item is
  -- revalidated against the live policy/resource/hold state immediately
  -- before mutation.
  FOR item IN
    SELECT i.* FROM app.retention_warning_items i
    JOIN app.retention_warning_batches b ON b.org_id=i.org_id AND b.id=i.batch_id
    WHERE i.org_id=p_org AND i.status IN ('pending','held') AND i.delete_after<=p_now AND b.status='open'
    ORDER BY i.delete_after,i.id LIMIT p_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    BEGIN
      IF item.resource_type='document' THEN
        SELECT * INTO doc FROM app.documents WHERE org_id=p_org AND id=item.resource_id AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND OR policy.documents_retention_days IS NULL
          OR doc.created_at + policy.documents_retention_days * interval '1 day' > p_now THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT h.id INTO hold_id FROM app.legal_holds h
         WHERE h.org_id=p_org AND h.lifted_at IS NULL
          AND ((h.resource_type='document' AND h.resource_id=item.resource_id)
            OR (h.resource_type='project' AND h.resource_id=doc.project_id)) LIMIT 1;
        IF hold_id IS NOT NULL THEN
          IF item.status IS DISTINCT FROM 'held' THEN
            UPDATE app.retention_warning_items SET status='held',held_legal_hold_id=hold_id,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
            held_count := held_count + 1;
          END IF;
          CONTINUE;
        END IF;
        keys := ops.document_deletion_object_keys(p_org,item.resource_id);
        version_ids := ops.document_deletion_version_ids(p_org,item.resource_id);
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'document',item.resource_id,'retention_sweep','retention_sweep:document:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        UPDATE app.documents SET deleted_at=p_now,updated_at=p_now WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO app.document_deletion_work(org_id,document_id,object_keys) VALUES(p_org,item.resource_id,keys)
          ON CONFLICT (org_id,document_id) DO NOTHING;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'document',item.resource_id,item.resource_id,version_ids,keys,'[]'::jsonb,'[]'::jsonb,NULL,'retention_sweep',p_now);
      ELSIF item.resource_type='chat' THEN
        SELECT * INTO chat FROM app.chats WHERE org_id=p_org AND id=item.resource_id AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND OR policy.conversations_retention_days IS NULL
          OR chat.last_activity_at + policy.conversations_retention_days * interval '1 day' > p_now THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO run_ids
          FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id;
        SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
          INTO run_ids,stream_keys,cache_keys
          FROM ops.lifecycle_run_key_inventory(p_org,run_ids,p_queue_prefix) inventory;
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'chat',item.resource_id,'retention_sweep','retention_sweep:chat:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        UPDATE app.chats SET deleted_at=p_now,updated_at=p_now WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO app.chat_deletion_work(org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
          VALUES(p_org,chat.owner_user_id,item.resource_id,'grace',run_ids,'[]'::jsonb,p_now + interval '5 minutes')
          ON CONFLICT (org_id,chat_id) DO NOTHING;
        UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
          WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
            AND r.status IN ('queued','running','awaiting_approval')
            AND (
              EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id AND cr.run_id=r.id AND cr.kind='answer')
              OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id AND cr.run_id=r.root_run_id AND cr.kind='answer')
            );
        FOREACH run_id IN ARRAY run_ids LOOP PERFORM pg_notify('lexon_chat_deleted',run_id::text); END LOOP;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'chat',item.resource_id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,NULL,'retention_sweep',p_now);
      ELSIF item.resource_type='tabular_review' THEN
        SELECT * INTO review FROM app.tabular_reviews WHERE org_id=p_org AND id=item.resource_id AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND OR policy.ai_results_retention_days IS NULL
          OR ops.tabular_review_activity_moment(p_org,review.id) + policy.ai_results_retention_days * interval '1 day' > p_now THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT h.id INTO hold_id FROM app.legal_holds h
         WHERE h.org_id=p_org AND h.lifted_at IS NULL
          AND ((h.resource_type='tabular_review' AND h.resource_id=item.resource_id)
            OR (h.resource_type='project' AND h.resource_id=review.matter_id)) LIMIT 1;
        IF hold_id IS NOT NULL THEN
          IF item.status IS DISTINCT FROM 'held' THEN
            UPDATE app.retention_warning_items SET status='held',held_legal_hold_id=hold_id,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
            held_count := held_count + 1;
          END IF;
          CONTINUE;
        END IF;
        PERFORM ops.tabular_review_capture_deletion(p_org,review.id,NULL,'ai_results_retention',p_queue_prefix,true);
        DELETE FROM app.tabular_cells WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_runs WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_exports WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_review_chats WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_review_shares WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_columns WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_rows WHERE org_id=p_org AND review_id=review.id;
        DELETE FROM app.tabular_reviews WHERE org_id=p_org AND id=review.id;
      ELSE
        SELECT * INTO run FROM app.ai_runs WHERE org_id=p_org AND id=item.resource_id AND depth=0 FOR UPDATE;
        IF NOT FOUND OR run.status NOT IN ('completed','failed','cancelled')
          OR policy.ai_results_retention_days IS NULL
          OR coalesce(run.completed_at,run.created_at) + policy.ai_results_retention_days * interval '1 day' > p_now
          OR EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
            WHERE m.org_id=p_org AND m.run_id=item.resource_id AND c.deleted_at IS NULL) THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
          INTO run_ids,stream_keys,cache_keys
          FROM ops.lifecycle_run_key_inventory(p_org,ARRAY[item.resource_id],p_queue_prefix) inventory;
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'ai_run_artifacts',item.resource_id,'ai_results_retention','ai_results_retention:ai_run_artifacts:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        DELETE FROM app.ai_runs WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'ai_run_artifacts',item.resource_id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,NULL,'ai_results_retention',p_now);
      END IF;
      UPDATE app.retention_warning_items SET status='executed',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
      executed_count := executed_count + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE app.retention_warning_items SET status='failed',held_legal_hold_id=NULL,failure_code='execution_failed',updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
      failed_count := failed_count + 1;
    END;
  END LOOP;

  UPDATE app.retention_warning_batches b SET
    item_count=counts.total,held_count=counts.held,failed_count=counts.failed,
    status=CASE WHEN counts.open_items=0 THEN 'executed' ELSE 'open' END,
    executed_at=CASE WHEN counts.open_items=0 THEN p_now ELSE NULL END
   FROM (
     SELECT app.retention_warning_items.batch_id,count(*)::int AS total,
       count(*) FILTER (WHERE status='held')::int AS held,
       count(*) FILTER (WHERE status='failed')::int AS failed,
       count(*) FILTER (WHERE status IN ('pending','held'))::int AS open_items
     FROM app.retention_warning_items WHERE org_id=p_org GROUP BY app.retention_warning_items.batch_id
   ) counts
   WHERE b.org_id=p_org AND b.id=counts.batch_id AND b.status='open';

  IF warning_count>0 AND batch_id IS NOT NULL THEN
    INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES(gen_random_uuid(),1,'retention.warning_created.v1',p_now,'success',p_org,
        jsonb_build_object('batchId',batch_id,'itemCount',warning_count));
  END IF;
  IF executed_count+held_count+cancelled_count+failed_count>0 THEN
    INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES(gen_random_uuid(),1,'retention.sweep_completed.v1',p_now,'success',p_org,
        jsonb_build_object('executedCount',executed_count,'heldCount',held_count,
          'cancelledCount',cancelled_count,'failedCount',failed_count));
  END IF;

  RETURN jsonb_build_object(
    'warningBatchId',batch_id,
    'warningItemsCreated',warning_count,
    'executed',executed_count,
    'held',held_count,
    'cancelled',cancelled_count,
    'failed',failed_count
  );
END $$;
REVOKE ALL ON FUNCTION ops.retention_sweep_org(uuid,timestamptz,text,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.retention_sweep_org(uuid,timestamptz,text,integer) TO lexon_app;

