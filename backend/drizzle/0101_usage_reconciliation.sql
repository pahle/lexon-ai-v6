ALTER TABLE app.usage_events
  ADD COLUMN reconciled_at timestamptz,
  ADD COLUMN reconciliation_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN reconciliation_error_code text,
  ADD COLUMN reconciliation_next_attempt_at timestamptz;
ALTER TABLE app.usage_events
  ADD CONSTRAINT usage_events_reconciliation_attempts_check
    CHECK (reconciliation_attempts BETWEEN 0 AND 100),
  ADD CONSTRAINT usage_events_reconciliation_error_code_check
    CHECK (reconciliation_error_code IS NULL OR reconciliation_error_code ~ '^[a-z][a-z0-9_]{0,63}$');
--> statement-breakpoint
CREATE POLICY usage_reconciliation_service_lane ON app.usage_events FOR SELECT TO lexon_migrator
  USING (true);
CREATE POLICY usage_reconciliation_update_service_lane ON app.usage_events FOR UPDATE TO lexon_migrator
  USING (true) WITH CHECK (true);
CREATE INDEX usage_events_reconciliation_candidates
  ON app.usage_events(org_id,coalesce(reconciliation_next_attempt_at,settled_at,created_at),attempt_id)
  WHERE generation_id IS NOT NULL
    AND outcome IN ('succeeded','failed','unknown')
    AND (cost_usd IS NULL OR reported_input_tokens IS NULL OR reported_output_tokens IS NULL);
--> statement-breakpoint
CREATE FUNCTION ops.usage_reconciliation_candidates(p_now timestamptz,p_limit integer)
RETURNS TABLE(org_id uuid,actor_user_id uuid,attempt_id uuid,generation_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT u.org_id,u.actor_user_id,u.attempt_id,u.generation_id
  FROM app.usage_events u
  WHERE u.generation_id IS NOT NULL
    AND u.outcome IN ('succeeded','failed','unknown')
    AND (u.cost_usd IS NULL OR u.reported_input_tokens IS NULL OR u.reported_output_tokens IS NULL)
    AND coalesce(u.reconciliation_next_attempt_at,u.settled_at,u.created_at) <= p_now
  ORDER BY coalesce(u.reconciliation_next_attempt_at,u.settled_at,u.created_at),u.attempt_id
  LIMIT greatest(1,least(p_limit,500));
$$;
--> statement-breakpoint
CREATE FUNCTION ops.usage_reconciliation_claim(p_now timestamptz,p_limit integer,p_claim_until timestamptz)
RETURNS TABLE(org_id uuid,actor_user_id uuid,attempt_id uuid,generation_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT u.attempt_id
    FROM app.usage_events u
    WHERE u.generation_id IS NOT NULL
      AND u.outcome IN ('succeeded','failed','unknown')
      AND (u.cost_usd IS NULL OR u.reported_input_tokens IS NULL OR u.reported_output_tokens IS NULL)
      AND coalesce(u.reconciliation_next_attempt_at,u.settled_at,u.created_at) <= p_now
    ORDER BY coalesce(u.reconciliation_next_attempt_at,u.settled_at,u.created_at),u.attempt_id
    LIMIT greatest(1,least(p_limit,500))
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE app.usage_events u
    SET reconciliation_next_attempt_at=p_claim_until
    FROM candidates c
    WHERE u.attempt_id=c.attempt_id
    RETURNING u.org_id,u.actor_user_id,u.attempt_id,u.generation_id
  )
  SELECT claimed.org_id,claimed.actor_user_id,claimed.attempt_id,claimed.generation_id FROM claimed;
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.usage_reconciliation_apply(
  p_org uuid,p_actor uuid,p_attempt uuid,p_cost text,
  p_input integer,p_output integer,p_cached integer,p_reasoning integer,p_provider text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE updated integer;
BEGIN
  UPDATE app.usage_events u SET
    cost_usd=coalesce(u.cost_usd,p_cost::numeric),
    reported_input_tokens=coalesce(u.reported_input_tokens,p_input),
    reported_output_tokens=coalesce(u.reported_output_tokens,p_output),
    cached_input_tokens=coalesce(u.cached_input_tokens,p_cached),
    reasoning_output_tokens=coalesce(u.reasoning_output_tokens,p_reasoning),
    observed_provider=coalesce(u.observed_provider,p_provider),
    reconciled_at=clock_timestamp(),
    reconciliation_error_code=NULL,
    reconciliation_next_attempt_at=NULL
  WHERE u.org_id=p_org AND u.actor_user_id=p_actor AND u.attempt_id=p_attempt
    AND (u.cost_usd IS NULL OR u.reported_input_tokens IS NULL OR u.reported_output_tokens IS NULL);
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated=1;
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.usage_reconciliation_mark_failure(
  p_org uuid,p_actor uuid,p_attempt uuid,p_error text,p_next timestamptz
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE updated integer;
BEGIN
  UPDATE app.usage_events u SET
    reconciliation_attempts=u.reconciliation_attempts+1,
    reconciliation_error_code=left(p_error,64),
    reconciliation_next_attempt_at=p_next
  WHERE u.org_id=p_org AND u.actor_user_id=p_actor AND u.attempt_id=p_attempt
    AND (u.cost_usd IS NULL OR u.reported_input_tokens IS NULL OR u.reported_output_tokens IS NULL);
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated=1;
END $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.usage_reconciliation_candidates(timestamptz,integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.usage_reconciliation_claim(timestamptz,integer,timestamptz) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.usage_reconciliation_apply(uuid,uuid,uuid,text,integer,integer,integer,integer,text) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.usage_reconciliation_mark_failure(uuid,uuid,uuid,text,timestamptz) TO lexon_app;
