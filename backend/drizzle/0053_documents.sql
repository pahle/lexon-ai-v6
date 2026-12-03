-- F7 task 3 (spec section 4): document tables, FORCE RLS project-wall
-- policies through the F6 access definers, and the worker-only processing
-- primitives in ops. Names/text are K1: policies and definers never expose
-- them beyond the owning transaction. Renumbered 0052 -> 0053 because the
-- chat_mutation_requests unique index took 0052.

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE app.documents (
  org_id uuid NOT NULL,
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  uploaded_by_user_id uuid NOT NULL,
  display_name text NOT NULL CHECK (char_length(display_name) <= 240),
  current_version_id uuid NULL,
  version_count integer NOT NULL DEFAULT 0,
  deleted_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id)
);
--> statement-breakpoint
ALTER TABLE app.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.documents FORCE ROW LEVEL SECURITY;
CREATE INDEX documents_project_name ON app.documents (org_id,project_id,lower(display_name),id);
CREATE INDEX documents_project_created ON app.documents (org_id,project_id,created_at,id);
--> statement-breakpoint
CREATE TABLE app.document_versions (
  org_id uuid NOT NULL,
  id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_number integer NOT NULL,
  original_file_name text NOT NULL CHECK (char_length(original_file_name) <= 240),
  media_type text NOT NULL CHECK (media_type IN (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  object_key text NULL,
  status text NOT NULL DEFAULT 'uploaded' CHECK (status IN (
    'uploaded','scanning','validating','extracting','chunking','ready','failed','blocked')),
  stage text NULL,
  reason_code text NULL,
  page_count integer NULL,
  low_text_pages jsonb NOT NULL DEFAULT '[]',
  language text NULL,
  processing_attempts integer NOT NULL DEFAULT 0,
  processing_claimed_at timestamptz NULL,
  processing_claim_token uuid NULL,
  next_retry_at timestamptz NULL,
  created_by_user_id uuid NOT NULL,
  activated_at timestamptz NULL,
  processed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  UNIQUE (org_id,document_id,version_number),
  CHECK (status <> 'ready' OR object_key IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE app.document_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE app.document_versions ADD CONSTRAINT document_versions_document_fk
  FOREIGN KEY (org_id,document_id) REFERENCES app.documents(org_id,id) ON DELETE CASCADE;
ALTER TABLE app.documents ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (org_id,current_version_id) REFERENCES app.document_versions(org_id,id);
CREATE INDEX document_versions_reconcile ON app.document_versions (org_id,status,id);
--> statement-breakpoint
CREATE TABLE app.document_chunks (
  org_id uuid NOT NULL,
  document_version_id uuid NOT NULL,
  chunk_index integer NOT NULL,
  text text NOT NULL,
  search_config text NOT NULL DEFAULT 'english',
  search_vector tsvector NOT NULL,
  anchor jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,document_version_id,chunk_index)
);
--> statement-breakpoint
ALTER TABLE app.document_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_chunks FORCE ROW LEVEL SECURITY;
ALTER TABLE app.document_chunks ADD CONSTRAINT document_chunks_version_fk
  FOREIGN KEY (org_id,document_version_id) REFERENCES app.document_versions(org_id,id) ON DELETE CASCADE;
CREATE INDEX document_chunks_search ON app.document_chunks USING gin (search_vector);
CREATE INDEX document_chunks_trgm ON app.document_chunks USING gin (text gin_trgm_ops);
--> statement-breakpoint
CREATE TABLE app.document_upload_sessions (
  org_id uuid NOT NULL,
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','completed','cancelled','expired')),
  file_count integer NOT NULL DEFAULT 0,
  total_bytes bigint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '1 hour',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id)
);
--> statement-breakpoint
ALTER TABLE app.document_upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_upload_sessions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE app.document_upload_session_files (
  org_id uuid NOT NULL,
  session_id uuid NOT NULL,
  id uuid NOT NULL,
  declared_name text NOT NULL CHECK (char_length(declared_name) <= 240),
  media_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
  target_document_id uuid NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN (
    'pending','uploaded','completing','completed','refused','cancelled')),
  refusal_reason text NULL,
  quarantine_object_key text NULL UNIQUE,
  resulting_document_id uuid NULL,
  resulting_version_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,session_id,id)
);
--> statement-breakpoint
ALTER TABLE app.document_upload_session_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_upload_session_files FORCE ROW LEVEL SECURITY;
ALTER TABLE app.document_upload_session_files ADD CONSTRAINT upload_session_files_session_fk
  FOREIGN KEY (org_id,session_id) REFERENCES app.document_upload_sessions(org_id,id) ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE app.document_upload_sessions ADD CONSTRAINT upload_sessions_project_fk
  FOREIGN KEY (org_id,project_id) REFERENCES app.projects(org_id,id) ON DELETE CASCADE;
ALTER TABLE app.documents ADD CONSTRAINT documents_project_fk
  FOREIGN KEY (org_id,project_id) REFERENCES app.projects(org_id,id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE TABLE app.organization_keys (
  org_id uuid NOT NULL,
  dek_id uuid NOT NULL,
  kek_kid text NOT NULL,
  wrapped_dek bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  destroyed_at timestamptz NULL,
  PRIMARY KEY (org_id)
);
--> statement-breakpoint
ALTER TABLE app.organization_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.organization_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- RLS policies. Reads require org binding, a live parent document and the
-- F6 project access definer — the definer internally binds claims, checks
-- org membership and applies deny-before-owner, so no policy reads the
-- project tables directly. Writes are the owner/editor arm.

CREATE POLICY documents_access_select ON app.documents FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none');
CREATE POLICY documents_access_insert ON app.documents FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND uploaded_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY documents_access_update ON app.documents FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND deleted_at IS NULL
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY documents_internal ON app.documents FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.documents TO lexon_app;
--> statement-breakpoint
CREATE POLICY document_versions_access_select ON app.document_versions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY document_versions_access_insert ON app.document_versions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY document_versions_internal ON app.document_versions FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.document_versions TO lexon_app;
--> statement-breakpoint
CREATE POLICY document_chunks_access_select ON app.document_chunks FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_chunks.org_id AND v.id=document_chunks.document_version_id
      AND d.deleted_at IS NULL
      AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY document_chunks_internal ON app.document_chunks FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT ON app.document_chunks TO lexon_app;
--> statement-breakpoint
CREATE POLICY upload_sessions_access_select ON app.document_upload_sessions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY upload_sessions_access_insert ON app.document_upload_sessions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY upload_sessions_access_update ON app.document_upload_sessions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_project_access(org_id,project_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY upload_sessions_internal ON app.document_upload_sessions FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.document_upload_sessions TO lexon_app;
--> statement-breakpoint
CREATE POLICY upload_session_files_access_select ON app.document_upload_session_files FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND ops.lexon_project_access(s.org_id,s.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
    -- Deletion fence propagation, fail-closed like versions/chunks: a file
    -- linked to a document is visible only while that document itself is
    -- live-visible through its own RLS — a tombstoned document is invisible
    -- to the subquery, so the file hides with it. Unlinked files (pending
    -- uploads) carry no document lifecycle data and stay visible.
    AND (document_upload_session_files.resulting_document_id IS NULL
      AND document_upload_session_files.target_document_id IS NULL
      OR EXISTS (SELECT 1 FROM app.documents d
        WHERE d.org_id=document_upload_session_files.org_id
        AND d.id IN (document_upload_session_files.resulting_document_id,
          document_upload_session_files.target_document_id)
        AND d.deleted_at IS NULL)));
CREATE POLICY upload_session_files_access_insert ON app.document_upload_session_files FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND ops.lexon_project_access(s.org_id,s.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY upload_session_files_access_update ON app.document_upload_session_files FOR UPDATE TO lexon_app
  USING (org_id=NULLif(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND ops.lexon_project_access(s.org_id,s.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_upload_sessions s
      WHERE s.org_id=document_upload_session_files.org_id
      AND s.id=document_upload_session_files.session_id
      AND ops.lexon_project_access(s.org_id,s.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY upload_session_files_internal ON app.document_upload_session_files FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON app.document_upload_session_files TO lexon_app;
--> statement-breakpoint
-- organization_keys is never user-readable: no lexon_app policy at all.
-- The key-management path reaches it through internal lanes only (task 4).
CREATE POLICY organization_keys_internal ON app.organization_keys FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Worker processing primitives. Service lane only: org claims bound, no user
-- claim — the pipeline must survive the uploader losing access after enqueue,
-- and no user-bound code path may flip processing state. Outputs carry ids,
-- object metadata and status only — never names or chunk text beyond the
-- chunk-writer transaction itself. Claim/heartbeat/complete/fail bind the
-- lease token so reconciliation re-claims only after expiry.

CREATE OR REPLACE FUNCTION ops.document_processing_claim(
  input_org_id uuid, input_document_version_id uuid,
  input_claim_token uuid, input_lease_seconds integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_version app.document_versions%ROWTYPE;
  row_document app.documents%ROWTYPE;
  lease_interval interval;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('claimed',false); END IF;
  lease_interval:=make_interval(secs => GREATEST(COALESCE(input_lease_seconds,300),1));
  SELECT * INTO row_version FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('claimed',false); END IF;
  IF row_version.status IN ('ready','failed','blocked') THEN
    RETURN jsonb_build_object('claimed',false); END IF;
  IF row_version.processing_claim_token IS NOT NULL
    AND row_version.processing_claim_token IS DISTINCT FROM input_claim_token
    AND row_version.processing_claimed_at IS NOT NULL
    AND row_version.processing_claimed_at + lease_interval > clock_timestamp() THEN
    RETURN jsonb_build_object('claimed',false); END IF;
  UPDATE app.document_versions SET
    processing_claim_token=input_claim_token,
    processing_claimed_at=clock_timestamp(),
    processing_attempts=processing_attempts+1,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id;
  SELECT * INTO row_document FROM app.documents
   WHERE org_id=input_org_id AND id=row_version.document_id;
  RETURN jsonb_build_object(
    'claimed',true,
    'versionId',row_version.id,
    'documentId',row_version.document_id,
    'projectId',row_document.project_id,
    'versionNumber',row_version.version_number,
    'status',row_version.status,
    'stage',row_version.stage,
    'mediaType',row_version.media_type,
    'sizeBytes',row_version.size_bytes,
    'sha256',encode(row_version.sha256,'hex'),
    'objectKey',row_version.object_key,
    'processingAttempts',row_version.processing_attempts+1,
    'leaseUntil',clock_timestamp()+lease_interval);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_processing_heartbeat(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('extended',false); END IF;
  UPDATE app.document_versions SET processing_claimed_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND status NOT IN ('ready','failed','blocked');
  IF NOT FOUND THEN RETURN jsonb_build_object('extended',false); END IF;
  RETURN jsonb_build_object('extended',true);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_processing_complete(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_status text, input_object_key text, input_page_count integer,
  input_low_text_pages jsonb, input_language text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; owner_document uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_status NOT IN ('ready','blocked') THEN
    RETURN jsonb_build_object('completed',false); END IF;
  UPDATE app.document_versions SET
    status=input_status,
    object_key=COALESCE(input_object_key,object_key),
    page_count=COALESCE(input_page_count,page_count),
    low_text_pages=COALESCE(input_low_text_pages,low_text_pages),
    language=COALESCE(input_language,language),
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
   RETURNING document_id INTO owner_document;
  IF NOT FOUND THEN RETURN jsonb_build_object('completed',false); END IF;
  -- Highest ready version becomes current in the same transaction, so a
  -- version is never promoted before its chunks exist (chunks are written
  -- first through document_chunks_replace inside the claim).
  UPDATE app.documents d SET current_version_id=(
    SELECT v.id FROM app.document_versions v
     WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
     ORDER BY v.version_number DESC LIMIT 1), updated_at=clock_timestamp()
   WHERE d.org_id=input_org_id AND d.id=owner_document;
  RETURN jsonb_build_object('completed',true);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_processing_fail(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_stage text, input_reason_code text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('failed',false); END IF;
  UPDATE app.document_versions SET
    status='failed',
    stage=input_stage,
    reason_code=input_reason_code,
    processed_at=clock_timestamp(),
    processing_claim_token=NULL,
    processing_claimed_at=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token;
  IF NOT FOUND THEN RETURN jsonb_build_object('failed',false); END IF;
  RETURN jsonb_build_object('failed',true);
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_chunks_replace(
  input_org_id uuid, input_document_version_id uuid,
  input_claim_token uuid, input_chunks jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  owner_document uuid; written integer:=0; chunk jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_chunks IS NULL OR jsonb_typeof(input_chunks) <> 'array' THEN
    RETURN jsonb_build_object('replaced',false); END IF;
  SELECT document_id INTO owner_document FROM app.document_versions
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('replaced',false); END IF;
  DELETE FROM app.document_chunks
   WHERE org_id=input_org_id AND document_version_id=input_document_version_id;
  FOR chunk IN SELECT value FROM jsonb_array_elements(input_chunks) LOOP
    INSERT INTO app.document_chunks
      (org_id,document_version_id,chunk_index,text,search_vector,anchor)
    VALUES (
      input_org_id,input_document_version_id,
      (chunk->>'chunk_index')::integer,
      chunk->>'text',
      to_tsvector('english',chunk->>'text'),
      chunk->'anchor');
    written:=written+1;
  END LOOP;
  -- Promotion is idempotent here as well: the highest already-ready version
  -- stays current while this version finishes through complete.
  UPDATE app.documents d SET current_version_id=(
    SELECT v.id FROM app.document_versions v
     WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.status='ready'
     ORDER BY v.version_number DESC LIMIT 1), updated_at=clock_timestamp()
   WHERE d.org_id=input_org_id AND d.id=owner_document;
  RETURN jsonb_build_object('replaced',true,'count',written);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_processing_claim(uuid,uuid,uuid,integer) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_processing_heartbeat(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_chunks_replace(uuid,uuid,uuid,jsonb) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_processing_claim(uuid,uuid,uuid,integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_processing_heartbeat(uuid,uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_processing_complete(uuid,uuid,uuid,text,text,integer,jsonb,text) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_processing_fail(uuid,uuid,uuid,text,text) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_chunks_replace(uuid,uuid,uuid,jsonb) TO lexon_app;
