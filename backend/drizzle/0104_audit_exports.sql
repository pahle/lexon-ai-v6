CREATE TABLE app.audit_export_jobs (
  export_id uuid PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('personal','organization')),
  org_id uuid,
  requester_user_id uuid NOT NULL,
  requester_org_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','completed','failed','expired')),
  filter_snapshot jsonb NOT NULL,
  object_key text CHECK (object_key IS NULL OR (octet_length(object_key) BETWEEN 1 AND 512 AND object_key ~ '^audit-exports/[A-Za-z0-9._/-]+$')),
  row_count integer CHECK (row_count IS NULL OR row_count >= 0),
  byte_count integer CHECK (byte_count IS NULL OR byte_count >= 0),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  CHECK ((scope='personal') OR (org_id IS NOT NULL)),
  CHECK ((status IN ('queued','running')) OR completed_at IS NOT NULL OR status='running'),
  CHECK ((status='completed') = (object_key IS NOT NULL AND row_count IS NOT NULL AND byte_count IS NOT NULL AND expires_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX audit_export_jobs_requester_created ON app.audit_export_jobs(requester_user_id,created_at,export_id);
CREATE INDEX audit_export_jobs_status_created ON app.audit_export_jobs(status,created_at,export_id) WHERE status IN ('queued','running');
ALTER TABLE app.audit_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.audit_export_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_export_insert_own ON app.audit_export_jobs FOR INSERT TO lexon_app
  WITH CHECK (
    requester_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    AND requester_org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND (scope='personal' OR org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  );
CREATE POLICY audit_export_select_visible ON app.audit_export_jobs FOR SELECT TO lexon_app
  USING (
    requester_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR (
      scope='organization'
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id', true), '')::uuid)
    )
  );
CREATE POLICY audit_export_update_visible ON app.audit_export_jobs FOR UPDATE TO lexon_app
  USING (
    requester_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR (
      scope='organization'
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id', true), '')::uuid)
    )
  )
  WITH CHECK (
    requester_user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
    OR (
      scope='organization'
      AND org_id = NULLIF(current_setting('app.org_id', true), '')::uuid
      AND ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id', true), '')::uuid)
    )
  );
CREATE POLICY audit_export_service_lane ON app.audit_export_jobs FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON app.audit_export_jobs TO lexon_app;
REVOKE DELETE, TRUNCATE ON app.audit_export_jobs FROM lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.audit_export_claim_next(p_now timestamptz)
RETURNS TABLE(export_id uuid,scope text,org_id uuid,requester_user_id uuid,requester_org_id uuid,filter_snapshot jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE job app.audit_export_jobs%ROWTYPE;
BEGIN
  SELECT * INTO job FROM app.audit_export_jobs j
   WHERE j.status='queued'
   ORDER BY j.created_at,j.export_id
   LIMIT 1
   FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE app.audit_export_jobs j SET status='running',started_at=p_now
   WHERE j.export_id=job.export_id;
  export_id:=job.export_id; scope:=job.scope; org_id:=job.org_id;
  requester_user_id:=job.requester_user_id; requester_org_id:=job.requester_org_id;
  filter_snapshot:=job.filter_snapshot;
  RETURN NEXT;
END $$;
GRANT EXECUTE ON FUNCTION ops.audit_export_claim_next(timestamptz) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.audit_expired_exports(p_now timestamptz)
RETURNS TABLE(export_id uuid,requester_org_id uuid,requester_user_id uuid,object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT j.export_id,j.requester_org_id,j.requester_user_id,j.object_key
  FROM app.audit_export_jobs j
  WHERE j.status='completed' AND j.expires_at IS NOT NULL AND j.expires_at<=p_now
  ORDER BY j.expires_at,j.export_id
  LIMIT 100;
$$;
GRANT EXECUTE ON FUNCTION ops.audit_expired_exports(timestamptz) TO lexon_app;
