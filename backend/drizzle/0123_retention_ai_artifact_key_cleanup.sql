CREATE FUNCTION ops.retention_ai_artifact_key_cleanup_batch(p_limit integer)
RETURNS TABLE(work_id uuid,org_id uuid,stream_keys jsonb,cache_keys jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
  SELECT w.id,w.org_id,l.stream_keys,l.cache_keys
  FROM app.lifecycle_deletion_work w
  JOIN ops.deletion_ledger l
    ON l.org_id=w.org_id AND l.resource_type=w.resource_type AND l.resource_id=w.resource_id
  WHERE w.resource_type='ai_run_artifacts' AND w.status='running'
    AND l.schema_version=2 AND l.cause='ai_results_retention'
    AND p_limit BETWEEN 1 AND 1000
  ORDER BY w.created_at,w.id
  LIMIT p_limit;
$$;
REVOKE ALL ON FUNCTION ops.retention_ai_artifact_key_cleanup_batch(integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.retention_ai_artifact_key_cleanup_batch(integer) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.retention_ai_artifact_key_cleanup_complete(p_org uuid,p_work uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE updated integer;
BEGIN
  UPDATE app.lifecycle_deletion_work
   SET status='completed',completed_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE org_id=p_org AND id=p_work AND resource_type='ai_run_artifacts' AND status='running';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated > 0;
END $$;
REVOKE ALL ON FUNCTION ops.retention_ai_artifact_key_cleanup_complete(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.retention_ai_artifact_key_cleanup_complete(uuid,uuid) TO lexon_app;
