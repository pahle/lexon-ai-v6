-- F19 task 4: single-use authentication handoff tickets for the Word add-in.
-- The web session mints a ticket bound to user, source cookie session,
-- selected organization, and the client nonce/state; the add-in dialog returns
-- it exactly once in exchange for a bearer session. Raw tickets are 256-bit
-- random values known only to the client; rows carry SHA-256 hashes only.
-- Direct runtime access is limited to context-bound insert/select (issuance
-- and audit); consumption is atomic and exclusively through the security
-- definer below so reuse, expiry, and wrong hashes fail closed uniformly.
CREATE TABLE app.word_addin_handoff_tickets (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  source_session_id text NOT NULL CHECK (char_length(source_session_id) BETWEEN 1 AND 256),
  ticket_hash bytea NOT NULL CHECK (octet_length(ticket_hash)=32),
  state_hash bytea NOT NULL CHECK (octet_length(state_hash)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  PRIMARY KEY (org_id,id),
  CONSTRAINT word_addin_handoff_tickets_unique_hash UNIQUE (ticket_hash),
  CONSTRAINT word_addin_handoff_tickets_ttl CHECK (expires_at>created_at AND expires_at<=created_at+interval '60 seconds')
);
ALTER TABLE app.word_addin_handoff_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.word_addin_handoff_tickets FORCE ROW LEVEL SECURITY;
CREATE INDEX word_addin_handoff_tickets_user ON app.word_addin_handoff_tickets(org_id,user_id,created_at DESC);
--> statement-breakpoint
-- Issuance and audit visibility are bound to the active tenant context; the
-- runtime role can never read or write rows for another organization or user,
-- and can never update or delete rows directly at all.
CREATE POLICY word_addin_handoff_tickets_select ON app.word_addin_handoff_tickets FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY word_addin_handoff_tickets_insert ON app.word_addin_handoff_tickets FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY word_addin_handoff_tickets_internal ON app.word_addin_handoff_tickets FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.word_addin_handoff_tickets TO lexon_app;
-- Foundation default privileges grant the runtime role full DML on new app
-- tables; ticket rows must be immutable outside the consumption definer.
REVOKE UPDATE,DELETE ON app.word_addin_handoff_tickets FROM lexon_app;
--> statement-breakpoint
-- Atomic consumption. The exchange is pre-authentication, so no tenant
-- context exists yet; instead the definer is the only execution path, reuses
-- nothing, and returns the bound facts exactly once. One UPDATE … RETURNING
-- claims the row atomically: concurrent consumption races single-winner, and
-- wrong hashes, expired rows, and replays all return nothing identically.
CREATE FUNCTION ops.lexon_addin_consume_handoff_ticket(input_ticket_hash bytea)
RETURNS TABLE(org_id uuid, id uuid, user_id uuid, source_session_id text, state_hash bytea)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  IF input_ticket_hash IS NULL OR octet_length(input_ticket_hash)<>32 THEN
    RETURN;
  END IF;
  RETURN QUERY
    UPDATE app.word_addin_handoff_tickets t
      SET consumed_at=clock_timestamp()
      WHERE t.ticket_hash=input_ticket_hash
        AND t.consumed_at IS NULL
        AND t.expires_at>clock_timestamp()
      RETURNING t.org_id,t.id,t.user_id,t.source_session_id,t.state_hash;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_addin_consume_handoff_ticket(bytea) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_addin_consume_handoff_ticket(bytea) TO lexon_app;
--> statement-breakpoint
-- F19 audit admission: the two handoff-ticket event types join the validator
-- chain, mirroring the established extension pattern. The issued event proves
-- success binding facts with only the row id as correlation — no ticket,
-- state, hash, or bearer material may appear in metadata by construction.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0200;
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
  IF event->>'type' NOT IN ('word_addin.handoff_ticket_issued.v1','word_addin.handoff_ticket_issue_denied.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0200(event);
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

  IF event->>'type' = 'word_addin.handoff_ticket_issued.v1' THEN
    allowed_metadata := ARRAY['ticketId'];
    valid := event->>'outcome'='success'
      AND event ?& ARRAY['orgId','actorUserId','subjectUserId','sessionId']
      AND jsonb_typeof(metadata->'ticketId')='string'
      AND metadata->>'ticketId' ~* uuid_re;
  ELSE
    allowed_metadata := ARRAY['reason'];
    valid := event->>'outcome'='failure'
      AND jsonb_typeof(metadata->'reason')='string'
      AND metadata->>'reason' IN ('channel','validation','rate_limited');
  END IF;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
END $$;
