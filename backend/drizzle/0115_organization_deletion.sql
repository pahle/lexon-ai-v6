CREATE TABLE app.organization_deletion_jobs (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES auth.organization(id) ON DELETE cascade,
  requested_by_user_id uuid NOT NULL REFERENCES auth.user(id) ON DELETE restrict,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX organization_deletion_one_active
  ON app.organization_deletion_jobs(org_id)
  WHERE status IN ('queued','running');
--> statement-breakpoint
ALTER TABLE app.organization_deletion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.organization_deletion_jobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY organization_deletion_member_select ON app.organization_deletion_jobs
  FOR SELECT TO lexon_app
  USING (ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid));
--> statement-breakpoint
CREATE POLICY organization_deletion_owner_insert ON app.organization_deletion_jobs
  FOR INSERT TO lexon_app
  WITH CHECK (
    org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND requested_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_owner_admin(org_id,requested_by_user_id)
  );

--> statement-breakpoint
CREATE POLICY organization_deletion_service ON app.organization_deletion_jobs FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
