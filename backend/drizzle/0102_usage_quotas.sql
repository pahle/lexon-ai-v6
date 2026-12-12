CREATE TABLE app.organization_usage_quotas (
  org_id uuid PRIMARY KEY,
  monthly_credit_limit numeric CHECK (monthly_credit_limit IS NULL OR (monthly_credit_limit >= 0 AND monthly_credit_limit < 'Infinity'::numeric)),
  warning_threshold_basis_points integer NOT NULL DEFAULT 8000 CHECK (warning_threshold_basis_points = 8000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE app.organization_usage_quotas ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.organization_usage_quotas FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON app.organization_usage_quotas FOR ALL TO lexon_app
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
CREATE POLICY organization_usage_quota_service_lane ON app.organization_usage_quotas FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON app.organization_usage_quotas TO lexon_app;
REVOKE DELETE, TRUNCATE ON app.organization_usage_quotas FROM lexon_app;
