CREATE FUNCTION ops.lifecycle_ledger_append_v2(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis text,p_object_keys jsonb,p_stream_keys jsonb,p_cache_keys jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $$
DECLARE ledger_id uuid := gen_random_uuid();
BEGIN
  IF p_org IS NULL OR p_actor IS NULL OR p_resource_id IS NULL
    OR p_resource_type NOT IN ('chat','workflow','project','account','organization','ai_run_artifacts','document')
    OR p_basis NOT IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention') THEN
    RETURN NULL;
  END IF;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
    VALUES (p_org,ledger_id,2,p_resource_type,p_resource_id,'[]'::jsonb,coalesce(p_object_keys,'[]'::jsonb),coalesce(p_stream_keys,'[]'::jsonb),coalesce(p_cache_keys,'[]'::jsonb),p_actor,p_basis);
  RETURN ledger_id;
END $$;
REVOKE ALL ON FUNCTION ops.lifecycle_ledger_append_v2(uuid,uuid,text,uuid,text,jsonb,jsonb,jsonb) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lifecycle_ledger_append_v2(uuid,uuid,text,uuid,text,jsonb,jsonb,jsonb) TO lexon_app;
