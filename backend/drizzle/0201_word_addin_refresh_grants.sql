-- F19 task 6: rotating refresh grants for Word add-in bearer sessions.
-- Bearer sessions live 900 seconds; continuity comes from single-use rotating
-- refresh grants. Grants are 256-bit random values known only to the client;
-- rows carry SHA-256 hashes only. Rotation is atomic and exclusively through
-- the security definer: a presented hash either rotates exactly once or the
-- request fails uniformly, and reuse of an already-rotated grant revokes the
-- whole family (theft detection). Family lifetime is hard-capped at 12 hours
-- from family creation; the service layer additionally re-verifies the source
-- web session and membership state after rotation and revokes the family when
-- either binding is dead, so revoked source sessions cannot mint bearers.
CREATE TABLE app.word_addin_refresh_grants (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  family_id uuid NOT NULL,
  bearer_session_id text NOT NULL CHECK (char_length(bearer_session_id) BETWEEN 1 AND 256),
  source_session_id text NOT NULL CHECK (char_length(source_session_id) BETWEEN 1 AND 256),
  refresh_hash bytea NOT NULL CHECK (octet_length(refresh_hash)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  PRIMARY KEY (org_id,id),
  CONSTRAINT word_addin_refresh_grants_unique_hash UNIQUE (refresh_hash),
  CONSTRAINT word_addin_refresh_grants_ttl CHECK (expires_at>created_at AND expires_at<=created_at+interval '12 hours')
);
ALTER TABLE app.word_addin_refresh_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.word_addin_refresh_grants FORCE ROW LEVEL SECURITY;
CREATE INDEX word_addin_refresh_grants_family ON app.word_addin_refresh_grants(org_id,family_id);
--> statement-breakpoint
-- Issuance and audit visibility are bound to the active tenant context; the
-- runtime role can never update or delete rows directly. Rotation, family
-- revocation, and reuse detection exist only inside the ops definers below.
CREATE POLICY word_addin_refresh_grants_select ON app.word_addin_refresh_grants FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY word_addin_refresh_grants_insert ON app.word_addin_refresh_grants FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY word_addin_refresh_grants_internal ON app.word_addin_refresh_grants FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.word_addin_refresh_grants TO lexon_app;
REVOKE UPDATE,DELETE ON app.word_addin_refresh_grants FROM lexon_app;
--> statement-breakpoint
-- Atomic rotation. The caller supplies the presented hash plus the hash of a
-- freshly generated replacement secret, so plaintext tokens never enter the
-- database and rotation is one round trip. Exactly one of three outcomes:
-- valid grant -> mark rotated, insert successor in the same family carrying
-- the family expiry forward, return binding facts; already-rotated grant ->
-- reuse detected, revoke the entire family, return nothing; anything else
-- (unknown, expired, revoked) -> return nothing. Failures are indistinguishable.
CREATE FUNCTION ops.lexon_addin_rotate_refresh_grant(input_old_hash bytea, input_new_hash bytea)
RETURNS TABLE(org_id uuid, user_id uuid, family_id uuid, bearer_session_id text, source_session_id text, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  current_row app.word_addin_refresh_grants%ROWTYPE;
BEGIN
  IF input_old_hash IS NULL OR octet_length(input_old_hash)<>32
    OR input_new_hash IS NULL OR octet_length(input_new_hash)<>32 THEN
    RETURN;
  END IF;
  SELECT g.* INTO current_row
    FROM app.word_addin_refresh_grants g
    WHERE g.refresh_hash=input_old_hash
    FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF current_row.rotated_at IS NOT NULL THEN
    -- Reuse of a rotated grant means the secret was copied: revoke the whole
    -- family so neither copy can continue.
    UPDATE app.word_addin_refresh_grants victim
      SET revoked_at=clock_timestamp()
      WHERE victim.org_id=current_row.org_id
        AND victim.family_id=current_row.family_id
        AND victim.revoked_at IS NULL;
    RETURN;
  END IF;
  IF current_row.revoked_at IS NOT NULL OR current_row.expires_at<=clock_timestamp() THEN
    RETURN;
  END IF;
  UPDATE app.word_addin_refresh_grants g
    SET rotated_at=clock_timestamp()
    WHERE g.org_id=current_row.org_id AND g.id=current_row.id;
  INSERT INTO app.word_addin_refresh_grants
    (org_id,user_id,family_id,bearer_session_id,source_session_id,refresh_hash,expires_at)
    VALUES (current_row.org_id,current_row.user_id,current_row.family_id,
      current_row.bearer_session_id,current_row.source_session_id,input_new_hash,current_row.expires_at);
  RETURN QUERY SELECT current_row.org_id,current_row.user_id,current_row.family_id,
    current_row.bearer_session_id,current_row.source_session_id,current_row.expires_at;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_addin_rotate_refresh_grant(bytea,bytea) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_addin_rotate_refresh_grant(bytea,bytea) TO lexon_app;
--> statement-breakpoint
-- Family revocation for sign-out, organization switch, and binding-loss
-- cleanup. Keyed by the bearer session the family was issued alongside plus
-- the tenant binding facts, so a caller can never revoke another user's or
-- organization's family even if a bearer session id were guessable.
CREATE FUNCTION ops.lexon_addin_revoke_refresh_family(input_org_id uuid, input_user_id uuid, input_refresh_hash bytea)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  affected integer;
BEGIN
  -- Keyed by a held refresh secret rather than a bearer session id: bearer
  -- sessions rotate every 900 seconds while the family outlives them, so the
  -- bearer keying cannot express sign-out after the first rotation.
  UPDATE app.word_addin_refresh_grants victim
    SET revoked_at=clock_timestamp()
    WHERE victim.org_id=input_org_id
      AND victim.user_id=input_user_id
      AND victim.revoked_at IS NULL
      AND victim.family_id IN (
        SELECT g.family_id FROM app.word_addin_refresh_grants g
          WHERE g.org_id=input_org_id
            AND g.user_id=input_user_id
            AND g.refresh_hash=input_refresh_hash
      );
  GET DIAGNOSTICS affected=ROW_COUNT;
  RETURN affected;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_addin_revoke_refresh_family(uuid,uuid,bytea) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_addin_revoke_refresh_family(uuid,uuid,bytea) TO lexon_app;
--> statement-breakpoint
-- F19 audit admission: exchange, rotation, and revocation event types join
-- the validator chain. Success events carry binding identifiers only —
-- ticket/grant correlation ids and the bearer session id — never tokens,
-- hashes, tickets, or refresh material. Denial events carry only a bounded
-- reason enum because a failed consume proves nothing about the caller.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0201;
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
  IF kind NOT IN ('word_addin.handoff_ticket_exchanged.v1','word_addin.handoff_ticket_exchange_denied.v1','word_addin.refresh_rotated.v1','word_addin.refresh_denied.v1','word_addin.session_revoked.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0201(event);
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

  IF kind='word_addin.handoff_ticket_exchanged.v1' THEN
    allowed_metadata := ARRAY['ticketId','familyId'];
    valid := event->>'outcome'='success'
      AND event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
      AND jsonb_typeof(metadata->'ticketId')='string' AND metadata->>'ticketId' ~* uuid_re
      AND jsonb_typeof(metadata->'familyId')='string' AND metadata->>'familyId' ~* uuid_re;
  ELSIF kind='word_addin.refresh_rotated.v1' THEN
    allowed_metadata := ARRAY['familyId'];
    valid := event->>'outcome'='success'
      AND event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
      AND jsonb_typeof(metadata->'familyId')='string' AND metadata->>'familyId' ~* uuid_re;
  ELSIF kind='word_addin.session_revoked.v1' THEN
    allowed_metadata := ARRAY['familyId'];
    valid := event->>'outcome'='success'
      AND event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
      AND jsonb_typeof(metadata->'familyId')='string' AND metadata->>'familyId' ~* uuid_re;
  ELSIF kind='word_addin.handoff_ticket_exchange_denied.v1' THEN
    allowed_metadata := ARRAY['reason'];
    valid := event->>'outcome'='failure'
      AND jsonb_typeof(metadata->'reason')='string'
      AND metadata->>'reason' IN ('expired','replay','binding','validation','session','membership','rate_limited','unavailable');
  ELSE
    allowed_metadata := ARRAY['reason'];
    valid := event->>'outcome'='failure'
      AND jsonb_typeof(metadata->'reason')='string'
      AND metadata->>'reason' IN ('expired','replay','revoked','session','membership','validation','rate_limited','unavailable');
  END IF;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
END $$;
