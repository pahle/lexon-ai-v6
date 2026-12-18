-- F13 task 13: extend the backend audit validator for tabular review
-- action facts. Ids/counts-only metadata; the zod twin stays in lockstep.
-- Wrap the existing validator so every pre-existing audit taxonomy remains
-- admitted exactly as before.

ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0181;
--> statement-breakpoint

CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[] := ARRAY['action','reviewId','runId','exportId','targetCellCount','columnCount','rowCount'];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR event->>'type' IS DISTINCT FROM 'tabular.review_action.v1' THEN
    PERFORM auth.lexon_validate_audit_pre_0181(event);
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

  valid := event->>'outcome' = 'success'
    AND event ?& ARRAY['orgId','actorUserId']
    AND metadata->>'action' IN ('create','delete','share','run_start','run_cancel','manual_edit','export_request','export_download')
    AND jsonb_typeof(metadata->'reviewId') = 'string'
    AND metadata->>'reviewId' ~* uuid_re
    AND (NOT (metadata ? 'runId') OR (jsonb_typeof(metadata->'runId')='string'
      AND metadata->>'runId' ~* uuid_re))
    AND (NOT (metadata ? 'exportId') OR (jsonb_typeof(metadata->'exportId')='string'
      AND metadata->>'exportId' ~* uuid_re))
    AND (NOT (metadata ? 'targetCellCount') OR (jsonb_typeof(metadata->'targetCellCount')='number'
      AND (metadata->>'targetCellCount')::numeric >= 0
      AND (metadata->>'targetCellCount')::numeric % 1 = 0))
    AND (NOT (metadata ? 'columnCount') OR (jsonb_typeof(metadata->'columnCount')='number'
      AND (metadata->>'columnCount')::numeric >= 0
      AND (metadata->>'columnCount')::numeric % 1 = 0))
    AND (NOT (metadata ? 'rowCount') OR (jsonb_typeof(metadata->'rowCount')='number'
      AND (metadata->>'rowCount')::numeric >= 0
      AND (metadata->>'rowCount')::numeric % 1 = 0));
  IF valid IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
  END IF;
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
