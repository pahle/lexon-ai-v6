-- F21 spec S2: Matter pinned skills keyed by the skill_key union. Matter
-- deletion cascades by FK; custom-skill deletion cleans rows inside the
-- coordinated deletion lane (the key union cannot span an FK). Pin writes
-- require matter editor+ access — which already incorporates the ethical
-- wall deny layer (ops.lexon_project_access); reads require any matter
-- membership. Acting-user skill access is re-checked at run time by the
-- provider/tools, never bypassed by the pin itself.
CREATE TABLE app.matter_pinned_skills (
  org_id uuid NOT NULL,
  project_id uuid NOT NULL,
  skill_key text NOT NULL,
  pinned_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,project_id,skill_key),
  CONSTRAINT matter_pinned_skills_project_fk FOREIGN KEY (org_id,project_id)
    REFERENCES app.projects(org_id,id) ON DELETE CASCADE,
  CONSTRAINT matter_pinned_skills_key_shape CHECK (
    skill_key ~ '^(builtin:[a-z0-9]+(-[a-z0-9]+)*|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  )
);
ALTER TABLE app.matter_pinned_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.matter_pinned_skills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY matter_pinned_skills_access_select ON app.matter_pinned_skills FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY matter_pinned_skills_write_insert ON app.matter_pinned_skills FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')
    AND pinned_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY matter_pinned_skills_write_delete ON app.matter_pinned_skills FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY matter_pinned_skills_internal ON app.matter_pinned_skills FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,DELETE ON app.matter_pinned_skills TO lexon_app;
REVOKE TRUNCATE ON app.matter_pinned_skills FROM lexon_app,lexon_auth,PUBLIC;
