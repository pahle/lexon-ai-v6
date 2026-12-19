-- C1 review F20: document uploader display names are resolved server-side
-- through a narrow org-member definer. The application role never receives
-- broad auth.user reads; departed uploaders simply produce no row.
CREATE FUNCTION ops.lexon_member_display_names(p_org_id uuid,p_user_ids uuid[])
RETURNS TABLE(user_id uuid,name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
  SELECT u.id,u.name
  FROM auth."user" u
  JOIN auth.member m ON m.user_id=u.id AND m.organization_id=p_org_id
  WHERE p_org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_org_member(p_org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
    AND u.id=ANY(COALESCE(p_user_ids,'{}'::uuid[]))
  ORDER BY u.id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.lexon_member_display_names(uuid,uuid[]) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_member_display_names(uuid,uuid[]) TO lexon_app;
