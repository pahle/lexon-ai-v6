-- F9 S2: extend the four-argument actor-facts definer with the memory
-- capability inputs. The output columns are facts only — never memory text.
-- PostgreSQL cannot CREATE OR REPLACE a function when the new OUT columns
-- change its return type, so the four-argument implementation is dropped and
-- recreated atomically by the migration with the 0044 behavior preserved.
DROP FUNCTION auth.lexon_ai_actor_facts(uuid,uuid,uuid,uuid);
CREATE FUNCTION auth.lexon_ai_actor_facts(
  input_org_id uuid, input_user_id uuid,
  input_run_id uuid, input_chat_id uuid
)
RETURNS TABLE (
  actor_user_id uuid,
  email_verified boolean,
  banned boolean,
  two_factor_enabled boolean,
  membership_role text,
  organization_kind text,
  organization_state text,
  require2fa boolean,
  initiating_user_id uuid,
  initiating_session_id uuid,
  initiating_mfa_verified_at timestamptz,
  project_id uuid,
  owner_project_role text,
  owner_denied boolean,
  personal_memory_enabled boolean,
  matter_memory_enabled boolean,
  active_share_count integer,
  project_member_count integer
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  base record;
  run_row app.ai_runs%ROWTYPE;
  chat_row record;
  chat_ref uuid;
  project_owner uuid;
  project_found boolean;
BEGIN
  SELECT * INTO base FROM auth.lexon_ai_actor_facts(input_org_id,input_user_id);
  IF NOT FOUND THEN RETURN; END IF;
  initiating_user_id:=input_user_id;
  initiating_session_id:=NULL;
  initiating_mfa_verified_at:=NULL;
  project_id:=NULL;
  owner_project_role:=NULL;
  owner_denied:=false;
  personal_memory_enabled:=true;
  matter_memory_enabled:=false;
  active_share_count:=0;
  project_member_count:=0;
  chat_ref:=input_chat_id;
  IF input_run_id IS NOT NULL THEN
    SELECT * INTO run_row FROM app.ai_runs r
     WHERE r.org_id=input_org_id AND r.id=input_run_id;
    IF NOT FOUND THEN RETURN; END IF;
    initiating_user_id:=run_row.initiating_user_id;
    initiating_session_id:=run_row.initiating_session_id;
    initiating_mfa_verified_at:=run_row.initiating_mfa_verified_at;
    IF jsonb_typeof(run_row.resolved_config->'resourceIds')='array'
      AND jsonb_array_length(run_row.resolved_config->'resourceIds')=1
      AND (run_row.resolved_config->'resourceIds'->>0) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
      chat_ref:=(run_row.resolved_config->'resourceIds'->>0)::uuid;
    END IF;
  END IF;
  -- Absent settings rows mean enabled. The personal setting belongs to the
  -- run/chat initiating user, matching the owner-standing facts above.
  SELECT COALESCE((SELECT s.enabled FROM app.memory_settings s
    WHERE s.org_id=input_org_id AND s.scope='user'
      AND s.user_id=initiating_user_id),true)
    INTO personal_memory_enabled;
  IF chat_ref IS NOT NULL THEN
    -- chat_shares rows are the complete active read-only share lifecycle:
    -- revocation/removal deletes the row (0043/0048), so row count is the
    -- active share count.
    SELECT count(*)::integer INTO active_share_count FROM app.chat_shares s
     WHERE s.org_id=input_org_id AND s.chat_id=chat_ref;
    SELECT c.project_id,c.owner_user_id INTO chat_row FROM app.chats c
     WHERE c.org_id=input_org_id AND c.id=chat_ref;
    IF FOUND AND chat_row.project_id IS NOT NULL THEN
      project_id:=chat_row.project_id;
      SELECT COALESCE((SELECT s.enabled FROM app.memory_settings s
        WHERE s.org_id=input_org_id AND s.scope='project'
          AND s.project_id=chat_row.project_id),true)
        INTO matter_memory_enabled;
      SELECT p.owner_user_id INTO project_owner FROM app.projects p
       WHERE p.org_id=input_org_id AND p.id=chat_row.project_id;
      project_found:=FOUND;
      IF project_found THEN
        -- project_members stores only viewer/editor rows. The audience fact
        -- is the effective human count, so include the project owner while
        -- guarding against a stray owner row being counted twice.
        SELECT (1+count(*) FILTER (WHERE m.user_id<>project_owner))::integer
          INTO project_member_count
          FROM app.project_members m
         WHERE m.org_id=input_org_id AND m.project_id=chat_row.project_id;
      END IF;
      -- The CHAT OWNER's standing, not the caller's: lexon_project_access
      -- binds the caller claim, so the probe is expanded inline (org member,
      -- deny beats standing, then owner/member rows — the §4.2 order).
      owner_denied:=ops.lexon_project_denied(input_org_id,chat_row.project_id,
        chat_row.owner_user_id);
      IF ops.lexon_org_member(input_org_id,chat_row.owner_user_id)
        AND NOT owner_denied THEN
        IF project_found AND project_owner=chat_row.owner_user_id THEN
          owner_project_role:='owner';
        ELSE
          SELECT m.role INTO owner_project_role FROM app.project_members m
           WHERE m.org_id=input_org_id AND m.project_id=chat_row.project_id
             AND m.user_id=chat_row.owner_user_id;
        END IF;
      END IF;
    END IF;
  END IF;
  actor_user_id:=base.actor_user_id;
  email_verified:=base.email_verified;
  banned:=base.banned;
  two_factor_enabled:=base.two_factor_enabled;
  membership_role:=base.membership_role;
  organization_kind:=base.organization_kind;
  organization_state:=base.organization_state;
  require2fa:=base.require2fa;
  RETURN NEXT;
END $$;
REVOKE ALL ON FUNCTION auth.lexon_ai_actor_facts(uuid,uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION auth.lexon_ai_actor_facts(uuid,uuid,uuid,uuid) TO lexon_app;
