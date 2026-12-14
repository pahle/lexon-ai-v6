ALTER TABLE app.ai_runs
  ADD COLUMN parent_run_id uuid,
  ADD COLUMN root_run_id uuid,
  ADD COLUMN depth smallint NOT NULL DEFAULT 0;
ALTER TABLE app.ai_runs
  ADD CONSTRAINT ai_runs_depth_range CHECK (depth IN (0,1)),
  ADD CONSTRAINT ai_runs_subagent_child_only CHECK (profile_id<>'subagent' OR depth=1),
  ADD CONSTRAINT ai_runs_hierarchy_shape CHECK (
    (depth=0 AND parent_run_id IS NULL AND root_run_id IS NULL)
    OR (depth=1 AND parent_run_id IS NOT NULL AND root_run_id=parent_run_id AND parent_run_id<>id)
  ),
  ADD CONSTRAINT ai_runs_parent_fk FOREIGN KEY (org_id,parent_run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE,
  ADD CONSTRAINT ai_runs_root_fk FOREIGN KEY (org_id,root_run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE;
CREATE INDEX ai_runs_parent_status ON app.ai_runs(org_id,parent_run_id,status,created_at,id);
CREATE INDEX ai_runs_root_created ON app.ai_runs(org_id,root_run_id,created_at,id);
--> statement-breakpoint

-- Child runs carry empty resourceIds and are deliberately narrower than their
-- parent: only the initiating owner may read or mutate them through lexon_app.
-- Parent/chat/message projections remain the shared-viewer read surface.
CREATE POLICY ai_runs_child_owner_only ON app.ai_runs AS RESTRICTIVE
  FOR ALL TO lexon_app
  USING (
    depth=0
    OR initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
  )
  WITH CHECK (
    depth=0
    OR initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
  );
--> statement-breakpoint

CREATE TABLE app.ai_delegations (
  org_id uuid NOT NULL,
  delegation_id uuid NOT NULL,
  parent_run_id uuid NOT NULL,
  root_run_id uuid NOT NULL,
  parent_operation_id uuid NOT NULL,
  child_run_id uuid,
  depth smallint NOT NULL CHECK (depth=1),
  title text NOT NULL CHECK (octet_length(title) BETWEEN 1 AND 80),
  effort text NOT NULL CHECK (effort IN ('quick','standard','deep')),
  status text NOT NULL CHECK (status IN ('queued','running','completed','incomplete','failed','cancelled','refused')),
  document_ids jsonb CHECK (
    document_ids IS NULL OR (jsonb_typeof(document_ids)='array' AND jsonb_array_length(document_ids)<=32)
  ),
  budget_snapshot jsonb NOT NULL CHECK (octet_length(budget_snapshot::text)<=16384),
  step_count integer NOT NULL DEFAULT 0 CHECK (step_count>=0),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms>=0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  PRIMARY KEY (org_id,delegation_id),
  UNIQUE (org_id,parent_run_id,parent_operation_id),
  UNIQUE (org_id,child_run_id),
  CONSTRAINT ai_delegations_parent_fk FOREIGN KEY (org_id,parent_run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE,
  CONSTRAINT ai_delegations_root_fk FOREIGN KEY (org_id,root_run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE,
  CONSTRAINT ai_delegations_child_fk FOREIGN KEY (org_id,child_run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE,
  CONSTRAINT ai_delegations_operation_fk FOREIGN KEY (org_id,parent_run_id,parent_operation_id)
    REFERENCES app.ai_operations(org_id,run_id,id) ON DELETE CASCADE,
  CONSTRAINT ai_delegations_root_shape CHECK (root_run_id=parent_run_id AND parent_run_id<>child_run_id)
);
CREATE INDEX ai_delegations_parent_status ON app.ai_delegations(org_id,parent_run_id,status,created_at,delegation_id);
CREATE INDEX ai_delegations_root_created ON app.ai_delegations(org_id,root_run_id,created_at,delegation_id);
ALTER TABLE app.ai_delegations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.ai_delegations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_boundary ON app.ai_delegations FOR ALL TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
CREATE POLICY ai_delegations_owner_only ON app.ai_delegations AS RESTRICTIVE
  FOR ALL TO lexon_app
  USING (EXISTS (
    SELECT 1 FROM app.ai_runs parent
    WHERE parent.org_id=ai_delegations.org_id AND parent.id=ai_delegations.parent_run_id
      AND parent.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM app.ai_runs parent
    WHERE parent.org_id=ai_delegations.org_id AND parent.id=ai_delegations.parent_run_id
      AND parent.initiating_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
  ));
CREATE POLICY ai_delegations_internal ON app.ai_delegations FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE, DELETE ON app.ai_delegations TO lexon_app;
