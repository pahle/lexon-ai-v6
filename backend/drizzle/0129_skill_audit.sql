-- F21 task 3: admit the skills audit vocabulary — the 7 event types of spec
-- S7. The closed metadata whitelists carry ids, keys, scope/visibility/role
-- facts only — skill names, bodies, reference contents and descriptions are
-- structurally inadmissible (spec S7/S11 K1). modules/audit/audit-event.ts is
-- the application-side twin and must remain in lockstep.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0129;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  skill_key_re CONSTANT text := '^(builtin:[a-z0-9]+(-[a-z0-9]+)*|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$';
BEGIN
  IF event->>'type' NOT IN (
    'skill.created.v1','skill.updated.v1','skill.deleted.v1',
    'skill.share_changed.v1','skill.org_toggle.v1',
    'skill.matter_pinned.v1','skill.matter_unpinned.v1'
  ) THEN
    PERFORM auth.lexon_validate_audit_pre_0129(event);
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
    WHEN 'skill.created.v1' THEN
      allowed_metadata := ARRAY['scope','skillId','visibility'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'skillId')='string'
        AND metadata->>'skillId' ~* uuid_re
        AND metadata->>'visibility' IN ('private','organization');
    WHEN 'skill.updated.v1' THEN
      allowed_metadata := ARRAY['scope','skillId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'skillId')='string'
        AND metadata->>'skillId' ~* uuid_re;
    WHEN 'skill.deleted.v1' THEN
      allowed_metadata := ARRAY['scope','skillId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope' IN ('organization','personal')
        AND jsonb_typeof(metadata->'skillId')='string'
        AND metadata->>'skillId' ~* uuid_re;
    WHEN 'skill.share_changed.v1' THEN
      allowed_metadata := ARRAY['skillId','targetUserId','action','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'skillId')='string'
        AND metadata->>'skillId' ~* uuid_re
        AND jsonb_typeof(metadata->'targetUserId')='string'
        AND metadata->>'targetUserId' ~* uuid_re
        AND metadata->>'action' IN ('granted','updated','revoked')
        AND (metadata->>'action'='revoked' OR metadata->>'role' IN ('viewer','editor','owner'))
        AND (metadata->>'action' IS DISTINCT FROM 'revoked' OR jsonb_typeof(metadata->'role')='null' OR NOT (metadata ? 'role'));
    WHEN 'skill.org_toggle.v1' THEN
      allowed_metadata := ARRAY['scope','skillId','enabled'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'scope'='organization'
        AND jsonb_typeof(metadata->'skillId')='string'
        AND metadata->>'skillId' ~* uuid_re
        AND jsonb_typeof(metadata->'enabled')='boolean';
    WHEN 'skill.matter_pinned.v1' THEN
      allowed_metadata := ARRAY['skillKey','projectId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'skillKey')='string'
        AND metadata->>'skillKey' ~ skill_key_re
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* uuid_re;
    WHEN 'skill.matter_unpinned.v1' THEN
      allowed_metadata := ARRAY['skillKey','projectId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'skillKey')='string'
        AND metadata->>'skillKey' ~ skill_key_re
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* uuid_re;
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
