-- F21 spec S2: text reference files for custom skills. Single-level path
-- shape enforced by CHECK — references/<slug>.(md|txt), no traversal, no
-- nested directories, text formats only (owner binding: executable scripts/
-- and binary assets/ are out of scope for v1). Access inherits from the
-- parent skill through ops.lexon_skill_access.
CREATE TABLE app.skill_references (
  org_id uuid NOT NULL,
  skill_id uuid NOT NULL,
  path text NOT NULL,
  content text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,skill_id,path),
  CONSTRAINT skill_references_skill_fk FOREIGN KEY (org_id,skill_id)
    REFERENCES app.skills(org_id,id) ON DELETE CASCADE,
  CONSTRAINT skill_references_path_shape CHECK (
    path ~ '^references/[a-z0-9]+(-[a-z0-9]+)*\.(md|txt)$'
  ),
  CONSTRAINT skill_references_content_shape CHECK (
    char_length(content) BETWEEN 1 AND 24000
    AND octet_length(content)<=24000
    AND position(E'\r' IN content)=0
    AND content !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT skill_references_sort_order_shape CHECK (
    sort_order BETWEEN 0 AND 99
  )
);
ALTER TABLE app.skill_references ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.skill_references FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY skill_references_access_select ON app.skill_references FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY skill_references_write_insert ON app.skill_references FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY skill_references_write_update ON app.skill_references FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY skill_references_write_delete ON app.skill_references FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY skill_references_internal ON app.skill_references FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.skill_references TO lexon_app;
REVOKE TRUNCATE ON app.skill_references FROM lexon_app,lexon_auth,PUBLIC;
