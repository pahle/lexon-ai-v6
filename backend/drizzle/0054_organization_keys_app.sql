-- F7 task 4: organization_keys gains the narrow lexon_app access path the
-- key provider needs. The surface is deliberately minimal: org-bound
-- SELECT/INSERT/UPDATE only — no DELETE (destruction is the destroyed_at
-- tombstone) — and the wrapped DEK never leaves the org boundary. Key
-- material is useless without the KEK, which never touches the database.
GRANT SELECT, INSERT, UPDATE ON app.organization_keys TO lexon_app;
--> statement-breakpoint
CREATE POLICY organization_keys_app_select ON app.organization_keys
  FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY organization_keys_app_insert ON app.organization_keys
  FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY organization_keys_app_update ON app.organization_keys
  FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
