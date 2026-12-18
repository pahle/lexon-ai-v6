-- F13 core tabular-review schema. Every tenant table is organization-composite,
-- ENABLE+FORCE RLS, and fail-closed when either tenant claim is absent.
-- Extraction content (questions, values, reasoning, citation payloads) is K1;
-- access predicates expose only capability levels and never content.

CREATE TABLE app.tabular_reviews (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  matter_id uuid NULL,
  created_by_user_id uuid NOT NULL,
  name text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT tabular_reviews_matter_fk FOREIGN KEY (org_id,matter_id)
    REFERENCES app.projects(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_reviews_name_shape CHECK (
    char_length(name) BETWEEN 1 AND 160
    AND position(E'\r' IN name)=0
    AND name !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  )
);
CREATE INDEX tabular_reviews_org_updated ON app.tabular_reviews(org_id,updated_at DESC,id)
  WHERE deleted_at IS NULL;
CREATE INDEX tabular_reviews_matter ON app.tabular_reviews(org_id,matter_id)
  WHERE matter_id IS NOT NULL AND deleted_at IS NULL;
ALTER TABLE app.tabular_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_columns (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  position integer NOT NULL CHECK (position >= 0),
  label text NOT NULL,
  question text NOT NULL,
  output_type text NOT NULL CHECK (output_type IN (
    'text','number','currency','yes_no','single_select','multi_select','date')),
  options jsonb NULL,
  model_override text NULL CHECK (model_override IS NULL OR char_length(model_override) BETWEEN 1 AND 200),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,id),
  UNIQUE (org_id,review_id,position) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT tabular_columns_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_columns_label_shape CHECK (
    char_length(label) BETWEEN 1 AND 120
    AND position(E'\r' IN label)=0
    AND label !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT tabular_columns_question_shape CHECK (
    char_length(question) BETWEEN 1 AND 2000
    AND position(E'\r' IN question)=0
    AND question !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT tabular_columns_options_shape CHECK (
    (output_type IN ('single_select','multi_select') AND jsonb_typeof(options)='array' AND jsonb_array_length(options) BETWEEN 1 AND 100)
    OR (output_type NOT IN ('single_select','multi_select') AND options IS NULL)
  )
);
ALTER TABLE app.tabular_columns ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_columns FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_rows (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  position integer NOT NULL CHECK (position >= 0),
  document_version_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,id),
  UNIQUE (org_id,review_id,position) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (org_id,review_id,document_version_id),
  CONSTRAINT tabular_rows_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_rows_document_version_fk FOREIGN KEY (org_id,document_version_id)
    REFERENCES app.document_versions(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.tabular_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_rows FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_runs (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN (
    'queued','running','completed','completed_with_errors','failed','cancelled')),
  triggered_by_user_id uuid NOT NULL,
  cancelled_by_user_id uuid NULL,
  generation integer NOT NULL CHECK (generation > 0),
  target_cell_count integer NOT NULL DEFAULT 0 CHECK (target_cell_count >= 0),
  completed_cell_count integer NOT NULL DEFAULT 0 CHECK (completed_cell_count >= 0),
  error_cell_count integer NOT NULL DEFAULT 0 CHECK (error_cell_count >= 0),
  cancelled_cell_count integer NOT NULL DEFAULT 0 CHECK (cancelled_cell_count >= 0),
  estimated_model_calls integer NOT NULL DEFAULT 0 CHECK (estimated_model_calls >= 0),
  estimated_input_tokens_min integer NOT NULL DEFAULT 0 CHECK (estimated_input_tokens_min >= 0),
  estimated_input_tokens_max integer NOT NULL DEFAULT 0 CHECK (estimated_input_tokens_max >= 0),
  estimated_output_tokens integer NOT NULL DEFAULT 0 CHECK (estimated_output_tokens >= 0),
  estimated_cost_usd_min numeric NOT NULL DEFAULT 0 CHECK (estimated_cost_usd_min >= 0),
  estimated_cost_usd_max numeric NOT NULL DEFAULT 0 CHECK (estimated_cost_usd_max >= 0),
  actual_model_calls integer NOT NULL DEFAULT 0 CHECK (actual_model_calls >= 0),
  actual_input_tokens integer NOT NULL DEFAULT 0 CHECK (actual_input_tokens >= 0),
  actual_output_tokens integer NOT NULL DEFAULT 0 CHECK (actual_output_tokens >= 0),
  actual_cached_input_tokens integer NOT NULL DEFAULT 0 CHECK (actual_cached_input_tokens >= 0),
  actual_cost_usd numeric NOT NULL DEFAULT 0 CHECK (actual_cost_usd >= 0),
  error_code text NULL CHECK (error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 120),
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,id),
  CONSTRAINT tabular_runs_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_runs_estimate_order CHECK (
    estimated_input_tokens_min <= estimated_input_tokens_max
    AND estimated_cost_usd_min <= estimated_cost_usd_max
  )
);
CREATE INDEX tabular_runs_review_created ON app.tabular_runs(org_id,review_id,created_at DESC,id);
ALTER TABLE app.tabular_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_cells (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  row_id uuid NOT NULL,
  column_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending','running','done','error','stale','cancelled')),
  value_json jsonb NULL,
  reasoning text NULL,
  citations_json jsonb NOT NULL DEFAULT '[]',
  verification_state text NOT NULL DEFAULT 'pending' CHECK (verification_state IN (
    'not_applicable','pending','verified','unverified','low_confidence')),
  manually_edited boolean NOT NULL DEFAULT false,
  manual_note text NULL CHECK (manual_note IS NULL OR char_length(manual_note) <= 2000),
  manual_updated_by_user_id uuid NULL,
  manual_updated_at timestamptz NULL,
  run_id uuid NULL,
  model_id text NULL CHECK (model_id IS NULL OR char_length(model_id) <= 200),
  input_tokens integer NULL CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens integer NULL CHECK (output_tokens IS NULL OR output_tokens >= 0),
  cached_input_tokens integer NULL CHECK (cached_input_tokens IS NULL OR cached_input_tokens >= 0),
  cost_usd numeric NULL CHECK (cost_usd IS NULL OR cost_usd >= 0),
  error_code text NULL CHECK (error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 120),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,row_id,column_id),
  CONSTRAINT tabular_cells_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_cells_row_fk FOREIGN KEY (org_id,review_id,row_id)
    REFERENCES app.tabular_rows(org_id,review_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_cells_column_fk FOREIGN KEY (org_id,review_id,column_id)
    REFERENCES app.tabular_columns(org_id,review_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_cells_run_fk FOREIGN KEY (org_id,review_id,run_id)
    REFERENCES app.tabular_runs(org_id,review_id,id) ON DELETE SET NULL (run_id),
  CONSTRAINT tabular_cells_value_shape CHECK (
    value_json IS NULL OR jsonb_typeof(value_json)='object'
  ),
  CONSTRAINT tabular_cells_citations_shape CHECK (
    jsonb_typeof(citations_json)='array' AND jsonb_array_length(citations_json) <= 20
  ),
  CONSTRAINT tabular_cells_manual_shape CHECK (
    (manually_edited AND manual_updated_by_user_id IS NOT NULL AND manual_updated_at IS NOT NULL)
    OR (NOT manually_edited AND manual_updated_by_user_id IS NULL AND manual_updated_at IS NULL)
  )
);
CREATE INDEX tabular_cells_run ON app.tabular_cells(org_id,review_id,run_id,status);
ALTER TABLE app.tabular_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_cells FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_review_shares (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','editor')),
  granted_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,user_id),
  CONSTRAINT tabular_review_shares_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_review_shares_not_self CHECK (user_id <> granted_by_user_id)
);
CREATE INDEX tabular_review_shares_user ON app.tabular_review_shares(org_id,user_id);
ALTER TABLE app.tabular_review_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_review_shares FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_exports (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued','running','ready','failed','expired')),
  requested_by_user_id uuid NOT NULL,
  object_key text NULL UNIQUE CHECK (object_key IS NULL OR char_length(object_key) BETWEEN 1 AND 1024),
  error_code text NULL CHECK (error_code IS NULL OR char_length(error_code) BETWEEN 1 AND 120),
  expires_at timestamptz NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,id),
  CONSTRAINT tabular_exports_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_exports_ready_shape CHECK (
    (status='ready' AND object_key IS NOT NULL AND completed_at IS NOT NULL)
    OR (status<>'ready')
  )
);
ALTER TABLE app.tabular_exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_exports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

CREATE TABLE app.tabular_review_chats (
  org_id uuid NOT NULL,
  review_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  created_by_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,review_id,chat_id),
  UNIQUE (org_id,chat_id),
  CONSTRAINT tabular_review_chats_review_fk FOREIGN KEY (org_id,review_id)
    REFERENCES app.tabular_reviews(org_id,id) ON DELETE CASCADE,
  CONSTRAINT tabular_review_chats_chat_fk FOREIGN KEY (org_id,chat_id)
    REFERENCES app.chats(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.tabular_review_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.tabular_review_chats FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Claims-bound central access definer. Matter reviews derive solely from the
-- F6 matter capability (including ethical-wall denial); standalone reviews are
-- creator/share only and have no org-owner/admin escape. The level is the only
-- output. SECURITY DEFINER is required so policies do not recursively read
-- shares or project rows directly; the internal migrator lanes below keep the
-- definer itself fail-closed but service-readable.
CREATE FUNCTION ops.lexon_tabular_review_access(input_org_id uuid, input_review_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_matter uuid; row_creator uuid; share_role text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_review_id IS NULL THEN RETURN 'none'; END IF;
  IF NOT ops.lexon_org_member(input_org_id,input_user_id) THEN RETURN 'none'; END IF;
  SELECT r.matter_id,r.created_by_user_id INTO row_matter,row_creator
    FROM app.tabular_reviews r
    WHERE r.org_id=input_org_id AND r.id=input_review_id AND r.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF row_matter IS NOT NULL THEN
    RETURN ops.lexon_project_access(input_org_id,row_matter,input_user_id);
  END IF;
  IF row_creator=input_user_id THEN RETURN 'owner'; END IF;
  SELECT sh.role INTO share_role FROM app.tabular_review_shares sh
    WHERE sh.org_id=input_org_id AND sh.review_id=input_review_id
      AND sh.user_id=input_user_id;
  RETURN COALESCE(share_role,'none');
END $$;
REVOKE ALL ON FUNCTION ops.lexon_tabular_review_access(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_tabular_review_access(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint

-- Update WITH CHECK evaluates the post-update row. Soft-deleted rows are
-- intentionally invisible to the strict three-argument resolver, so the
-- update policy uses this transition-only resolver to retain the actor's
-- pre-delete capability while applying the deletion tombstone. It is not a
-- read oracle: every read policy continues to use the strict resolver, and
-- tabular_reviews_select separately requires deleted_at IS NULL.
CREATE FUNCTION ops.lexon_tabular_review_access_including_deleted(input_org_id uuid, input_review_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_matter uuid; row_creator uuid; share_role text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_review_id IS NULL THEN RETURN 'none'; END IF;
  IF NOT ops.lexon_org_member(input_org_id,input_user_id) THEN RETURN 'none'; END IF;
  SELECT r.matter_id,r.created_by_user_id INTO row_matter,row_creator
    FROM app.tabular_reviews r
    WHERE r.org_id=input_org_id AND r.id=input_review_id;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF row_matter IS NOT NULL THEN
    RETURN ops.lexon_project_access(input_org_id,row_matter,input_user_id);
  END IF;
  IF row_creator=input_user_id THEN RETURN 'owner'; END IF;
  SELECT sh.role INTO share_role FROM app.tabular_review_shares sh
    WHERE sh.org_id=input_org_id AND sh.review_id=input_review_id
      AND sh.user_id=input_user_id;
  RETURN COALESCE(share_role,'none');
END $$;
REVOKE ALL ON FUNCTION ops.lexon_tabular_review_access_including_deleted(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_tabular_review_access_including_deleted(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint

-- Soft deletion is a narrow definer because PostgreSQL evaluates update
-- WITH CHECK against the post-update row while capability resolution must
-- use the pre-delete standing. The function is claims-bound, re-checks the
-- central strict owner capability before mutating, is idempotent, and
-- returns only a boolean.
CREATE FUNCTION ops.lexon_tabular_review_soft_delete(input_org_id uuid, input_review_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org OR input_review_id IS NULL THEN
    RETURN false;
  END IF;
  IF ops.lexon_tabular_review_access(input_org_id,input_review_id,context_user)<>'owner' THEN
    RETURN false;
  END IF;
  UPDATE app.tabular_reviews r
  SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE r.org_id=input_org_id AND r.id=input_review_id AND r.deleted_at IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION ops.lexon_tabular_review_soft_delete(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_tabular_review_soft_delete(uuid,uuid) TO lexon_app;
--> statement-breakpoint

CREATE POLICY tabular_reviews_select ON app.tabular_reviews FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND ops.lexon_tabular_review_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_reviews_insert ON app.tabular_reviews FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,created_by_user_id)
    AND deleted_at IS NULL
    AND (matter_id IS NULL
      OR ops.lexon_project_access(org_id,matter_id,created_by_user_id) IN ('owner','editor')));
CREATE POLICY tabular_reviews_update ON app.tabular_reviews FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND ops.lexon_tabular_review_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access_including_deleted(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_reviews_delete ON app.tabular_reviews FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY tabular_reviews_internal ON app.tabular_reviews FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_columns_select ON app.tabular_columns FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_columns_write_insert ON app.tabular_columns FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_columns_write_update ON app.tabular_columns FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_columns_write_delete ON app.tabular_columns FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_columns_internal ON app.tabular_columns FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_rows_select ON app.tabular_rows FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_rows_write_insert ON app.tabular_rows FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_rows_write_update ON app.tabular_rows FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_rows_write_delete ON app.tabular_rows FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_rows_internal ON app.tabular_rows FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_cells_select ON app.tabular_cells FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_cells_write_insert ON app.tabular_cells FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_cells_write_update ON app.tabular_cells FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_cells_write_delete ON app.tabular_cells FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_cells_internal ON app.tabular_cells FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_runs_select ON app.tabular_runs FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_runs_write_insert ON app.tabular_runs FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND triggered_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_runs_write_update ON app.tabular_runs FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_runs_write_delete ON app.tabular_runs FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_runs_internal ON app.tabular_runs FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_review_shares_select ON app.tabular_review_shares FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_tabular_review_access(org_id,review_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY tabular_review_shares_insert ON app.tabular_review_shares FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND granted_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY tabular_review_shares_update ON app.tabular_review_shares FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY tabular_review_shares_delete ON app.tabular_review_shares FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY tabular_review_shares_internal ON app.tabular_review_shares FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_exports_select ON app.tabular_exports FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_exports_insert ON app.tabular_exports FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND requested_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_exports_update ON app.tabular_exports FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_exports_delete ON app.tabular_exports FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY tabular_exports_internal ON app.tabular_exports FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

CREATE POLICY tabular_review_chats_select ON app.tabular_review_chats FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY tabular_review_chats_insert ON app.tabular_review_chats FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY tabular_review_chats_delete ON app.tabular_review_chats FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_tabular_review_access(org_id,review_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY tabular_review_chats_internal ON app.tabular_review_chats FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint

GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_reviews TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_columns TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_rows TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_cells TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_runs TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_review_shares TO lexon_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.tabular_exports TO lexon_app;
GRANT SELECT,INSERT,DELETE ON app.tabular_review_chats TO lexon_app;
REVOKE TRUNCATE ON app.tabular_reviews,app.tabular_columns,app.tabular_rows,
  app.tabular_cells,app.tabular_runs,app.tabular_review_shares,
  app.tabular_exports,app.tabular_review_chats FROM lexon_app,lexon_auth,PUBLIC;
