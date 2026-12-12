ALTER TABLE ops.deletion_ledger
  ADD COLUMN schema_version integer NOT NULL DEFAULT 1,
  ADD COLUMN resource_type text NOT NULL DEFAULT 'document',
  ADD COLUMN resource_id uuid,
  ADD COLUMN stream_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN cache_keys jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
UPDATE ops.deletion_ledger SET resource_id=document_id WHERE resource_id IS NULL;
ALTER TABLE ops.deletion_ledger ALTER COLUMN resource_id SET NOT NULL;
ALTER TABLE ops.deletion_ledger ALTER COLUMN document_id DROP NOT NULL;
ALTER TABLE ops.deletion_ledger DROP CONSTRAINT IF EXISTS deletion_ledger_cause_check;
ALTER TABLE ops.deletion_ledger
  ADD CONSTRAINT deletion_ledger_schema_version_check CHECK (schema_version IN (1,2)),
  ADD CONSTRAINT deletion_ledger_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts')),
  ADD CONSTRAINT deletion_ledger_cause_check CHECK (cause IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention')),
  ADD CONSTRAINT deletion_ledger_version_shape_check CHECK (
    (schema_version=1 AND resource_type='document' AND document_id IS NOT NULL)
    OR schema_version=2
  ),
  ADD CONSTRAINT deletion_ledger_key_arrays_check CHECK (jsonb_typeof(object_keys)='array' AND jsonb_typeof(stream_keys)='array' AND jsonb_typeof(cache_keys)='array');
--> statement-breakpoint
CREATE TABLE app.organization_retention_policies (
  org_id uuid PRIMARY KEY,
  conversations_retention_days integer CHECK (conversations_retention_days IS NULL OR conversations_retention_days BETWEEN 30 AND 3650),
  documents_retention_days integer CHECK (documents_retention_days IS NULL OR documents_retention_days BETWEEN 30 AND 3650),
  ai_results_retention_days integer CHECK (ai_results_retention_days IS NULL OR ai_results_retention_days BETWEEN 30 AND 3650),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_by_user_id uuid
);
--> statement-breakpoint
ALTER TABLE app.organization_retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.organization_retention_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY retention_policy_tenant ON app.organization_retention_policies FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY retention_policy_service_lane ON app.organization_retention_policies FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.organization_retention_policies TO lexon_app;
REVOKE DELETE,TRUNCATE ON app.organization_retention_policies FROM lexon_app;
--> statement-breakpoint
CREATE TABLE app.legal_holds (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  resource_type text NOT NULL CHECK (resource_type IN ('project','document')),
  resource_id uuid NOT NULL,
  set_by_user_id uuid NOT NULL,
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lifted_by_user_id uuid,
  lifted_at timestamptz,
  basis_note text CHECK (basis_note IS NULL OR octet_length(basis_note)<=500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CHECK ((lifted_at IS NULL)=(lifted_by_user_id IS NULL)),
  CHECK (lifted_at IS NULL OR lifted_at>=set_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX legal_holds_one_active ON app.legal_holds(org_id,resource_type,resource_id) WHERE lifted_at IS NULL;
CREATE INDEX legal_holds_resource ON app.legal_holds(org_id,resource_type,resource_id,lifted_at);
ALTER TABLE app.legal_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.legal_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY legal_holds_tenant ON app.legal_holds FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY legal_holds_service_lane ON app.legal_holds FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.legal_holds TO lexon_app;
REVOKE DELETE,TRUNCATE ON app.legal_holds FROM lexon_app;
--> statement-breakpoint
CREATE TABLE app.retention_warning_batches (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','executed','cancelled')),
  warned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delete_after timestamptz NOT NULL,
  executed_at timestamptz,
  cancelled_at timestamptz,
  item_count integer NOT NULL DEFAULT 0 CHECK (item_count>=0),
  held_count integer NOT NULL DEFAULT 0 CHECK (held_count>=0),
  failed_count integer NOT NULL DEFAULT 0 CHECK (failed_count>=0),
  PRIMARY KEY (org_id,id),
  CHECK ((status='open')=(executed_at IS NULL AND cancelled_at IS NULL)),
  CHECK ((status='executed')=(executed_at IS NOT NULL)),
  CHECK ((status='cancelled')=(cancelled_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE app.retention_warning_items (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL,
  resource_type text NOT NULL CHECK (resource_type IN ('chat','document','ai_run_artifacts')),
  resource_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','cancelled','held','executed','failed')),
  delete_after timestamptz NOT NULL,
  held_legal_hold_id uuid,
  failure_code text CHECK (failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  FOREIGN KEY (org_id,batch_id) REFERENCES app.retention_warning_batches(org_id,id) ON DELETE RESTRICT,
  CHECK ((status='held')=(held_legal_hold_id IS NOT NULL)),
  CHECK ((status='failed')=(failure_code IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE app.retention_warning_items
  ALTER COLUMN delete_after SET DEFAULT clock_timestamp()+interval '7 days';
CREATE UNIQUE INDEX retention_warning_one_open_item ON app.retention_warning_items(org_id,resource_type,resource_id)
  WHERE status IN ('pending','held');
CREATE INDEX retention_warning_due ON app.retention_warning_items(status,delete_after,org_id,id) WHERE status IN ('pending','held');
ALTER TABLE app.retention_warning_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.retention_warning_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE app.retention_warning_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.retention_warning_items FORCE ROW LEVEL SECURITY;
CREATE POLICY retention_batches_tenant ON app.retention_warning_batches FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY retention_batches_service ON app.retention_warning_batches FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
CREATE POLICY retention_items_tenant ON app.retention_warning_items FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY retention_items_service ON app.retention_warning_items FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.retention_warning_batches TO lexon_app;
GRANT SELECT,INSERT,UPDATE ON app.retention_warning_items TO lexon_app;
REVOKE DELETE,TRUNCATE ON app.retention_warning_batches FROM lexon_app;
REVOKE DELETE,TRUNCATE ON app.retention_warning_items FROM lexon_app;
--> statement-breakpoint
CREATE TABLE app.lifecycle_deletion_work (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  resource_type text NOT NULL CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts')),
  resource_id uuid NOT NULL,
  basis text NOT NULL CHECK (basis IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention')),
  actor_user_id uuid,
  idempotency_key text NOT NULL CHECK (octet_length(idempotency_key) BETWEEN 1 AND 255),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','running','completed','failed','cancelled')),
  object_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  stream_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  cache_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  UNIQUE (org_id,idempotency_key),
  CHECK (jsonb_typeof(object_keys)='array' AND jsonb_typeof(stream_keys)='array' AND jsonb_typeof(cache_keys)='array'),
  CHECK ((status='completed')=(completed_at IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX lifecycle_deletion_work_status ON app.lifecycle_deletion_work(status,created_at,org_id,id) WHERE status IN ('planned','running','failed');
ALTER TABLE app.lifecycle_deletion_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.lifecycle_deletion_work FORCE ROW LEVEL SECURITY;
CREATE POLICY lifecycle_work_tenant ON app.lifecycle_deletion_work FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY lifecycle_work_service ON app.lifecycle_deletion_work FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.lifecycle_deletion_work TO lexon_app;
REVOKE DELETE,TRUNCATE ON app.lifecycle_deletion_work FROM lexon_app;
--> statement-breakpoint
CREATE TABLE app.personal_export_jobs (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  storage_org_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed','expired')),
  object_key text CHECK (object_key IS NULL OR (octet_length(object_key) BETWEEN 1 AND 512 AND object_key ~ '^personal-exports/[A-Za-z0-9._/-]+\.zip$')),
  file_count integer CHECK (file_count IS NULL OR file_count>=0),
  byte_count integer CHECK (byte_count IS NULL OR byte_count>=0),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  CHECK ((status='completed')=(object_key IS NOT NULL AND file_count IS NOT NULL AND byte_count IS NOT NULL AND expires_at IS NOT NULL)),
  CHECK (expires_at IS NULL OR completed_at IS NULL OR expires_at=completed_at+interval '15 minutes')
);
--> statement-breakpoint
CREATE UNIQUE INDEX personal_export_one_active ON app.personal_export_jobs(user_id) WHERE status IN ('queued','running');
CREATE INDEX personal_export_status_created ON app.personal_export_jobs(status,created_at,id) WHERE status IN ('queued','running');
ALTER TABLE app.personal_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.personal_export_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_export_owner ON app.personal_export_jobs FOR ALL TO lexon_app
  USING (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY personal_export_service ON app.personal_export_jobs FOR ALL TO lexon_migrator USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.personal_export_jobs TO lexon_app;
REVOKE DELETE,TRUNCATE ON app.personal_export_jobs FROM lexon_app;
