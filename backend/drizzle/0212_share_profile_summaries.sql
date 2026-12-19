-- F Track B: share-management responses need member profile facts, but
-- lexon_app deliberately has no name/email columns on auth.user. These narrow
-- definers expose profile facts only for rows of a resource whose shares the
-- current tenant owner can already manage; departed members keep their email
-- while display_name becomes NULL.
CREATE FUNCTION ops.lexon_workflow_share_summaries(input_org_id uuid, input_workflow_id uuid, input_user_id uuid)
RETURNS TABLE(user_id uuid,email text,display_name text,role text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_workflow_id IS NULL
    OR ops.lexon_workflow_access(input_org_id,input_workflow_id,input_user_id)<>'owner'
  THEN RETURN; END IF;
  RETURN QUERY
    SELECT s.user_id,coalesce(u.email,''),
      CASE WHEN ops.lexon_org_member(input_org_id,s.user_id) THEN u.name ELSE NULL END,
      s.role,s.created_at
    FROM app.workflow_shares s
    LEFT JOIN auth."user" u ON u.id=s.user_id
    WHERE s.org_id=input_org_id AND s.workflow_id=input_workflow_id
    ORDER BY s.user_id;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_workflow_share_summaries(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_workflow_share_summaries(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.lexon_skill_share_summaries(input_org_id uuid, input_skill_id uuid, input_user_id uuid)
RETURNS TABLE(user_id uuid,email text,display_name text,role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_skill_id IS NULL
    OR ops.lexon_skill_access(input_org_id,input_skill_id,input_user_id)<>'owner'
  THEN RETURN; END IF;
  RETURN QUERY
    SELECT s.user_id,coalesce(u.email,''),
      CASE WHEN ops.lexon_org_member(input_org_id,s.user_id) THEN u.name ELSE NULL END,
      s.role
    FROM app.skill_shares s
    LEFT JOIN auth."user" u ON u.id=s.user_id
    WHERE s.org_id=input_org_id AND s.skill_id=input_skill_id
    ORDER BY s.user_id;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_skill_share_summaries(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_skill_share_summaries(uuid,uuid,uuid) TO lexon_app;
