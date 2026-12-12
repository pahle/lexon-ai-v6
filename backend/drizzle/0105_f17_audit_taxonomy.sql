-- F17: admit quota, reconciliation, and audit-export vocabulary. The closed
-- metadata whitelists carry ids, enum/count/decimal-string facts only;
-- prompts, content, names, emails, and search text remain structurally
-- inadmissible. modules/audit/audit-event.ts is the application-side twin.
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0105;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  decimal_re CONSTANT text := '^(0|[1-9][0-9]*)(\.[0-9]+)?$';
BEGIN
  IF event->>'type' NOT IN (
    'organization.quota_changed.v1','organization.quota_admission.v1',
    'usage.reconciliation_completed.v1','audit.export_requested.v1',
    'audit.export_finished.v1','audit.export_downloaded.v1'
  ) THEN
    PERFORM auth.lexon_validate_audit_pre_0105(event);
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
    WHEN 'organization.quota_changed.v1' THEN
      allowed_metadata := ARRAY['action','previousMonthlyCreditLimit','monthlyCreditLimit'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'action' IN ('set','raised','lowered','cleared')
        AND (metadata->'previousMonthlyCreditLimit' IS NULL OR jsonb_typeof(metadata->'previousMonthlyCreditLimit')='null'
          OR (jsonb_typeof(metadata->'previousMonthlyCreditLimit')='string' AND metadata->>'previousMonthlyCreditLimit' ~ decimal_re AND octet_length(metadata->>'previousMonthlyCreditLimit')<=64))
        AND (metadata->'monthlyCreditLimit' IS NULL OR jsonb_typeof(metadata->'monthlyCreditLimit')='null'
          OR (jsonb_typeof(metadata->'monthlyCreditLimit')='string' AND metadata->>'monthlyCreditLimit' ~ decimal_re AND octet_length(metadata->>'monthlyCreditLimit')<=64));
    WHEN 'organization.quota_admission.v1' THEN
      allowed_metadata := ARRAY['outcome','usageCredits','monthlyCreditLimit','ratioBasisPoints','thresholdBasisPoints','runId'];
      valid := event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'outcome' IN ('warning','blocked')
        AND ((metadata->>'outcome'='warning' AND event->>'outcome'='success')
          OR (metadata->>'outcome'='blocked' AND event->>'outcome'='refused'))
        AND jsonb_typeof(metadata->'usageCredits')='string' AND metadata->>'usageCredits' ~ decimal_re
        AND jsonb_typeof(metadata->'monthlyCreditLimit')='string' AND metadata->>'monthlyCreditLimit' ~ decimal_re
        AND jsonb_typeof(metadata->'ratioBasisPoints')='number'
        AND (metadata->>'ratioBasisPoints')::numeric BETWEEN 0 AND 1000000
        AND metadata->>'thresholdBasisPoints'='8000'::jsonb
        AND (NOT (metadata ? 'runId') OR (jsonb_typeof(metadata->'runId')='string' AND metadata->>'runId' ~* uuid_re));
    WHEN 'usage.reconciliation_completed.v1' THEN
      allowed_metadata := ARRAY['sweepId','scanned','backfilled','failed','skipped','errorCode'];
      valid := event ?& ARRAY['orgId','actorUserId']
        AND event->>'outcome' IN ('success','failure')
        AND jsonb_typeof(metadata->'sweepId')='string' AND metadata->>'sweepId' ~* uuid_re
        AND jsonb_typeof(metadata->'scanned')='number' AND (metadata->>'scanned')::numeric BETWEEN 0 AND 1000000
        AND jsonb_typeof(metadata->'backfilled')='number' AND (metadata->>'backfilled')::numeric BETWEEN 0 AND 1000000
        AND jsonb_typeof(metadata->'failed')='number' AND (metadata->>'failed')::numeric BETWEEN 0 AND 1000000
        AND jsonb_typeof(metadata->'skipped')='number' AND (metadata->>'skipped')::numeric BETWEEN 0 AND 1000000
        AND (NOT (metadata ? 'errorCode') OR (jsonb_typeof(metadata->'errorCode')='string' AND metadata->>'errorCode' ~ '^[a-z][a-z0-9_]{0,63}$'));
    WHEN 'audit.export_requested.v1' THEN
      allowed_metadata := ARRAY['exportId','scope','filterKinds','actorFilter','rowLimitVersion'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'exportId')='string' AND metadata->>'exportId' ~* uuid_re
        AND metadata->>'scope' IN ('personal','organization')
        AND jsonb_typeof(metadata->'filterKinds')='array'
        AND (SELECT count(*) FROM jsonb_array_elements_text(metadata->'filterKinds') x WHERE x IN ('type','category','outcome','from','to','actor')) = jsonb_array_length(metadata->'filterKinds')
        AND jsonb_typeof(metadata->'actorFilter')='boolean'
        AND metadata->>'rowLimitVersion'='1'::jsonb;
    WHEN 'audit.export_finished.v1' THEN
      allowed_metadata := ARRAY['exportId','scope','status','rowCount','byteCount','errorCode'];
      valid := event ?& ARRAY['orgId','actorUserId']
        AND event->>'outcome' IN ('success','failure')
        AND jsonb_typeof(metadata->'exportId')='string' AND metadata->>'exportId' ~* uuid_re
        AND metadata->>'scope' IN ('personal','organization')
        AND metadata->>'status' IN ('completed','failed')
        AND ((metadata->>'status'='completed' AND event->>'outcome'='success'
            AND jsonb_typeof(metadata->'rowCount')='number' AND jsonb_typeof(metadata->'byteCount')='number')
          OR (metadata->>'status'='failed' AND event->>'outcome'='failure'
            AND jsonb_typeof(metadata->'errorCode')='string' AND metadata->>'errorCode' ~ '^[a-z][a-z0-9_]{0,63}$'));
    WHEN 'audit.export_downloaded.v1' THEN
      allowed_metadata := ARRAY['exportId','scope','byteCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'exportId')='string' AND metadata->>'exportId' ~* uuid_re
        AND metadata->>'scope' IN ('personal','organization')
        AND jsonb_typeof(metadata->'byteCount')='number' AND (metadata->>'byteCount')::numeric BETWEEN 0 AND 2147483647;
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
