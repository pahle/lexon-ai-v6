-- F10 task 2: admit the workflows & quick-actions audit vocabulary. The closed
-- metadata whitelists carry ids, scope/visibility/role facts only — workflow
-- titles, instructions, descriptions and quick-action prompt text are
-- structurally inadmissible (spec §5/§9 K1). modules/audit/audit-event.ts is
-- the application-side twin and must remain in lockstep.

ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0090;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event->>'type' NOT IN (
    'workflow.created.v1','workflow.updated.v1','workflow.deleted.v1',
    'workflow.duplicated.v1','workflow.shared.v1','workflow.share_revoked.v1',
    'workflow.visibility_changed.v1',
    'quick_action.created.v1','quick_action.updated.v1','quick_action.deleted.v1'
  ) THEN
    PERFORM auth.lexon_validate_audit_pre_0090(event);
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

  CASE event->>'type'
    WHEN 'workflow.created.v1' THEN
      allowed_metadata := ARRAY['scope','workflowId','visibility'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re
        AND metadata->>'visibility' IN ('private','organization');
    WHEN 'workflow.updated.v1' THEN
      allowed_metadata := ARRAY['scope','workflowId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re;
    WHEN 'workflow.deleted.v1' THEN
      allowed_metadata := ARRAY['scope','workflowId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re;
    WHEN 'workflow.duplicated.v1' THEN
      allowed_metadata := ARRAY['scope','workflowId','sourceWorkflowId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re
        AND jsonb_typeof(metadata->'sourceWorkflowId')='string'
        AND metadata->>'sourceWorkflowId' ~* uuid_re;
    WHEN 'workflow.shared.v1' THEN
      allowed_metadata := ARRAY['workflowId','targetUserId','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re
        AND jsonb_typeof(metadata->'targetUserId')='string'
        AND metadata->>'targetUserId' ~* uuid_re
        AND metadata->>'role' IN ('viewer','editor','owner');
    WHEN 'workflow.share_revoked.v1' THEN
      allowed_metadata := ARRAY['workflowId','targetUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re
        AND jsonb_typeof(metadata->'targetUserId')='string'
        AND metadata->>'targetUserId' ~* uuid_re;
    WHEN 'workflow.visibility_changed.v1' THEN
      allowed_metadata := ARRAY['workflowId','visibility'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re
        AND metadata->>'visibility' IN ('private','organization');
    WHEN 'quick_action.created.v1' THEN
      allowed_metadata := ARRAY['quickActionId','workflowId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'quickActionId')='string'
        AND metadata->>'quickActionId' ~* uuid_re
        AND jsonb_typeof(metadata->'workflowId')='string'
        AND metadata->>'workflowId' ~* uuid_re;
    WHEN 'quick_action.updated.v1' THEN
      allowed_metadata := ARRAY['quickActionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'quickActionId')='string'
        AND metadata->>'quickActionId' ~* uuid_re;
    WHEN 'quick_action.deleted.v1' THEN
      allowed_metadata := ARRAY['quickActionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'quickActionId')='string'
        AND metadata->>'quickActionId' ~* uuid_re;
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
