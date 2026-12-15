-- F14 task 3: durable AI edit decision rows. revision_anchor is structural
-- schema-versioned metadata only — never document text — and the database
-- shape check bounds the envelope before service validation.
CREATE FUNCTION ops.document_editor_revision_anchor_valid(anchor jsonb)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE
SET search_path=pg_catalog,pg_temp AS $$
DECLARE entries jsonb; entry jsonb; key_count integer;
BEGIN
  IF anchor IS NULL OR jsonb_typeof(anchor)<>'object'
    OR jsonb_typeof(anchor->'v')<>'number' OR (anchor->>'v')::integer<>1
    OR jsonb_typeof(anchor->'partName')<>'string'
    OR char_length(anchor->>'partName') NOT BETWEEN 1 AND 260
    OR left(anchor->>'partName',1)<>'/'
    OR jsonb_typeof(anchor->'revisions')<>'array' THEN RETURN false; END IF;
  SELECT count(*) INTO key_count FROM jsonb_object_keys(anchor);
  IF key_count<>3 THEN RETURN false; END IF;
  entries:=anchor->'revisions';
  IF jsonb_array_length(entries) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(entries) LOOP
    IF jsonb_typeof(entry)<>'object'
      OR jsonb_typeof(entry->'kind')<>'string'
      OR (entry->>'kind') NOT IN ('insert','delete','moveFrom','moveTo','format')
      OR jsonb_typeof(entry->'id')<>'string'
      OR char_length(entry->>'id') NOT BETWEEN 1 AND 64
      OR jsonb_typeof(entry->'author')<>'string'
      OR char_length(entry->>'author') NOT BETWEEN 1 AND 240
      OR jsonb_typeof(entry->'date')<>'string'
      OR char_length(entry->>'date') NOT BETWEEN 1 AND 64
      OR jsonb_typeof(entry->'startParagraphId')<>'string'
      OR char_length(entry->>'startParagraphId') NOT BETWEEN 1 AND 128
      OR jsonb_typeof(entry->'endParagraphId')<>'string'
      OR char_length(entry->>'endParagraphId') NOT BETWEEN 1 AND 128
      OR jsonb_typeof(entry->'startOffset')<>'number'
      OR jsonb_typeof(entry->'endOffset')<>'number'
      OR (entry->>'startOffset')::numeric<0 OR (entry->>'startOffset')::numeric>1000000
      OR floor((entry->>'startOffset')::numeric)<>(entry->>'startOffset')::numeric
      OR (entry->>'endOffset')::numeric<0 OR (entry->>'endOffset')::numeric>1000000
      OR floor((entry->>'endOffset')::numeric)<>(entry->>'endOffset')::numeric
    THEN RETURN false; END IF;
    SELECT count(*) INTO key_count FROM jsonb_object_keys(entry);
    IF key_count<>8 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN others THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION ops.document_editor_revision_anchor_valid(jsonb) FROM PUBLIC,lexon_auth,lexon_app;
--> statement-breakpoint
CREATE TABLE app.document_edits (
  org_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  source_version_id uuid NOT NULL,
  result_version_id uuid NULL,
  run_id uuid NOT NULL,
  revision_anchor jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  reason_summary text NULL CHECK (reason_summary IS NULL OR (
    char_length(reason_summary) BETWEEN 1 AND 500
    AND position(E'\r' IN reason_summary)=0
    AND reason_summary !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]')),
  decided_by_user_id uuid NULL,
  decided_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT document_edits_document_fk FOREIGN KEY (org_id,document_id)
    REFERENCES app.documents(org_id,id) ON DELETE CASCADE,
  CONSTRAINT document_edits_source_version_fk FOREIGN KEY (org_id,source_version_id)
    REFERENCES app.document_versions(org_id,id) ON DELETE RESTRICT,
  CONSTRAINT document_edits_result_version_fk FOREIGN KEY (org_id,result_version_id)
    REFERENCES app.document_versions(org_id,id) ON DELETE RESTRICT,
  CONSTRAINT document_edits_run_fk FOREIGN KEY (org_id,run_id)
    REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE,
  CONSTRAINT document_edits_status_check CHECK (status IN ('pending','accepted','rejected','stale')),
  CONSTRAINT document_edits_revision_anchor_shape CHECK (ops.document_editor_revision_anchor_valid(revision_anchor)),
  CONSTRAINT document_edits_decision_shape CHECK (
    (status='pending' AND decided_by_user_id IS NULL AND decided_at IS NULL)
    OR (status<>'pending' AND (decided_by_user_id IS NULL) = (decided_at IS NULL)))
);
ALTER TABLE app.document_edits ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_edits FORCE ROW LEVEL SECURITY;
CREATE INDEX document_edits_document_status ON app.document_edits(org_id,document_id,status,created_at DESC);
CREATE INDEX document_edits_run ON app.document_edits(org_id,run_id,created_at);
--> statement-breakpoint
CREATE POLICY document_edits_select ON app.document_edits FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
CREATE POLICY document_edits_insert ON app.document_edits FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY document_edits_update ON app.document_edits FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_document_access(org_id,document_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY document_edits_internal ON app.document_edits FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.document_edits TO lexon_app;
