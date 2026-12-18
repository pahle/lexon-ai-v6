-- F19 task 10: account deletion converges the user's add-in machine
-- credentials across every organization. The artifacts are personal
-- security rows (org-composite keyed for tenant isolation but owned by the
-- user's credential lifecycle), not organization work.
ALTER FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) RENAME TO account_deletion_begin_pre_0205;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_begin(
  p_user uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  personal_org uuid;
  user_email text;
  chat app.chats%ROWTYPE;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT email INTO user_email FROM auth."user" WHERE id=p_user FOR UPDATE;
  IF user_email IS NULL THEN RAISE EXCEPTION 'account missing' USING ERRCODE='22023'; END IF;
  IF EXISTS (
    SELECT 1 FROM auth.member m
    JOIN auth.organization o ON o.id=m.organization_id
    WHERE m.user_id=p_user AND m.role='owner' AND o.kind='team' AND o.state='active'
      AND NOT EXISTS (SELECT 1 FROM auth.member other WHERE other.organization_id=m.organization_id
        AND other.role='owner' AND other.user_id<>p_user)
  ) THEN
    RAISE EXCEPTION 'sole team owner' USING ERRCODE='SLO01';
  END IF;
  SELECT id INTO personal_org FROM auth.organization WHERE personal_owner_id=p_user AND kind='personal';
  IF personal_org IS NULL THEN RAISE EXCEPTION 'personal organization missing' USING ERRCODE='22023'; END IF;

  -- Personal workspace content uses the same organization resource fanout.
  PERFORM ops.organization_deletion_initialize(personal_org,p_user,p_now,p_queue_prefix);

  -- Standalone chats remain owner-private even when created inside a team;
  -- they are personal cross-organization resources and therefore use the
  -- account-delete lane. Project-bound chats are organization work and are
  -- preserved through survivor reassignment in finalize.
  FOR chat IN SELECT * FROM app.chats
    WHERE owner_user_id=p_user AND project_id IS NULL AND org_id<>personal_org
      AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    PERFORM ops.lifecycle_chat_delete_service(chat.org_id,chat.id,p_user,p_now,p_queue_prefix,'account_delete');
  END LOOP;

  -- Strictly personal row-only resources are deleted immediately. Organization
  -- workflows, matter memory, library documents, projects, and project-bound
  -- chats deliberately survive as organization work.
  DELETE FROM app.memory_items WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.memory_settings WHERE scope='user' AND user_id=p_user;
  DELETE FROM app.quick_actions WHERE user_id=p_user;
  DELETE FROM app.workflow_shares WHERE user_id=p_user;
  DELETE FROM app.workflow_shares ws USING app.workflows w
   WHERE ws.org_id=w.org_id AND ws.workflow_id=w.id
     AND w.scope='personal' AND w.created_by=p_user;
  DELETE FROM app.workflows WHERE scope='personal' AND created_by=p_user;
  -- F21: skills mirror the workflow discipline. Text-keyed pins and
  -- preferences (including other users' enablement rows on shared personal
  -- skills) are swept before the skill rows they name disappear; shares on
  -- the skills themselves cascade by FK.
  DELETE FROM app.skill_shares WHERE user_id=p_user;
  DELETE FROM app.matter_pinned_skills ps USING app.skills s
   WHERE ps.org_id=s.org_id AND ps.skill_key='custom:'||s.id::text
     AND s.scope='personal' AND s.owner_user_id=p_user;
  DELETE FROM app.skill_user_preferences sup USING app.skills s
   WHERE sup.org_id=s.org_id AND sup.skill_key='custom:'||s.id::text
     AND s.scope='personal' AND s.owner_user_id=p_user;
  DELETE FROM app.skill_user_preferences WHERE user_id=p_user;
  DELETE FROM app.skills WHERE scope='personal' AND owner_user_id=p_user;

  -- F19: the user's add-in machine credentials are personal security
  -- artifacts, never organization work — they converge with the account in
  -- every organization, exactly like personal memory. Refresh verification
  -- already fails dead accounts closed; this is the zero-orphan hygiene.
  DELETE FROM app.word_addin_refresh_grants WHERE user_id=p_user;
  DELETE FROM app.word_addin_handoff_tickets WHERE user_id=p_user;
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_begin(uuid,timestamptz,text) TO lexon_app;
