ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0120;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  event_type text := event->>'type';
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event_type NOT IN ('deletion.completed.v1','deletion.failed.v1','organization.deletion_completed.v1','account.deletion_completed.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0120(event);
    RETURN;
  END IF;
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object'
    OR jsonb_typeof(metadata->'deletionJobId') IS DISTINCT FROM 'string'
    OR metadata->>'deletionJobId' !~* uuid_re THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(event) LOOP
    IF NOT (field = ANY(ARRAY['version','eventId','type','occurredAt','outcome','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId','metadata'])) THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['eventId','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId'] LOOP
    IF event ? field AND (jsonb_typeof(event->field) IS DISTINCT FROM 'string' OR event->>field !~* uuid_re) THEN
      RAISE EXCEPTION 'Invalid audit identifier' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF jsonb_typeof(event->'occurredAt') IS DISTINCT FROM 'string'
    OR event->>'occurredAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?Z$' THEN
    RAISE EXCEPTION 'Invalid audit timestamp' USING ERRCODE='23514';
  END IF;
  PERFORM (event->>'occurredAt')::timestamptz;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF field NOT IN ('deletionJobId','errorCode') THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF event_type='deletion.failed.v1' THEN
    IF event->>'outcome' IS DISTINCT FROM 'failure'
      OR jsonb_typeof(metadata->'errorCode') IS DISTINCT FROM 'string'
      OR metadata->>'errorCode' !~ '^[a-zA-Z0-9_]{1,120}$' THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
    END IF;
  ELSE
    IF event->>'outcome' IS DISTINCT FROM 'success' OR metadata ? 'errorCode' THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
    END IF;
  END IF;
  IF event_type LIKE 'organization.%' AND NOT (event ? 'orgId') THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION ops.lifecycle_deletion_failed_audit(
  p_job uuid,p_org uuid,p_error_code text,p_now timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'deletion audit requires service lane' USING ERRCODE='42501';
  END IF;
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
    VALUES(gen_random_uuid(),1,'deletion.failed.v1',p_now,'failure',p_org,
      jsonb_build_object('deletionJobId',p_job,'errorCode',p_error_code));
END $$;
REVOKE ALL ON FUNCTION ops.lifecycle_deletion_failed_audit(uuid,uuid,text,timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lifecycle_deletion_failed_audit(uuid,uuid,text,timestamptz) TO lexon_app;
