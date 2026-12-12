CREATE INDEX audit_events_actor_time ON ops.audit_events(actor_user_id,occurred_at,event_id);
CREATE INDEX audit_events_subject_time ON ops.audit_events(subject_user_id,occurred_at,event_id);
CREATE INDEX audit_events_org_time ON ops.audit_events(org_id,occurred_at,event_id);
CREATE INDEX audit_events_org_type_time ON ops.audit_events(org_id,type,occurred_at,event_id);
--> statement-breakpoint
ALTER TABLE ops.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_insert_trusted_writer ON ops.audit_events FOR INSERT TO lexon_app, lexon_migrator
  WITH CHECK (true);
CREATE POLICY audit_actor_subject_select ON ops.audit_events FOR SELECT TO lexon_app
  USING (
    actor_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR subject_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR (
      org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id', true), '')::uuid)
    )
  );
CREATE POLICY audit_migration_service_select ON ops.audit_events FOR SELECT TO lexon_migrator
  USING (true);
GRANT SELECT ON ops.audit_events TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_deny_audit_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only' USING ERRCODE = '23514';
END $$;
REVOKE ALL ON FUNCTION auth.lexon_deny_audit_mutation() FROM PUBLIC;
CREATE TRIGGER lexon_deny_audit_update BEFORE UPDATE ON ops.audit_events
  FOR EACH ROW EXECUTE FUNCTION auth.lexon_deny_audit_mutation();
CREATE TRIGGER lexon_deny_audit_delete BEFORE DELETE ON ops.audit_events
  FOR EACH ROW EXECUTE FUNCTION auth.lexon_deny_audit_mutation();
CREATE TRIGGER lexon_deny_audit_truncate BEFORE TRUNCATE ON ops.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION auth.lexon_deny_audit_mutation();
--> statement-breakpoint
CREATE FUNCTION ops.lexon_audit_actor_search(p_org uuid,p_actor uuid,p_query text,p_limit integer)
RETURNS TABLE(user_id uuid,name text,email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog,auth,ops,pg_temp AS $$
BEGIN
  IF NOT ops.lexon_org_owner_admin(p_org,p_actor) THEN RETURN; END IF;
  RETURN QUERY
    SELECT u.id,u.name,u.email
    FROM auth."user" u
    JOIN auth.member m ON m.user_id=u.id AND m.organization_id=p_org
    WHERE (
      coalesce(p_query,'')=''
      OR u.id::text=lower(p_query)
      OR position(lower(p_query) in lower(u.name))>0
      OR position(lower(p_query) in lower(u.email))>0
    )
    ORDER BY lower(u.name),u.id
    LIMIT greatest(1,least(coalesce(p_limit,20),50));
END $$;
REVOKE ALL ON FUNCTION ops.lexon_audit_actor_search(uuid,uuid,text,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_audit_actor_search(uuid,uuid,text,integer) TO lexon_app;
