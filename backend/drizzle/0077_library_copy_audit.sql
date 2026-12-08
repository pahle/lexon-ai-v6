-- F7.2 task 5 — document.copied.v1 audit admission. The existing validator is
-- preserved under a migration-specific name and the canonical validator name
-- becomes a dispatcher: copy events validate the ids-only shape here; every
-- other event delegates byte-for-byte to the pre-0077 validator. Reverting
-- drops the dispatcher and restores the original name (see provision.ts).
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0077;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE metadata jsonb := COALESCE(event->'metadata','{}'::jsonb);
  allowed_metadata text[] := ARRAY[]::text[];
  field text;
BEGIN
  IF event->>'type' <> 'document.copied.v1' THEN
    PERFORM auth.lexon_validate_audit_pre_0077(event);
    RETURN;
  END IF;
  IF jsonb_typeof(event)<>'object' OR jsonb_typeof(metadata)<>'object' THEN RAISE EXCEPTION 'Invalid audit event'; END IF;
  allowed_metadata := ARRAY['sourceDocumentId','documentId','targetProjectId'];
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN RAISE EXCEPTION 'Invalid audit metadata'; END IF;
  END LOOP;
  IF NOT (
    event->>'version'='1' AND event->>'outcome'='success'
    AND event ?& ARRAY['eventId','occurredAt','type','outcome','orgId','actorUserId','metadata']
    AND jsonb_typeof(metadata->'sourceDocumentId')='string'
    AND metadata->>'sourceDocumentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND jsonb_typeof(metadata->'documentId')='string'
    AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND jsonb_typeof(metadata->'targetProjectId')='string'
    AND metadata->>'targetProjectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ) THEN RAISE EXCEPTION 'Invalid audit event'; END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
