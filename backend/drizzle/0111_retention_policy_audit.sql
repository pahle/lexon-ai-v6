--> statement-breakpoint
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0111;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[] := ARRAY['category','action','retentionDays','batchId','itemCount','executedCount','heldCount','cancelledCount','failedCount','exportId','fileCount','byteCount'];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event->>'type' NOT IN ('retention.policy_changed.v1','retention.warning_created.v1','retention.sweep_completed.v1','personal_export.requested.v1','personal_export.completed.v1','personal_export.downloaded.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0111(event);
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
  valid := event->>'outcome'='success' AND event ? 'orgId' AND (
    (event->>'type'='retention.policy_changed.v1' AND event ? 'actorUserId'
      AND metadata->>'category' IN ('conversations','documents','aiResults')
      AND metadata->>'action' IN ('set','cleared')
      AND ((metadata->>'action'='set' AND jsonb_typeof(metadata->'retentionDays')='number'
        AND (metadata->>'retentionDays')::numeric BETWEEN 30 AND 3650)
        OR (metadata->>'action'='cleared' AND metadata->'retentionDays'='null'::jsonb)))
    OR (event->>'type'='retention.warning_created.v1'
      AND jsonb_typeof(metadata->'batchId')='string' AND metadata->>'batchId' ~* uuid_re
      AND jsonb_typeof(metadata->'itemCount')='number'
      AND (metadata->>'itemCount')::numeric BETWEEN 1 AND 100000)
    OR (event->>'type'='retention.sweep_completed.v1'
      AND jsonb_typeof(metadata->'executedCount')='number'
      AND jsonb_typeof(metadata->'heldCount')='number'
      AND jsonb_typeof(metadata->'cancelledCount')='number'
      AND jsonb_typeof(metadata->'failedCount')='number'
      AND (metadata->>'executedCount')::numeric BETWEEN 0 AND 100000
      AND (metadata->>'heldCount')::numeric BETWEEN 0 AND 100000
      AND (metadata->>'cancelledCount')::numeric BETWEEN 0 AND 100000
      AND (metadata->>'failedCount')::numeric BETWEEN 0 AND 100000)
    OR (event->>'type' LIKE 'personal_export.%'
      AND jsonb_typeof(metadata->'exportId')='string' AND metadata->>'exportId' ~* uuid_re
      AND (NOT (metadata ? 'fileCount') OR (jsonb_typeof(metadata->'fileCount')='number'
        AND (metadata->>'fileCount')::numeric BETWEEN 0 AND 100000))
      AND (NOT (metadata ? 'byteCount') OR (jsonb_typeof(metadata->'byteCount')='number'
        AND (metadata->>'byteCount')::numeric BETWEEN 0 AND 2147483647))
      AND (event->>'type'='personal_export.completed.v1' OR event ? 'actorUserId'))
  );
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
