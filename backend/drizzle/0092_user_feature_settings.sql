-- F11 task 7: per-user feature settings (spec S9). The feature key column
-- keeps the table generic — future per-user features land without new
-- migrations. Self-access RLS: users read/write only their own rows.
-- Numbered 0092 because the web-activity migration took 0091 in merge order.

CREATE TABLE app.user_feature_settings (
  org_id uuid NOT NULL,
  user_id uuid NOT NULL,
  feature text NOT NULL,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, user_id, feature)
);
--> statement-breakpoint
ALTER TABLE app.user_feature_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.user_feature_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY user_feature_settings_self_select ON app.user_feature_settings FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY user_feature_settings_self_insert ON app.user_feature_settings FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY user_feature_settings_self_update ON app.user_feature_settings FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY user_feature_settings_trigger_internal ON app.user_feature_settings FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE ON app.user_feature_settings TO lexon_app;
