-- F14 task 3: one mutable edit lease per document. Lease tokens are UUID
-- capability values for heartbeat/release; force-release authority remains a
-- service decision, while RLS admits only the holder or document/org owners.
CREATE TABLE app.document_editor_locks (
  org_id uuid NOT NULL,
  document_id uuid NOT NULL,
  holder_user_id uuid NOT NULL,
  lease_token uuid NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  heartbeat_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (org_id,document_id),
  CONSTRAINT document_editor_locks_document_fk FOREIGN KEY (org_id,document_id)
    REFERENCES app.documents(org_id,id) ON DELETE CASCADE,
  CONSTRAINT document_editor_locks_expiry_check CHECK (expires_at > acquired_at)
);
ALTER TABLE app.document_editor_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_editor_locks FORCE ROW LEVEL SECURITY;
CREATE INDEX document_editor_locks_expiry ON app.document_editor_locks(org_id,expires_at);
--> statement-breakpoint
CREATE POLICY document_editor_locks_select ON app.document_editor_locks FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY document_editor_locks_insert ON app.document_editor_locks FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND holder_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,holder_user_id) IN ('owner','editor'));
CREATE POLICY document_editor_locks_update ON app.document_editor_locks FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (holder_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_document_access(org_id,document_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
      OR ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY document_editor_locks_delete ON app.document_editor_locks FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (holder_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_document_access(org_id,document_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
      OR ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)));
CREATE POLICY document_editor_locks_internal ON app.document_editor_locks FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE,DELETE ON app.document_editor_locks TO lexon_app;
