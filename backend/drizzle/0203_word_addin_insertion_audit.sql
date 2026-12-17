-- F19 task 10: insertion-package audit taxonomy. Retrieval events are
-- content-free by construction — operation/run identifiers and fragment
-- byte size only, never document text or substitution content. Denial
-- events carry only a bounded reason enum.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0203;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  kind text := event->>'type';
BEGIN
  IF kind NOT IN ('word_addin.insertion_package_retrieved.v1','word_addin.insertion_package_denied.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0203(event);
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

  IF kind='word_addin.insertion_package_retrieved.v1' THEN
    allowed_metadata := ARRAY['operationId','runId','fragmentBytes'];
    valid := event->>'outcome'='success'
      AND event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
      AND jsonb_typeof(metadata->'operationId')='string' AND metadata->>'operationId' ~* uuid_re
      AND jsonb_typeof(metadata->'runId')='string' AND metadata->>'runId' ~* uuid_re
      AND jsonb_typeof(metadata->'fragmentBytes')='number'
      AND (metadata->>'fragmentBytes')::numeric > 0
      AND (metadata->>'fragmentBytes')::numeric <= 1048576;
  ELSE
    allowed_metadata := ARRAY['reason'];
    valid := event->>'outcome'='failure'
      AND jsonb_typeof(metadata->'reason')='string'
      AND metadata->>'reason' IN ('unapproved','stale','foreign','absent','fragment_invalid','unavailable');
  END IF;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
END $$;
