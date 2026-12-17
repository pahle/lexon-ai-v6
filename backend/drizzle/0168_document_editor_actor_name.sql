-- F14 task 8: AI revision attribution names the acting user without granting
-- the application role broad auth.user reads. The definer is exact-current-
-- user only; absent/mismatched tenant context returns NULL rather than
-- enumerating or exposing another user's profile.
CREATE FUNCTION auth.lexon_current_user_display_name(input_org_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; display text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user THEN RETURN NULL; END IF;
  SELECT u.name INTO display FROM auth."user" u WHERE u.id=input_user_id;
  RETURN display;
END $$;
REVOKE ALL ON FUNCTION auth.lexon_current_user_display_name(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION auth.lexon_current_user_display_name(uuid,uuid) TO lexon_app;
