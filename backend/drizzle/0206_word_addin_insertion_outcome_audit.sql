-- F19 insertion outcome audit taxonomy (spec §4.7.8): local terminal
-- insertion facts are content-free — operation/run identifiers, outcome,
-- method, failure code, and a report hash only. Document text, replacement
-- text, OOXML, document names, and target content are forbidden by the
-- metadata allowlist.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0206;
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
  IF kind IS DISTINCT FROM 'word_addin.insertion_outcome_reported.v1' THEN
    PERFORM auth.lexon_validate_audit_pre_0206(event);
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

  allowed_metadata := ARRAY['operationId','runId','outcome','method','outcomeHash','failureCode'];
  valid := event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
    AND jsonb_typeof(metadata->'operationId')='string' AND metadata->>'operationId' ~* uuid_re
    AND jsonb_typeof(metadata->'runId')='string' AND metadata->>'runId' ~* uuid_re
    AND jsonb_typeof(metadata->'outcome')='string'
    AND metadata->>'outcome' IN ('applied','failed','mixed_state')
    AND jsonb_typeof(metadata->'method')='string'
    AND metadata->>'method' IN ('ooxml_attributed','office_js_fallback','none')
    AND jsonb_typeof(metadata->'outcomeHash')='string'
    AND metadata->>'outcomeHash' ~ '^[0-9a-f]{64}$'
    AND (
      (metadata->>'outcome'='applied'
        AND event->>'outcome'='success'
        AND metadata->>'method' IN ('ooxml_attributed','office_js_fallback')
        AND NOT (metadata ? 'failureCode'))
      OR (metadata->>'outcome' IN ('failed','mixed_state')
        AND event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'failureCode')='string'
        AND length(metadata->>'failureCode') BETWEEN 1 AND 128)
    );
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
END $$;
