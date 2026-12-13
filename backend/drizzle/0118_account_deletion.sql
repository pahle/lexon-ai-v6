CREATE OR REPLACE FUNCTION auth.lexon_protect_personal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE owner_id uuid;
BEGIN
  IF current_setting('ops.account_deletion',true)='on' THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'organization' THEN
    IF OLD.kind = 'personal' AND (TG_OP = 'DELETE' OR NEW IS DISTINCT FROM OLD) THEN
      RAISE EXCEPTION 'Personal organization is immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_TABLE_NAME = 'member' THEN
    IF TG_OP <> 'INSERT' THEN
      SELECT personal_owner_id INTO owner_id FROM auth.organization WHERE id = OLD.organization_id;
      IF owner_id IS NOT NULL AND (TG_OP = 'DELETE' OR NEW IS DISTINCT FROM OLD) THEN
        RAISE EXCEPTION 'Personal membership is immutable' USING ERRCODE = '23514';
      END IF;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT personal_owner_id INTO owner_id FROM auth.organization WHERE id = NEW.organization_id;
      IF owner_id IS NOT NULL AND (NEW.user_id <> owner_id OR NEW.role <> 'owner') THEN
        RAISE EXCEPTION 'Personal membership must be its owner' USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'invitation' THEN
    IF EXISTS (SELECT 1 FROM auth.organization WHERE id = NEW.organization_id AND kind = 'personal') THEN
      RAISE EXCEPTION 'Personal invitations are forbidden' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION auth.lexon_protect_personal() FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.organization_deletion_destroy_key(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  UPDATE app.organization_keys SET destroyed_at=clock_timestamp()
   WHERE org_id=p_org AND destroyed_at IS NULL;
  RETURN NOT EXISTS (SELECT 1 FROM app.organization_keys WHERE org_id=p_org)
    OR EXISTS (SELECT 1 FROM app.organization_keys WHERE org_id=p_org AND destroyed_at IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_destroy_key(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_destroy_key(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.account_deletion_execute(
  p_user uuid,p_deletion_id uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  personal_org uuid;
  user_email text;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'account deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF p_user IS NULL OR p_deletion_id IS NULL OR p_now IS NULL THEN
    RAISE EXCEPTION 'invalid account deletion input' USING ERRCODE='22023';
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

  -- Personal-org content converges through the same registered organization
  -- deletion lane before identity rows are erased. If delegated cleanup has
  -- not converged, the transaction fails closed and nothing is deleted.
  PERFORM ops.organization_deletion_initialize(personal_org,p_user,p_now,p_queue_prefix);
  IF NOT ops.organization_deletion_cleanup(personal_org) THEN
    RAISE EXCEPTION 'account personal cleanup pending' USING ERRCODE='CLP01';
  END IF;
  IF NOT ops.organization_deletion_destroy_key(personal_org) THEN
    RAISE EXCEPTION 'account personal key destruction unverified' USING ERRCODE='KEY01';
  END IF;

  PERFORM set_config('ops.account_deletion','on',true);
  DELETE FROM auth.member WHERE organization_id=personal_org AND user_id=p_user;
  DELETE FROM auth.organization WHERE id=personal_org;
  DELETE FROM auth.member WHERE user_id=p_user;
  DELETE FROM auth.verification WHERE identifier=user_email;
  DELETE FROM auth."user" WHERE id=p_user;

  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
    VALUES(personal_org,p_deletion_id,2,'account',p_user,'[]'::jsonb,'[]'::jsonb,
      '[]'::jsonb,'[]'::jsonb,p_user,'account_delete',p_now);
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,metadata)
    VALUES(gen_random_uuid(),1,'account.deletion_completed.v1',p_now,'success',
      jsonb_build_object('deletionJobId',p_deletion_id));
END $$;
REVOKE ALL ON FUNCTION ops.account_deletion_execute(uuid,uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.account_deletion_execute(uuid,uuid,timestamptz,text) TO lexon_app;
