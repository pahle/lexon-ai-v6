-- F7 task 4: organization_keys gains the narrow lexon_app access path the
-- key provider needs. The 0000 default privileges grant every new table
-- SELECT/INSERT/UPDATE/DELETE to lexon_app at creation, so the access path
-- is purely subtractive: UPDATE and DELETE are revoked — loudly, at the
-- grant layer — because a tenant-context defect must never overwrite or
-- null the wrapped DEK and crypto-shred the organization. Rewrap and
-- destruction therefore run under the migrator/ops role as operator
-- operations. SELECT and INSERT remain and gain org-bound policies below;
-- the wrapped DEK is useless without the KEK, which never touches the
-- database.
REVOKE UPDATE, DELETE ON app.organization_keys FROM lexon_app;
--> statement-breakpoint
CREATE POLICY organization_keys_app_select ON app.organization_keys
  FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
CREATE POLICY organization_keys_app_insert ON app.organization_keys
  FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
