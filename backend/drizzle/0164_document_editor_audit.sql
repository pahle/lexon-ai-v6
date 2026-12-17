-- F14 task 5/0164: editor audit vocabulary. Metadata is ids, counts,
-- checksums, enum status/format values only — document text, clause text,
-- comment bodies, object keys, and find/replace strings are inadmissible.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0164;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  container_valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  sha_re CONSTANT text := '^[a-f0-9]{64}$';
BEGIN
  IF event->>'type' NOT IN (
    'document.editor.lock_acquired.v1','document.editor.lock_released.v1',
    'document.editor.lock_force_released.v1','document.version.saved.v1',
    'document.version.restored.v1','document.version.renamed.v1',
    'document.version.deleted.v1','document.ai_edit.applied.v1',
    'document.ai_edit.accepted.v1','document.ai_edit.rejected.v1',
    'document.exported.v1'
  ) THEN
    PERFORM auth.lexon_validate_audit_pre_0164(event);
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
    AND metadata->>'libraryScope' IN ('personal','firm')
    AND metadata->>'libraryKind' IN ('files','templates')
  );

  CASE event->>'type'
    WHEN 'document.editor.lock_acquired.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re;
    WHEN 'document.editor.lock_released.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re;
    WHEN 'document.editor.lock_force_released.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','holderUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'holderUserId' ~* uuid_re;
    WHEN 'document.version.saved.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId','versionCount','sha256'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'documentVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'versionCount')='number'
        AND metadata->>'sha256' ~ sha_re;
    WHEN 'document.version.restored.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId','versionCount','sha256'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'documentVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'versionCount')='number'
        AND metadata->>'sha256' ~ sha_re;
    WHEN 'document.version.renamed.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'documentVersionId' ~* uuid_re;
    WHEN 'document.version.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId','versionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'documentVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'versionCount')='number';
    WHEN 'document.ai_edit.applied.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','editId','runId','sourceVersionId','resultVersionId','revisionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'editId' ~* uuid_re AND metadata->>'runId' ~* uuid_re
        AND metadata->>'sourceVersionId' ~* uuid_re AND metadata->>'resultVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'revisionCount')='number';
    WHEN 'document.ai_edit.accepted.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','editId','resultVersionId','revisionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'editId' ~* uuid_re AND metadata->>'resultVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'revisionCount')='number';
    WHEN 'document.ai_edit.rejected.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','editId','resultVersionId','revisionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'editId' ~* uuid_re AND metadata->>'resultVersionId' ~* uuid_re
        AND jsonb_typeof(metadata->'revisionCount')='number';
    WHEN 'document.exported.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','documentId','documentVersionId','format'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND container_valid AND metadata->>'documentId' ~* uuid_re
        AND metadata->>'documentVersionId' ~* uuid_re
        AND metadata->>'format' IN ('docx','pdf');
    ELSE RAISE EXCEPTION 'Invalid audit type' USING ERRCODE = '23514';
  END CASE;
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
