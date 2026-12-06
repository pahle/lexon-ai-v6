-- F7 task 13: document.viewed.v1 is the FIRST view per user/document/session
-- (spec §10), but the application role has no SELECT on ops.audit_events —
-- the log is append-only by design, so the dedupe cannot be a service-side
-- read. The check-and-insert therefore lives in a SECURITY DEFINER, the same
-- pattern as every other audit-adjacent mutation: it validates the tenant
-- binding internally, inserts through the admission trigger (which enforces
-- the ids-only metadata contract), and returns whether this was the first
-- view. Concurrent same-session first loads can still emit a rare duplicate
-- because the read and insert are not serialized across sessions; audit
-- consumers treat (document, actor, session) as the dedupe key.
CREATE FUNCTION ops.document_record_first_view(input_org_id uuid,input_user_id uuid,input_session_id uuid,input_project_id uuid,input_document_id uuid,input_version_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','refused');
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
    (gen_random_uuid(),1,'document.viewed.v1',clock_timestamp(),'success',context_user,input_session_id,context_org,
     jsonb_build_object('projectId',input_project_id,'documentId',input_document_id,'documentVersionId',input_version_id));
  RETURN jsonb_build_object('result','recorded');
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_record_first_view(uuid,uuid,uuid,uuid,uuid,uuid) TO lexon_app;
