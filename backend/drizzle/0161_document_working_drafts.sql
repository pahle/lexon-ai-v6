-- F14 task 3: document-container access definer and per-user working drafts.
-- Draft rows carry object references and checksums only; bytes live encrypted
-- in object storage. The definer centralizes the matter/library container
-- split introduced in 0074 so editor rows do not duplicate container logic.
CREATE FUNCTION ops.lexon_document_access(input_org_id uuid, input_document_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_project uuid; row_scope text; row_kind text; row_owner uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_document_id IS NULL THEN RETURN 'none'; END IF;
  SELECT d.project_id,d.library_scope,d.library_kind,d.library_owner_user_id
    INTO row_project,row_scope,row_kind,row_owner
    FROM app.documents d
    WHERE d.org_id=input_org_id AND d.id=input_document_id AND d.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF row_project IS NOT NULL THEN
    RETURN ops.lexon_project_access(input_org_id,row_project,input_user_id);
  END IF;
  RETURN ops.lexon_library_access(input_org_id,row_scope,row_kind,row_owner,input_user_id);
END $$;
REVOKE ALL ON FUNCTION ops.lexon_document_access(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.lexon_document_access(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE TABLE app.document_working_drafts (
  org_id uuid NOT NULL,
  document_id uuid NOT NULL,
  user_id uuid NOT NULL,
  base_version_id uuid NOT NULL,
  object_key text NOT NULL CHECK (char_length(object_key) BETWEEN 1 AND 1024),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
  sha256 bytea NOT NULL CHECK (octet_length(sha256)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,document_id,user_id),
  CONSTRAINT document_working_drafts_document_fk FOREIGN KEY (org_id,document_id)
    REFERENCES app.documents(org_id,id) ON DELETE CASCADE,
  CONSTRAINT document_working_drafts_base_version_fk FOREIGN KEY (org_id,base_version_id)
    REFERENCES app.document_versions(org_id,id) ON DELETE RESTRICT
);
ALTER TABLE app.document_working_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_working_drafts FORCE ROW LEVEL SECURITY;
CREATE INDEX document_working_drafts_document ON app.document_working_drafts(org_id,document_id,updated_at DESC);
--> statement-breakpoint
CREATE POLICY document_working_drafts_select ON app.document_working_drafts FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,user_id)<>'none');
CREATE POLICY document_working_drafts_insert ON app.document_working_drafts FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,user_id) IN ('owner','editor'));
CREATE POLICY document_working_drafts_update ON app.document_working_drafts FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,user_id) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,user_id) IN ('owner','editor'));
CREATE POLICY document_working_drafts_delete ON app.document_working_drafts FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,user_id) IN ('owner','editor'));
CREATE POLICY document_working_drafts_internal ON app.document_working_drafts FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE,DELETE ON app.document_working_drafts TO lexon_app;
