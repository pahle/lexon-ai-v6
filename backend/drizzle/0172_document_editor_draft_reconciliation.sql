-- F14 follow-up: classify encrypted working-draft object generations for the
-- reconciliation sweep. Draft saves write a new object before atomically
-- repointing the per-user row; if the process dies after commit but before
-- best-effort deletion of the superseded generation, the key shape itself is
-- the only durable evidence left. This definer lets the cross-tenant sweep ask
-- whether a structural draft key is still referenced without exposing bytes.
CREATE FUNCTION ops.document_editor_draft_object_live(
  input_org_id text, input_document_id text, input_user_id text, input_object_key text
) RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp STABLE AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.document_working_drafts d
    WHERE d.org_id::text=input_org_id
      AND d.document_id::text=input_document_id
      AND d.user_id::text=input_user_id
      AND d.object_key=input_object_key
  );
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_editor_draft_object_live(text,text,text,text) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_editor_draft_object_live(text,text,text,text) TO lexon_app;
