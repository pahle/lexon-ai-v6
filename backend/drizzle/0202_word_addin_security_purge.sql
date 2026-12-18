-- F19 task 10: bounded purge of security artifacts (spec §4.10/F18
-- convergence). Runtime DELETE is revoked on both tables, so cleanup flows
-- exclusively through these narrow security-definer primitives — expired or
-- consumed tickets and expired or revoked refresh grants vanish without
-- orphan rows. Hash-only storage means purge never touches credential
-- material; the row IS the security artifact.
CREATE FUNCTION ops.lexon_addin_purge_expired_handoff_tickets()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  purged integer;
BEGIN
  DELETE FROM app.word_addin_handoff_tickets t
    WHERE t.expires_at<=clock_timestamp()
       OR t.consumed_at IS NOT NULL;
  GET DIAGNOSTICS purged=ROW_COUNT;
  RETURN purged;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_addin_purge_expired_handoff_tickets() FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_addin_purge_expired_handoff_tickets() TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.lexon_addin_purge_expired_refresh_grants()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  purged integer;
BEGIN
  DELETE FROM app.word_addin_refresh_grants g
    WHERE g.expires_at<=clock_timestamp()
       OR g.revoked_at IS NOT NULL;
  GET DIAGNOSTICS purged=ROW_COUNT;
  RETURN purged;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_addin_purge_expired_refresh_grants() FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_addin_purge_expired_refresh_grants() TO lexon_app;
