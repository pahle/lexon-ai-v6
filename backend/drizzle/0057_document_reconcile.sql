-- F7 task 7: reconciliation service-lane functions. The sweep is cross-tenant
-- by nature — it must discover rows no org-bound session can see (tombstoned
-- documents are invisible even to their own org through RLS) — so discovery
-- and convergence live in SECURITY DEFINER functions in the ops schema, the
-- same lane pattern as the processing helpers in 0053. Storage bytes are
-- never touched here; the worker deletes objects itself.
CREATE OR REPLACE FUNCTION ops.document_reconcile_dead_files(grace_before timestamptz)
RETURNS TABLE(org_id uuid, session_id uuid, id uuid, quarantine_object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT f.org_id, f.session_id, f.id, f.quarantine_object_key
  FROM app.document_upload_session_files f
  WHERE f.state IN ('pending','uploaded','completing')
    AND f.quarantine_object_key IS NOT NULL
    AND f.created_at < grace_before;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_object_live(p_key text)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.document_upload_session_files f
    JOIN app.document_upload_sessions s
      ON s.org_id=f.org_id AND s.id=f.session_id
    WHERE f.quarantine_object_key=p_key
      AND f.state IN ('pending','uploaded','completing')
      AND s.state='open'
      AND s.expires_at > clock_timestamp()
  );
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_cancel_file(
  p_org uuid, p_session uuid, p_file uuid
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  updated integer;
BEGIN
  UPDATE app.document_upload_session_files f
  SET state='cancelled', updated_at=clock_timestamp()
  WHERE f.org_id=p_org AND f.session_id=p_session AND f.id=p_file
    AND f.state IN ('pending','uploaded','completing');
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated > 0;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_stuck_versions(lease_before timestamptz)
RETURNS TABLE(org_id uuid, id uuid, created_by_user_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT v.org_id, v.id, v.created_by_user_id
  FROM app.document_versions v
  WHERE v.status IN ('scanning','validating','extracting','chunking')
    AND v.processing_claimed_at IS NOT NULL
    AND v.processing_claimed_at < lease_before;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_tombstones(grace_before timestamptz)
RETURNS TABLE(org_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT d.org_id, d.id
  FROM app.documents d
  WHERE d.deleted_at IS NOT NULL AND d.deleted_at < grace_before;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_tombstone_keys(p_org uuid, p_document uuid)
RETURNS TABLE(object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT v.object_key
  FROM app.document_versions v
  WHERE v.org_id=p_org AND v.document_id=p_document AND v.object_key IS NOT NULL;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_reconcile_delete_tombstone(p_org uuid, p_document uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM app.document_versions v
  WHERE v.org_id=p_org AND v.document_id=p_document;
  DELETE FROM app.documents d
  WHERE d.org_id=p_org AND d.id=p_document AND d.deleted_at IS NOT NULL;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed > 0;
END;
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_dead_files(timestamptz) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_object_live(text) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_cancel_file(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_stuck_versions(timestamptz) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_tombstones(timestamptz) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_tombstone_keys(uuid,uuid) TO lexon_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_delete_tombstone(uuid,uuid) TO lexon_app;
