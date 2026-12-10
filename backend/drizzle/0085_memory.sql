-- F9 §4.1/§4.2/§4.3/§4.4: memory items and per-scope settings. Both tables
-- are tenant-keyed, fail-closed under ENABLE+FORCE RLS, and use one XOR scope
-- shape. Project-scope rows cascade with the F6 project row, so the existing
-- project-delete definer removes them inside the same deletion transaction.
-- User-scope rows are strictly private to their owner; organization owners
-- and admins receive no read escape. Project-scope writes follow the
-- project-instructions precedent: owner/editor only, while viewers may read.
CREATE TABLE app.memory_items (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('user','project')),
  user_id uuid,
  project_id uuid,
  content text NOT NULL,
  source text NOT NULL CHECK (source IN ('manual','ai_proposed')),
  source_chat_id uuid,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT memory_items_scope_xor CHECK (
    (scope='user' AND user_id IS NOT NULL AND project_id IS NULL)
    OR (scope='project' AND project_id IS NOT NULL AND user_id IS NULL)
  ),
  CONSTRAINT memory_items_content_shape CHECK (
    char_length(content) BETWEEN 1 AND 500
    AND content=btrim(content)
    AND content !~ '^\s'
    AND content !~ '\s$'
    AND position(E'\r' IN content)=0
    AND content !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT memory_items_project_fk FOREIGN KEY (org_id,project_id)
    REFERENCES app.projects(org_id,id) ON DELETE CASCADE
);
CREATE INDEX memory_items_user_newest ON app.memory_items(org_id,user_id,updated_at DESC)
  WHERE scope='user';
CREATE INDEX memory_items_project_newest ON app.memory_items(org_id,project_id,updated_at DESC)
  WHERE scope='project';
ALTER TABLE app.memory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.memory_items FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE app.memory_settings (
  org_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('user','project')),
  user_id uuid,
  project_id uuid,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT memory_settings_scope_xor CHECK (
    (scope='user' AND user_id IS NOT NULL AND project_id IS NULL)
    OR (scope='project' AND project_id IS NOT NULL AND user_id IS NULL)
  ),
  -- PostgreSQL primary keys force NOT NULL, which the XOR shape cannot
  -- satisfy. NULLS NOT DISTINCT gives the scope tuple the required
  -- one-row uniqueness while keeping exactly one nullable scope arm.
  CONSTRAINT memory_settings_scope_key UNIQUE NULLS NOT DISTINCT
    (org_id,scope,user_id,project_id),
  CONSTRAINT memory_settings_project_fk FOREIGN KEY (org_id,project_id)
    REFERENCES app.projects(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.memory_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.memory_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY memory_items_access_select ON app.memory_items FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
    ));
CREATE POLICY memory_items_write_insert ON app.memory_items FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_items_write_update ON app.memory_items FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_items_write_delete ON app.memory_items FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_items_internal ON app.memory_items FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY memory_settings_access_select ON app.memory_settings FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')
    ));
CREATE POLICY memory_settings_write_insert ON app.memory_settings FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_settings_write_update ON app.memory_settings FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_settings_write_delete ON app.memory_settings FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (
      (scope='user'
        AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid))
      OR (scope='project'
        AND ops.lexon_project_access(org_id,project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    ));
CREATE POLICY memory_settings_internal ON app.memory_settings FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.memory_items,app.memory_settings TO lexon_app;
REVOKE TRUNCATE ON app.memory_items,app.memory_settings FROM lexon_app,lexon_auth,PUBLIC;
