-- F14 library editor: document.viewed.v1 is container-aware. Matter views
-- keep the project metadata arm; library views carry only the library scope
-- and kind. The admission validator handles this one event and delegates every
-- other type to the prior chain, mirroring the established audit-extension
-- pattern.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0173;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[] := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId'];
  valid boolean := false;
  container_valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event->>'type' IS DISTINCT FROM 'document.viewed.v1' THEN
    PERFORM auth.lexon_validate_audit_pre_0173(event);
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

  container_valid := (
    jsonb_typeof(metadata->'projectId')='string'
    AND metadata->>'projectId' ~* uuid_re
    AND NOT (metadata ? 'libraryScope' OR metadata ? 'libraryKind')
  ) OR (
    NOT (metadata ? 'projectId')
    AND jsonb_typeof(metadata->'libraryScope')='string'
    AND metadata->>'libraryScope' IN ('personal','firm')
    AND jsonb_typeof(metadata->'libraryKind')='string'
    AND metadata->>'libraryKind' IN ('files','templates')
  );

  valid := event->>'outcome'='success'
    AND event ?& ARRAY['orgId','actorUserId','sessionId']
    AND container_valid
    AND jsonb_typeof(metadata->'documentId')='string'
    AND metadata->>'documentId' ~* uuid_re
    AND jsonb_typeof(metadata->'documentVersionId')='string'
    AND metadata->>'documentVersionId' ~* uuid_re;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
--> statement-breakpoint
-- The eight-argument form is the container-aware first-view definer. It binds
-- the transaction claims internally, proves the addressed document really
-- belongs to the supplied container, and emits exactly one metadata arm. The
-- six-argument project function remains for compatibility with existing
-- migrations/database objects but application code now uses this form.
CREATE FUNCTION ops.document_record_first_view(input_org_id uuid,input_user_id uuid,input_session_id uuid,input_project_id uuid,input_document_id uuid,input_version_id uuid,input_library_scope text,input_library_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  document_project uuid; document_library_scope text; document_library_kind text;
  view_metadata jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','refused');
  END IF;
  IF input_project_id IS NOT NULL AND (input_library_scope IS NOT NULL OR input_library_kind IS NOT NULL) THEN
    RETURN jsonb_build_object('result','refused');
  END IF;
  IF input_project_id IS NULL AND (
    input_library_scope IS NULL OR input_library_scope NOT IN ('personal','firm') OR
    input_library_kind IS NULL OR input_library_kind NOT IN ('files','templates')
  ) THEN
    RETURN jsonb_build_object('result','refused');
  END IF;

  SELECT d.project_id,d.library_scope,d.library_kind
    INTO document_project,document_library_scope,document_library_kind
    FROM app.documents d
   WHERE d.org_id=input_org_id AND d.id=input_document_id AND d.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','refused'); END IF;
  IF input_project_id IS NOT NULL THEN
    IF document_project IS DISTINCT FROM input_project_id OR document_library_scope IS NOT NULL THEN
      RETURN jsonb_build_object('result','refused');
    END IF;
    view_metadata:=jsonb_build_object('projectId',input_project_id,'documentId',input_document_id,'documentVersionId',input_version_id);
  ELSE
    IF document_project IS NOT NULL OR document_library_scope IS DISTINCT FROM input_library_scope
      OR document_library_kind IS DISTINCT FROM input_library_kind THEN
      RETURN jsonb_build_object('result','refused');
    END IF;
    view_metadata:=jsonb_build_object('libraryScope',input_library_scope,'libraryKind',input_library_kind,'documentId',input_document_id,'documentVersionId',input_version_id);
  END IF;

  IF EXISTS(
    SELECT 1 FROM ops.audit_events
    WHERE type='document.viewed.v1'
      AND actor_user_id=context_user
      AND session_id=input_session_id
      AND metadata->>'documentId'=input_document_id::text
  ) THEN
    RETURN jsonb_build_object('result','repeat');
  END IF;
  INSERT INTO ops.audit_events
    (event_id,version,type,occurred_at,outcome,actor_user_id,session_id,org_id,metadata)
  VALUES
    (gen_random_uuid(),1,'document.viewed.v1',clock_timestamp(),'success',context_user,input_session_id,context_org,view_metadata);
  RETURN jsonb_build_object('result','recorded');
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid,text,text) TO lexon_app;
