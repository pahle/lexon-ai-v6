CREATE FUNCTION ops.lexon_legal_hold_manage(p_org uuid,p_user uuid,p_resource_type text,p_resource_id uuid) RETURNS boolean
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
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_legal_hold_manage(uuid,uuid,text,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_legal_hold_manage(uuid,uuid,text,uuid) TO lexon_app;
--> statement-breakpoint
DROP POLICY legal_holds_tenant ON app.legal_holds;
CREATE POLICY legal_holds_select_tenant ON app.legal_holds FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY legal_holds_insert_manage ON app.legal_holds FOR INSERT TO lexon_app
  WITH CHECK (
    org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND set_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_legal_hold_manage(org_id,set_by_user_id,resource_type,resource_id)
  );
CREATE POLICY legal_holds_update_manage ON app.legal_holds FOR UPDATE TO lexon_app
  USING (
    org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_legal_hold_manage(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid,resource_type,resource_id)
  )
  WITH CHECK (
    org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_legal_hold_manage(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid,resource_type,resource_id)
  );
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
CREATE FUNCTION ops.legal_hold_lift(p_org uuid,p_actor uuid,p_hold_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE hold app.legal_holds%ROWTYPE; action text;
BEGIN
  SELECT * INTO hold FROM app.legal_holds
    WHERE org_id=p_org AND id=p_hold_id AND lifted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT ops.lexon_legal_hold_manage(p_org,p_actor,hold.resource_type,hold.resource_id) THEN RETURN NULL; END IF;
  action := CASE WHEN hold.set_by_user_id IS DISTINCT FROM p_actor AND ops.lexon_org_owner_admin(p_org,p_actor)
    THEN 'override' ELSE 'lifted' END;
  UPDATE app.legal_holds SET lifted_by_user_id=p_actor,lifted_at=clock_timestamp()
    WHERE org_id=p_org AND id=p_hold_id;
  RETURN action;
END $$;
REVOKE ALL ON FUNCTION ops.legal_hold_lift(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.legal_hold_lift(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0108;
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
  IF event->>'type' NOT IN ('legal_hold.set.v1','legal_hold.lifted.v1','legal_hold.override_lifted.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0108(event);
    RETURN;
  END IF;
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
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
    AND metadata->>'resourceType' IN ('project','document')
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
