ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0143;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  event_type text := event->>'type';
  allowed_metadata text[];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event_type NOT IN ('subagent.delegation_started.v1','subagent.delegation_finished.v1','subagent.delegation_refused.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0143(event);
    RETURN;
  END IF;
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object' THEN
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

  IF event_type='subagent.delegation_started.v1' THEN
    allowed_metadata := ARRAY['parentRunId','childRunId','delegationId','effort','depth','model','scoped','documentCount'];
    valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
      AND jsonb_typeof(metadata->'parentRunId')='string' AND metadata->>'parentRunId' ~* uuid_re
      AND jsonb_typeof(metadata->'childRunId')='string' AND metadata->>'childRunId' ~* uuid_re
      AND jsonb_typeof(metadata->'delegationId')='string' AND metadata->>'delegationId' ~* uuid_re
      AND metadata->>'effort' IN ('quick','standard','deep')
      AND metadata->'depth'='1'::jsonb
      AND jsonb_typeof(metadata->'model')='string' AND octet_length(metadata->>'model') BETWEEN 1 AND 160
      AND jsonb_typeof(metadata->'scoped')='boolean'
      AND jsonb_typeof(metadata->'documentCount')='number' AND (metadata->>'documentCount')::numeric BETWEEN 0 AND 32;
  ELSIF event_type='subagent.delegation_finished.v1' THEN
    allowed_metadata := ARRAY['parentRunId','childRunId','delegationId','outcome','stepCount','durationMs','errorCode'];
    valid := event ?& ARRAY['orgId','actorUserId']
      AND jsonb_typeof(metadata->'parentRunId')='string' AND metadata->>'parentRunId' ~* uuid_re
      AND jsonb_typeof(metadata->'childRunId')='string' AND metadata->>'childRunId' ~* uuid_re
      AND jsonb_typeof(metadata->'delegationId')='string' AND metadata->>'delegationId' ~* uuid_re
      AND metadata->>'outcome' IN ('completed','incomplete','failed','cancelled')
      AND ((metadata->>'outcome' IN ('completed','incomplete') AND event->>'outcome'='success')
        OR (metadata->>'outcome' IN ('failed','cancelled') AND event->>'outcome'='failure'))
      AND jsonb_typeof(metadata->'stepCount')='number' AND (metadata->>'stepCount')::numeric BETWEEN 0 AND 10000
      AND jsonb_typeof(metadata->'durationMs')='number' AND (metadata->>'durationMs')::numeric BETWEEN 0 AND 86400000
      AND (NOT (metadata ? 'errorCode') OR (jsonb_typeof(metadata->'errorCode')='string' AND metadata->>'errorCode' ~ '^[A-Z][A-Z0-9_]{1,80}$'));
  ELSE
    allowed_metadata := ARRAY['parentRunId','operationId','delegationId','reason'];
    valid := event->>'outcome'='refused' AND event ?& ARRAY['orgId','actorUserId']
      AND jsonb_typeof(metadata->'parentRunId')='string' AND metadata->>'parentRunId' ~* uuid_re
      AND jsonb_typeof(metadata->'operationId')='string' AND metadata->>'operationId' ~* uuid_re
      AND jsonb_typeof(metadata->'delegationId')='string' AND metadata->>'delegationId' ~* uuid_re
      AND metadata->>'reason' IN ('limit','quota','scope','capability','invalid');
  END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF NOT valid THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
