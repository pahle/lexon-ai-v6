-- F7.2 task 2 (spec section 5): evolve the one documents substrate into a
-- container model. A row is either matter-bound (project_id) or library-bound
-- (scope/kind/owner triple), never both. Folders mirror exactly the same
-- container shape; depth is enforced at write time by a bounded walk-up (cap
-- 10). Library RLS is a SECURITY DEFINER arm in disjunction with the unchanged
-- F6 project arm. ops.deletion_ledger is the architecture-chartered minimal
-- deletion fact table: ids, object-key references, actor and cause only.

CREATE TABLE app.folders (
  org_id uuid NOT NULL,
  id uuid NOT NULL,
  project_id uuid NULL,
  library_scope text NULL,
  library_kind text NULL,
  library_owner_user_id uuid NULL,
  parent_id uuid NULL,
  name text NOT NULL CHECK (char_length(name) <= 240),
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT folders_container_check CHECK (
    (project_id IS NOT NULL AND library_scope IS NULL AND library_kind IS NULL
      AND library_owner_user_id IS NULL)
    OR (project_id IS NULL AND library_scope IS NOT NULL
      AND library_scope IN ('personal','firm')
      AND library_kind IS NOT NULL AND library_kind IN ('files','templates')
      AND ((library_scope='personal' AND library_owner_user_id IS NOT NULL)
        OR (library_scope='firm' AND library_owner_user_id IS NULL)))
  )
);
--> statement-breakpoint
ALTER TABLE app.folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.folders FORCE ROW LEVEL SECURITY;
ALTER TABLE app.folders ADD CONSTRAINT folders_project_fk
  FOREIGN KEY (org_id,project_id) REFERENCES app.projects(org_id,id) ON DELETE CASCADE;
ALTER TABLE app.folders ADD CONSTRAINT folders_parent_fk
  FOREIGN KEY (org_id,parent_id) REFERENCES app.folders(org_id,id) ON DELETE RESTRICT;
CREATE INDEX folders_parent ON app.folders (org_id,parent_id,id);
CREATE INDEX folders_project ON app.folders (org_id,project_id,parent_id,lower(name),id);
CREATE INDEX folders_library ON app.folders
  (org_id,library_scope,library_kind,library_owner_user_id,parent_id,lower(name),id)
  WHERE library_scope IS NOT NULL;
--> statement-breakpoint
-- Sibling-name uniqueness is container-aware. PostgreSQL's DISTINCT NULL
-- treatment would otherwise let duplicate firm-library roots (owner NULL) or
-- duplicate project triples slip through, so NULLS NOT DISTINCT is explicit.
CREATE UNIQUE INDEX folders_root_name_unique ON app.folders
  (org_id,project_id,library_scope,library_kind,library_owner_user_id,lower(name))
  NULLS NOT DISTINCT WHERE parent_id IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX folders_child_name_unique ON app.folders
  (org_id,project_id,library_scope,library_kind,library_owner_user_id,parent_id,lower(name))
  NULLS NOT DISTINCT WHERE parent_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE app.documents ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE app.documents ADD COLUMN library_scope text NULL;
ALTER TABLE app.documents ADD COLUMN library_kind text NULL;
ALTER TABLE app.documents ADD COLUMN library_owner_user_id uuid NULL;
ALTER TABLE app.documents ADD COLUMN folder_id uuid NULL;
ALTER TABLE app.documents ADD CONSTRAINT documents_container_check CHECK (
  (project_id IS NOT NULL AND library_scope IS NULL AND library_kind IS NULL
    AND library_owner_user_id IS NULL)
  OR (project_id IS NULL AND library_scope IS NOT NULL
    AND library_scope IN ('personal','firm')
    AND library_kind IS NOT NULL AND library_kind IN ('files','templates')
    AND ((library_scope='personal' AND library_owner_user_id IS NOT NULL)
      OR (library_scope='firm' AND library_owner_user_id IS NULL)))
);
ALTER TABLE app.documents ADD CONSTRAINT documents_folder_fk
  FOREIGN KEY (org_id,folder_id) REFERENCES app.folders(org_id,id) ON DELETE RESTRICT;
CREATE INDEX documents_library_created ON app.documents
  (org_id,library_scope,library_kind,library_owner_user_id,folder_id,created_at,id)
  WHERE library_scope IS NOT NULL;
CREATE INDEX documents_folder ON app.documents (org_id,folder_id,id);
--> statement-breakpoint
ALTER TABLE app.document_upload_sessions ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE app.document_upload_sessions ADD COLUMN library_scope text NULL;
ALTER TABLE app.document_upload_sessions ADD COLUMN library_kind text NULL;
ALTER TABLE app.document_upload_sessions ADD COLUMN library_owner_user_id uuid NULL;
ALTER TABLE app.document_upload_sessions ADD COLUMN folder_id uuid NULL;
ALTER TABLE app.document_upload_sessions ADD CONSTRAINT upload_sessions_container_check CHECK (
  (project_id IS NOT NULL AND library_scope IS NULL AND library_kind IS NULL
    AND library_owner_user_id IS NULL)
  OR (project_id IS NULL AND library_scope IS NOT NULL
    AND library_scope IN ('personal','firm')
    AND library_kind IS NOT NULL AND library_kind IN ('files','templates')
    AND ((library_scope='personal' AND library_owner_user_id IS NOT NULL)
      OR (library_scope='firm' AND library_owner_user_id IS NULL)))
);
ALTER TABLE app.document_upload_sessions ADD CONSTRAINT upload_sessions_folder_fk
  FOREIGN KEY (org_id,folder_id) REFERENCES app.folders(org_id,id) ON DELETE RESTRICT;
CREATE INDEX upload_sessions_library ON app.document_upload_sessions
  (org_id,library_scope,library_kind,library_owner_user_id,folder_id,id)
  WHERE library_scope IS NOT NULL;
ALTER TABLE app.document_upload_session_files ADD COLUMN relative_path text NULL;
--> statement-breakpoint
-- Folder-write validation is structural, not merely a service convention:
-- container identity is immutable, a parent must be in the same container,
-- cycles are refused, and the moved subtree's maximum depth must remain <=10.
CREATE FUNCTION ops.folder_validate_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  parent_row app.folders%ROWTYPE;
  ancestor uuid;
  parent_depth integer := 0;
  new_depth integer;
  subtree_height integer := 1;
BEGIN
  IF TG_OP='UPDATE' AND (
    NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.library_scope IS DISTINCT FROM OLD.library_scope
    OR NEW.library_kind IS DISTINCT FROM OLD.library_kind
    OR NEW.library_owner_user_id IS DISTINCT FROM OLD.library_owner_user_id) THEN
    RAISE EXCEPTION 'Folder container is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.parent_id IS NULL THEN
    new_depth:=1;
  ELSE
    SELECT * INTO parent_row FROM app.folders
      WHERE org_id=NEW.org_id AND id=NEW.parent_id;
    IF FOUND THEN
      IF parent_row.project_id IS DISTINCT FROM NEW.project_id
        OR parent_row.library_scope IS DISTINCT FROM NEW.library_scope
        OR parent_row.library_kind IS DISTINCT FROM NEW.library_kind
        OR parent_row.library_owner_user_id IS DISTINCT FROM NEW.library_owner_user_id THEN
        RAISE EXCEPTION 'Folder parent crosses a container boundary' USING ERRCODE='23514';
      END IF;
    END IF;
    ancestor:=NEW.parent_id;
    WHILE ancestor IS NOT NULL LOOP
      parent_depth:=parent_depth+1;
      IF parent_depth>10 THEN
        RAISE EXCEPTION 'Folder depth exceeds 10' USING ERRCODE='23514';
      END IF;
      IF ancestor=NEW.id THEN
        RAISE EXCEPTION 'Folder move would create a cycle' USING ERRCODE='23514';
      END IF;
      SELECT parent_id INTO ancestor FROM app.folders
        WHERE org_id=NEW.org_id AND id=ancestor;
    END LOOP;
    new_depth:=parent_depth+1;
  END IF;
  IF TG_OP='UPDATE' THEN
    WITH RECURSIVE descendants(id,depth) AS (
      SELECT f.id,1 FROM app.folders f
        WHERE f.org_id=NEW.org_id AND f.parent_id=NEW.id
      UNION ALL
      SELECT f.id,d.depth+1 FROM app.folders f
        JOIN descendants d ON f.parent_id=d.id
        WHERE f.org_id=NEW.org_id AND d.depth<10
    )
    SELECT COALESCE(max(depth)+1,1) INTO subtree_height FROM descendants;
  END IF;
  IF new_depth+subtree_height-1>10 THEN
    RAISE EXCEPTION 'Folder depth exceeds 10' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.folder_validate_write() FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint
CREATE TRIGGER folders_validate_write
  BEFORE INSERT OR UPDATE OF parent_id,project_id,library_scope,library_kind,library_owner_user_id
  ON app.folders FOR EACH ROW EXECUTE FUNCTION ops.folder_validate_write();
--> statement-breakpoint
CREATE FUNCTION ops.folder_reference_validate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE folder_row app.folders%ROWTYPE;
BEGIN
  IF NEW.folder_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO folder_row FROM app.folders
    WHERE org_id=NEW.org_id AND id=NEW.folder_id;
  IF FOUND AND (
    folder_row.project_id IS DISTINCT FROM NEW.project_id
    OR folder_row.library_scope IS DISTINCT FROM NEW.library_scope
    OR folder_row.library_kind IS DISTINCT FROM NEW.library_kind
    OR folder_row.library_owner_user_id IS DISTINCT FROM NEW.library_owner_user_id) THEN
    RAISE EXCEPTION 'Folder reference crosses a container boundary' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.folder_reference_validate() FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint
CREATE TRIGGER documents_folder_reference_validate
  BEFORE INSERT OR UPDATE OF folder_id,project_id,library_scope,library_kind,library_owner_user_id
  ON app.documents FOR EACH ROW EXECUTE FUNCTION ops.folder_reference_validate();
--> statement-breakpoint
CREATE TRIGGER upload_sessions_folder_reference_validate
  BEFORE INSERT OR UPDATE OF folder_id,project_id,library_scope,library_kind,library_owner_user_id
  ON app.document_upload_sessions FOR EACH ROW EXECUTE FUNCTION ops.folder_reference_validate();
--> statement-breakpoint
-- Library access mirrors the F6 definer family: it binds both transaction
-- claims internally and can never probe another principal. Personal libraries
-- are owner-only, and the owner must still be a current org member; retention
-- after departure therefore yields rows with zero readers, never deletion.
CREATE FUNCTION ops.lexon_library_access(
  input_org_id uuid,input_scope text,input_kind text,input_owner_user_id uuid,input_user_id uuid
) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user OR input_kind NOT IN ('files','templates') THEN
    RETURN 'none';
  END IF;
  IF input_scope='personal' THEN
    IF input_owner_user_id=input_user_id
      AND ops.lexon_org_member(input_org_id,input_owner_user_id) THEN
      RETURN 'owner';
    END IF;
    RETURN 'none';
  END IF;
  IF input_scope='firm' AND input_owner_user_id IS NULL
    AND ops.lexon_org_member(input_org_id,input_user_id) THEN
    IF ops.lexon_org_owner_admin(input_org_id,input_user_id) THEN RETURN 'owner'; END IF;
    RETURN 'viewer';
  END IF;
  RETURN 'none';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.lexon_library_access(uuid,text,text,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_library_access(uuid,text,text,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE POLICY folders_project_access_select ON app.folders FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY folders_library_access_select ON app.folders FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY folders_project_access_insert ON app.folders FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY folders_library_access_insert ON app.folders FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY folders_project_access_update ON app.folders FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY folders_library_access_update ON app.folders FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY folders_internal ON app.folders FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.folders TO lexon_app;
--> statement-breakpoint
DROP POLICY documents_access_select ON app.documents;
DROP POLICY documents_access_insert ON app.documents;
DROP POLICY documents_access_update ON app.documents;
CREATE POLICY documents_project_access_select ON app.documents FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY documents_library_access_select ON app.documents FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY documents_project_access_insert ON app.documents FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND uploaded_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY documents_library_access_insert ON app.documents FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND uploaded_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY documents_project_access_update ON app.documents FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY documents_library_access_update ON app.documents FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
--> statement-breakpoint
DROP POLICY document_versions_access_select ON app.document_versions;
DROP POLICY document_versions_access_insert ON app.document_versions;
CREATE POLICY document_versions_project_access_select ON app.document_versions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND (d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
CREATE POLICY document_versions_library_access_select ON app.document_versions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND (d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
          d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
CREATE POLICY document_versions_project_access_insert ON app.document_versions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND (d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))));
CREATE POLICY document_versions_library_access_insert ON app.document_versions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND (d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
          d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')));
--> statement-breakpoint
DROP POLICY document_chunks_access_select ON app.document_chunks;
CREATE POLICY document_chunks_project_access_select ON app.document_chunks FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_chunks.org_id AND v.id=document_chunks.document_version_id
      AND d.deleted_at IS NULL
      AND (d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
CREATE POLICY document_chunks_library_access_select ON app.document_chunks FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_chunks.org_id AND v.id=document_chunks.document_version_id
      AND d.deleted_at IS NULL
      AND (d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
          d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
--> statement-breakpoint
DROP POLICY upload_sessions_access_select ON app.document_upload_sessions;
DROP POLICY upload_sessions_access_insert ON app.document_upload_sessions;
DROP POLICY upload_sessions_access_update ON app.document_upload_sessions;
CREATE POLICY upload_sessions_project_access_select ON app.document_upload_sessions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY upload_sessions_library_access_select ON app.document_upload_sessions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY upload_sessions_project_access_insert ON app.document_upload_sessions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY upload_sessions_library_access_insert ON app.document_upload_sessions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY upload_sessions_project_access_update ON app.document_upload_sessions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (project_id IS NOT NULL AND ops.lexon_project_access(org_id,project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY upload_sessions_library_access_update ON app.document_upload_sessions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (library_scope IS NOT NULL AND ops.lexon_library_access(org_id,library_scope,library_kind,
        library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
--> statement-breakpoint
DROP POLICY upload_session_files_access_select ON app.document_upload_session_files;
DROP POLICY upload_session_files_access_insert ON app.document_upload_session_files;
DROP POLICY upload_session_files_access_update ON app.document_upload_session_files;
CREATE POLICY upload_session_files_project_access_select ON app.document_upload_session_files FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.project_id IS NOT NULL AND ops.lexon_project_access(s.org_id,s.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
    AND (document_upload_session_files.resulting_document_id IS NULL
      AND document_upload_session_files.target_document_id IS NULL
      OR EXISTS (SELECT 1 FROM app.documents d
        WHERE d.org_id=document_upload_session_files.org_id
        AND d.id IN (document_upload_session_files.resulting_document_id,
          document_upload_session_files.target_document_id)
        AND d.deleted_at IS NULL)));
CREATE POLICY upload_session_files_library_access_select ON app.document_upload_session_files FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.library_scope IS NOT NULL AND ops.lexon_library_access(s.org_id,s.library_scope,s.library_kind,
          s.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'))
    AND (document_upload_session_files.resulting_document_id IS NULL
      AND document_upload_session_files.target_document_id IS NULL
      OR EXISTS (SELECT 1 FROM app.documents d
        WHERE d.org_id=document_upload_session_files.org_id
        AND d.id IN (document_upload_session_files.resulting_document_id,
          document_upload_session_files.target_document_id)
        AND d.deleted_at IS NULL)));
CREATE POLICY upload_session_files_project_access_insert ON app.document_upload_session_files FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.project_id IS NOT NULL AND ops.lexon_project_access(s.org_id,s.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))));
CREATE POLICY upload_session_files_library_access_insert ON app.document_upload_session_files FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.library_scope IS NOT NULL AND ops.lexon_library_access(s.org_id,s.library_scope,s.library_kind,
          s.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')));
CREATE POLICY upload_session_files_project_access_update ON app.document_upload_session_files FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.project_id IS NOT NULL AND ops.lexon_project_access(s.org_id,s.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.project_id IS NOT NULL AND ops.lexon_project_access(s.org_id,s.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))));
CREATE POLICY upload_session_files_library_access_update ON app.document_upload_session_files FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.library_scope IS NOT NULL AND ops.lexon_library_access(s.org_id,s.library_scope,s.library_kind,
          s.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND (s.library_scope IS NOT NULL AND ops.lexon_library_access(s.org_id,s.library_scope,s.library_kind,
          s.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')));
--> statement-breakpoint
CREATE TABLE ops.deletion_ledger (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL,
  document_version_ids jsonb NOT NULL,
  object_keys jsonb NOT NULL,
  actor_user_id uuid NOT NULL,
  cause text NOT NULL CHECK (cause IN ('document_delete','project_cascade')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id)
);
--> statement-breakpoint
CREATE FUNCTION ops.deletion_ledger_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'Deletion ledger is append-only' USING ERRCODE='23514';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.deletion_ledger_append_only() FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint
CREATE TRIGGER deletion_ledger_no_update_delete
  BEFORE UPDATE OR DELETE ON ops.deletion_ledger
  FOR EACH ROW EXECUTE FUNCTION ops.deletion_ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER deletion_ledger_no_truncate
  BEFORE TRUNCATE ON ops.deletion_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION ops.deletion_ledger_append_only();
--> statement-breakpoint
CREATE FUNCTION ops.document_deletion_object_keys(p_org uuid,p_document uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
  SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) FROM (
    SELECT v.object_key AS key FROM app.document_versions v
    WHERE v.org_id=p_org AND v.document_id=p_document AND v.object_key IS NOT NULL
    UNION
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/ocr-artifact/' || v.ocr_artifact_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=p_org AND v.document_id=p_document AND v.ocr_artifact_object_id IS NOT NULL
    UNION
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/converted-pdf/' || v.converted_pdf_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=p_org AND v.document_id=p_document AND v.converted_pdf_object_id IS NOT NULL
    UNION
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/preview-rendition/' || v.preview_rendition_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=p_org AND v.document_id=p_document AND v.preview_rendition_object_id IS NOT NULL
    UNION
    SELECT f.quarantine_object_key FROM app.document_upload_session_files f
    JOIN app.document_versions v
      ON v.org_id=f.org_id AND v.id=f.resulting_version_id
    WHERE v.org_id=p_org AND v.document_id=p_document
      AND f.quarantine_object_key IS NOT NULL
  ) all_keys;
$$;
--> statement-breakpoint
CREATE FUNCTION ops.document_deletion_version_ids(p_org uuid,p_document uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
  SELECT COALESCE(jsonb_agg(v.id ORDER BY v.version_number,v.id),'[]'::jsonb)
  FROM app.document_versions v WHERE v.org_id=p_org AND v.document_id=p_document;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_deletion_object_keys(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
REVOKE ALL ON FUNCTION ops.document_deletion_version_ids(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.document_mark_deleted(uuid,uuid,uuid);
--> statement-breakpoint
CREATE FUNCTION ops.document_mark_deleted(input_org_id uuid,input_user_id uuid,input_document_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  access text;
  keys jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_document_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF locked_document.project_id IS NOT NULL THEN
    access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  ELSE
    access:=ops.lexon_library_access(context_org,locked_document.library_scope,locked_document.library_kind,
      locked_document.library_owner_user_id,context_user);
  END IF;
  -- M1: invisible (none) collapses to not_found; a member who can see the
  -- document but lacks the right is forbidden — distinct by design.
  IF access='none' THEN RETURN 'not_found'; END IF;
  IF access='owner' THEN NULL;
  ELSIF access='editor' AND locked_document.uploaded_by_user_id=context_user THEN NULL;
  ELSE RETURN 'forbidden';
  END IF;
  keys:=ops.document_deletion_object_keys(context_org,input_document_id);
  UPDATE app.documents SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE org_id=context_org AND id=input_document_id;
  INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
    VALUES (context_org,input_document_id,keys);
  INSERT INTO ops.deletion_ledger
    (org_id,id,document_id,document_version_ids,object_keys,actor_user_id,cause,created_at)
    VALUES (context_org,gen_random_uuid(),input_document_id,
      ops.document_deletion_version_ids(context_org,input_document_id),keys,context_user,
      'document_delete',clock_timestamp());
  RETURN 'deleted';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.project_delete(uuid,uuid,uuid,integer);
--> statement-breakpoint
CREATE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_project app.projects%ROWTYPE;
  chat_row app.chats%ROWTYPE;
  chat_run_ids uuid[];
  chat_permit_refs jsonb;
  run_id uuid;
  chats jsonb := '[]'::jsonb;
  document_count integer := 0;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_project_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR input_grace_ms IS NULL OR input_grace_ms < 1
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
  SELECT * INTO locked_project FROM app.projects
    WHERE org_id=context_org AND id=input_project_id FOR UPDATE;
  IF NOT FOUND OR locked_project.owner_user_id IS DISTINCT FROM context_user THEN
    RETURN NULL;
  END IF;
  -- Document fanout: capture every version object key into deletion work
  -- rows BEFORE the project row delete cascades the document rows away —
  -- the sweeper converges bytes from the work rows afterwards. Tombstoning
  -- is unnecessary here because the cascade removes the rows wholesale.
  INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
  SELECT d.org_id, d.id, COALESCE(keys.keys, '[]'::jsonb)
  FROM app.documents d
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(key) AS keys FROM (
      SELECT v.object_key AS key FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.object_key IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/ocr-artifact/' || v.ocr_artifact_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.ocr_artifact_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/converted-pdf/' || v.converted_pdf_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.converted_pdf_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/preview-rendition/' || v.preview_rendition_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.preview_rendition_object_id IS NOT NULL
      UNION
      SELECT f.quarantine_object_key FROM app.document_upload_session_files f
      JOIN app.document_versions v
        ON v.org_id=f.org_id AND v.id=f.resulting_version_id
      WHERE v.org_id=d.org_id AND v.document_id=d.id
        AND f.quarantine_object_key IS NOT NULL
    ) all_keys
  ) keys ON true
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  GET DIAGNOSTICS document_count = ROW_COUNT;
  -- The ledger row is written in the same transaction and before the cascade
  -- delete. It intentionally preserves ids/object-key references after the
  -- document rows themselves are gone.
  INSERT INTO ops.deletion_ledger
    (org_id,id,document_id,document_version_ids,object_keys,actor_user_id,cause,created_at)
  SELECT d.org_id,gen_random_uuid(),d.id,
    ops.document_deletion_version_ids(d.org_id,d.id),
    ops.document_deletion_object_keys(d.org_id,d.id),context_user,
    'project_cascade',clock_timestamp()
  FROM app.documents d
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  FOR chat_row IN
    SELECT * FROM app.chats
      WHERE org_id=context_org AND project_id=input_project_id AND deleted_at IS NULL
      ORDER BY id FOR UPDATE
  LOOP
    UPDATE app.chats SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE org_id=chat_row.org_id AND id=chat_row.id;
    SELECT array_agg(cr.run_id ORDER BY cr.run_id) INTO chat_run_ids
      FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id AND cr.chat_id=chat_row.id;
    chat_run_ids:=COALESCE(chat_run_ids,'{}'::uuid[]);
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'orgId',p.org_id,'runId',p.run_id,'sequence',p.sequence,
        'expectedVersion',p.expected_version,'stepId',p.step_id,
        'fence',p.fence,'slot',p.slot,'ownerToken',p.owner_token)
        ORDER BY p.run_id,p.sequence),'[]'::jsonb) INTO chat_permit_refs
      FROM app.ai_step_permit_references p
      WHERE p.org_id=chat_row.org_id AND p.user_id=chat_row.owner_user_id
        AND p.run_id=ANY(chat_run_ids);
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES (chat_row.org_id,chat_row.owner_user_id,chat_row.id,'grace',
        chat_run_ids,chat_permit_refs,clock_timestamp()+input_grace_ms*interval '1 millisecond');
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=clock_timestamp()
      WHERE r.org_id=chat_row.org_id AND r.initiating_user_id=chat_row.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
          AND cr.chat_id=chat_row.id AND cr.run_id=r.id AND cr.kind='answer');
    FOREACH run_id IN ARRAY chat_run_ids LOOP
      PERFORM pg_notify('lexon_chat_deleted',run_id::text);
    END LOOP;
    chats:=chats || jsonb_build_object(
      'chatId',chat_row.id,'ownerUserId',chat_row.owner_user_id,'runIds',chat_run_ids);
  END LOOP;
  DELETE FROM app.projects WHERE org_id=context_org AND id=input_project_id;
  RETURN jsonb_build_object('chatCount',jsonb_array_length(chats),'chats',chats,
    'documentCount',document_count);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) TO lexon_app;
--> statement-breakpoint
