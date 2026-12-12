CREATE FUNCTION ops.personal_export_claim_next(p_now timestamptz)
RETURNS TABLE(id uuid,user_id uuid,storage_org_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'personal export claiming requires service lane' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  WITH candidate AS (
    SELECT j.id FROM app.personal_export_jobs j
    WHERE j.status='queued' ORDER BY j.created_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED
  ), updated AS (
    UPDATE app.personal_export_jobs j SET status='running',started_at=p_now
    WHERE j.id IN (SELECT candidate.id FROM candidate)
    RETURNING j.id,j.user_id,j.storage_org_id
  ) SELECT * FROM updated;
END $$;
REVOKE ALL ON FUNCTION ops.personal_export_claim_next(timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.personal_export_claim_next(timestamptz) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.personal_export_profile(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,auth,ops,pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'personal export profile requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT jsonb_build_object('id',u.id,'name',u.name,'email',u.email,
    'emailVerified',u.email_verified,'createdAt',u.created_at)
    INTO result FROM auth."user" u WHERE u.id=p_user;
  RETURN coalesce(result,'null'::jsonb);
END $$;
REVOKE ALL ON FUNCTION ops.personal_export_profile(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.personal_export_profile(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.personal_export_expired(p_now timestamptz)
RETURNS TABLE(id uuid,user_id uuid,storage_org_id uuid,object_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'personal export expiry requires service lane' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
    SELECT j.id,j.user_id,j.storage_org_id,j.object_key FROM app.personal_export_jobs j
    WHERE j.status='completed' AND j.expires_at<=p_now AND j.object_key IS NOT NULL
    ORDER BY j.expires_at,j.id LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION ops.personal_export_expired(timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.personal_export_expired(timestamptz) TO lexon_app;
