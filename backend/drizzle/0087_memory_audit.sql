-- F9 task 3: admit the memory lifecycle audit vocabulary. The closed metadata
-- whitelists carry ids, scope/source/count/toggle facts only — memory content,
-- previous content, prose reasons and error strings are structurally inadmissible.
-- modules/audit/audit-event.ts is the application-side twin and must remain in lockstep.

ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0087;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  scope_valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event->>'type' NOT IN (
    'memory.item_created.v1','memory.item_updated.v1','memory.item_deleted.v1',
    'memory.scope_cleared.v1','memory.scope_toggled.v1',
    'memory.proposal_rejected.v1','memory.proposal_expired.v1'
  ) THEN
    PERFORM auth.lexon_validate_audit_pre_0087(event);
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

  scope_valid := (
    metadata->>'scope'='user' AND NOT (metadata ? 'projectId')
  ) OR (
    metadata->>'scope'='project'
      AND jsonb_typeof(metadata->'projectId')='string'
      AND metadata->>'projectId' ~* uuid_re
  );

  CASE event->>'type'
    WHEN 'memory.item_created.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','itemId','source'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'itemId')='string'
        AND metadata->>'itemId' ~* uuid_re
        AND metadata->>'source' IN ('manual','ai_proposed');
    WHEN 'memory.item_updated.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','itemId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'itemId')='string'
        AND metadata->>'itemId' ~* uuid_re;
    WHEN 'memory.item_deleted.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','itemId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'itemId')='string'
        AND metadata->>'itemId' ~* uuid_re;
    WHEN 'memory.scope_cleared.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','count'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'count')='number'
        AND (metadata->>'count')::numeric >= 0
        AND (metadata->>'count')::numeric <= 100
        AND (metadata->>'count')::numeric = floor((metadata->>'count')::numeric);
    WHEN 'memory.scope_toggled.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','enabled'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'enabled')='boolean';
    WHEN 'memory.proposal_rejected.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','runId','operationId','operation','targetItemId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND scope_valid
        AND jsonb_typeof(metadata->'runId')='string'
        AND metadata->>'runId' ~* uuid_re
        AND jsonb_typeof(metadata->'operationId')='string'
        AND metadata->>'operationId' ~* uuid_re
        AND metadata->>'operation' IN ('add','update')
        AND (
          (metadata->>'operation'='add' AND NOT (metadata ? 'targetItemId'))
          OR (metadata->>'operation'='update'
            AND jsonb_typeof(metadata->'targetItemId')='string'
            AND metadata->>'targetItemId' ~* uuid_re)
        );
    WHEN 'memory.proposal_expired.v1' THEN
      allowed_metadata := ARRAY['scope','projectId','runId','operationId','operation','targetItemId'];
      valid := event->>'outcome'='failure' AND event ? 'orgId'
        AND NOT (event ? 'actorUserId')
        AND scope_valid
        AND jsonb_typeof(metadata->'runId')='string'
        AND metadata->>'runId' ~* uuid_re
        AND jsonb_typeof(metadata->'operationId')='string'
        AND metadata->>'operationId' ~* uuid_re
        AND metadata->>'operation' IN ('add','update')
        AND (
          (metadata->>'operation'='add' AND NOT (metadata ? 'targetItemId'))
          OR (metadata->>'operation'='update'
            AND jsonb_typeof(metadata->'targetItemId')='string'
            AND metadata->>'targetItemId' ~* uuid_re)
        );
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
