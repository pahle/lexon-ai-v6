-- F21 spec S2: per-user enable/disable overrides keyed by the skill_key union
-- (builtin:<slug> or custom:<uuid>). A row exists only when the user has
-- overridden the default (enabled). Preferences are strictly user-private:
-- only the owning user can read or write their rows, org owner/admin has NO
-- management override (they govern org-wide enabled_in_org instead).
CREATE TABLE app.skill_user_preferences (
  org_id uuid NOT NULL,
  user_id uuid NOT NULL,
  skill_key text NOT NULL,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,user_id,skill_key),
  CONSTRAINT skill_user_preferences_key_shape CHECK (
    skill_key ~ '^(builtin:[a-z0-9]+(-[a-z0-9]+)*|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  )
);
ALTER TABLE app.skill_user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.skill_user_preferences FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY skill_user_preferences_owner_all ON app.skill_user_preferences FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY skill_user_preferences_internal ON app.skill_user_preferences FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.skill_user_preferences TO lexon_app;
REVOKE TRUNCATE ON app.skill_user_preferences FROM lexon_app,lexon_auth,PUBLIC;
