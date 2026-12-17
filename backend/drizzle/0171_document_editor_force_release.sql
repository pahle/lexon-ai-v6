-- F14 follow-up: force-release authority is broader than document-container
-- ownership. Organization owners/admins may clear an editor lock; for matter
-- documents the ethical-wall deny still beats their administrative arm. The definer sees
-- the document/container row through the migrator internal policies, re-binds
-- every input to the service claims, and still returns only a coarse outcome.
-- The access matrix is intentionally evaluated inline: runtime access definers
-- revoke EXECUTE from lexon_migrator, while this security-definer runs as that
-- migration owner to see through forced RLS without widening runtime grants.
CREATE FUNCTION ops.lexon_editor_force_release_lock(
  input_org_id uuid,
  input_project_id uuid,
  input_library_scope text,
  input_library_kind text,
  input_document_id uuid,
  input_user_id uuid
)
RETURNS TABLE(outcome text, holder uuid)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  context_org uuid;
  context_user uuid;
  row_project uuid;
  row_scope text;
  row_kind text;
  row_owner uuid;
  access text;
  allowed boolean;
  released_holder uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_document_id IS NULL THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
    RETURN;
  END IF;

  SELECT d.project_id,d.library_scope,d.library_kind,d.library_owner_user_id
    INTO row_project,row_scope,row_kind,row_owner
    FROM app.documents d
    WHERE d.org_id=input_org_id AND d.id=input_document_id AND d.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
    RETURN;
  END IF;

  IF input_project_id IS NOT NULL THEN
    IF row_project IS DISTINCT FROM input_project_id THEN
      RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
      RETURN;
    END IF;
  ELSIF row_project IS NOT NULL
    OR row_scope IS DISTINCT FROM input_library_scope
    OR row_kind IS DISTINCT FROM input_library_kind THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
    RETURN;
  END IF;

  access:='none';
  IF row_project IS NOT NULL THEN
    IF NOT EXISTS(
      SELECT 1 FROM app.project_denies d
      WHERE d.org_id=input_org_id AND d.project_id=row_project
        AND d.user_id=input_user_id
    ) AND EXISTS(
      SELECT 1 FROM auth.member m
      WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
    ) THEN
      IF EXISTS(
        SELECT 1 FROM app.projects p
        WHERE p.org_id=input_org_id AND p.id=row_project
          AND p.owner_user_id=input_user_id
      ) THEN
        access:='owner';
      ELSE
        SELECT m.role INTO access
          FROM app.project_members m
          WHERE m.org_id=input_org_id AND m.project_id=row_project
            AND m.user_id=input_user_id;
        access:=COALESCE(access,'none');
      END IF;
    END IF;
  ELSIF row_scope='personal' THEN
    IF row_owner=input_user_id AND EXISTS(
      SELECT 1 FROM auth.member m
      WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
    ) THEN
      access:='owner';
    END IF;
  ELSIF row_scope='firm' AND row_owner IS NULL AND EXISTS(
    SELECT 1 FROM auth.member m
    WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
  ) THEN
    IF EXISTS(
      SELECT 1 FROM auth.member m
      WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
        AND m.role IN ('owner','admin')
    ) THEN
      access:='owner';
    ELSE
      access:='viewer';
    END IF;
  END IF;
  allowed:=access='owner';
  IF NOT allowed THEN
    allowed:=EXISTS(
      SELECT 1 FROM auth.member m
      WHERE m.organization_id=input_org_id AND m.user_id=input_user_id
        AND m.role IN ('owner','admin')
    ) AND NOT EXISTS(
      SELECT 1 FROM app.project_denies d
      WHERE d.org_id=input_org_id AND d.project_id=row_project
        AND d.user_id=input_user_id
    );
  END IF;
  IF NOT allowed THEN
    IF access IN ('editor','viewer') THEN
      RETURN QUERY SELECT 'forbidden'::text,NULL::uuid;
    ELSE
      RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
    END IF;
    RETURN;
  END IF;

  DELETE FROM app.document_editor_locks
   WHERE org_id=input_org_id AND document_id=input_document_id
   RETURNING holder_user_id INTO released_holder;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid;
    RETURN;
  END IF;
  RETURN QUERY SELECT 'released'::text,released_holder;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_editor_force_release_lock(uuid,uuid,text,text,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_editor_force_release_lock(uuid,uuid,text,text,uuid,uuid) TO lexon_app;
