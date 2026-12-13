CREATE FUNCTION ops.organization_deletion_cleanup_ready(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  RETURN NOT EXISTS (SELECT 1 FROM app.document_deletion_work WHERE org_id=p_org)
    AND NOT EXISTS (SELECT 1 FROM app.chat_deletion_work WHERE org_id=p_org AND phase<>'complete')
    AND NOT EXISTS (
      SELECT 1 FROM app.audit_export_jobs
      WHERE (org_id=p_org OR requester_org_id=p_org) AND status IN ('queued','running')
    )
    AND NOT EXISTS (
      SELECT 1 FROM app.personal_export_jobs
      WHERE storage_org_id=p_org AND status IN ('queued','running')
    );
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_cleanup_ready(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_cleanup_ready(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_export_object_keys(p_org uuid)
RETURNS TABLE(object_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization export cleanup requires service lane' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
    SELECT key FROM (
      SELECT coalesce(j.object_key,'audit-exports/'||j.requester_org_id::text||'/'||j.export_id::text||'.csv') AS key
      FROM app.audit_export_jobs j
      WHERE j.org_id=p_org OR j.requester_org_id=p_org
      UNION
      SELECT coalesce(j.object_key,'personal-exports/'||j.user_id::text||'/'||j.id::text||'.zip')
      FROM app.personal_export_jobs j
      WHERE j.storage_org_id=p_org
    ) keys ORDER BY key;
END $$;
REVOKE ALL ON FUNCTION ops.organization_export_object_keys(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_export_object_keys(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_ready(p_user uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE personal_org uuid;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  IF personal_org IS NULL THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM app.lifecycle_deletion_work lw
    JOIN app.chat_deletion_work cw ON cw.org_id=lw.org_id AND cw.chat_id=lw.resource_id
    WHERE lw.basis='account_delete' AND lw.resource_type='chat'
      AND lw.actor_user_id=p_user AND cw.phase<>'complete'
  ) OR EXISTS (
    SELECT 1 FROM app.personal_export_jobs
    WHERE user_id=p_user AND status IN ('queued','running')
  ) OR EXISTS (
    SELECT 1 FROM app.audit_export_jobs
    WHERE requester_user_id=p_user AND scope='personal' AND status IN ('queued','running')
  ) THEN
    RETURN false;
  END IF;
  RETURN ops.organization_deletion_cleanup_ready(personal_org);
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_ready(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_ready(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_export_object_keys(p_user uuid)
RETURNS TABLE(object_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE personal_org uuid;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account export cleanup requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  RETURN QUERY
    SELECT key FROM (
      SELECT coalesce(j.object_key,'personal-exports/'||j.user_id::text||'/'||j.id::text||'.zip') AS key
      FROM app.personal_export_jobs j
      WHERE j.user_id=p_user OR (personal_org IS NOT NULL AND j.storage_org_id=personal_org)
      UNION
      SELECT coalesce(j.object_key,'audit-exports/'||j.requester_org_id::text||'/'||j.export_id::text||'.csv')
      FROM app.audit_export_jobs j
      WHERE (j.requester_user_id=p_user AND j.scope='personal')
        OR (personal_org IS NOT NULL AND (j.requester_org_id=personal_org OR j.org_id=personal_org))
    ) keys ORDER BY key;
END $$;
REVOKE ALL ON FUNCTION ops.account_export_object_keys(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_export_object_keys(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_delete_export_rows(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE personal_org uuid;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account export cleanup requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  DELETE FROM app.personal_export_jobs
   WHERE user_id=p_user OR (personal_org IS NOT NULL AND storage_org_id=personal_org);
  DELETE FROM app.audit_export_jobs
   WHERE (requester_user_id=p_user AND scope='personal')
     OR (personal_org IS NOT NULL AND (requester_org_id=personal_org OR org_id=personal_org));
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.account_deletion_delete_export_rows(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_delete_export_rows(uuid) TO lexon_app;
