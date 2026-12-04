-- F7 task 10: document deletion convergence. Tombstoned documents are
-- invisible even to their own org through RLS, and project deletion
-- hard-cascades document rows away entirely — so neither row can feed the
-- storage sweep. Following the chat_deletion_work pattern from 0049, the
-- deleting transaction writes work rows capturing every object key BEFORE
-- the rows vanish; the sweeper lane (cross-tenant SECURITY DEFINERs, same
-- as 0057's reconcile lane) discovers work rows, purges the bytes itself,
-- then finishes any surviving tombstone rows. Storage bytes are never
-- touched here; the worker deletes objects and only then finishes rows.

CREATE TABLE app.document_deletion_work (
  org_id uuid NOT NULL,
  document_id uuid NOT NULL,
  object_keys jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id, document_id)
);
--> statement-breakpoint
ALTER TABLE app.document_deletion_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_deletion_work FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Work rows are lane-internal: written inside SECURITY DEFINER deletion
-- definers and read by the sweeper — both execute as lexon_migrator. The
-- role-scoped internal policy mirrors chat_deletion_work_internal in 0049;
-- no tenant lane ever reads this table directly.
CREATE POLICY document_deletion_work_internal ON app.document_deletion_work
  TO lexon_migrator USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_cleanup_pending(grace_before timestamptz)
RETURNS TABLE(org_id uuid, document_id uuid, object_keys jsonb)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT w.org_id, w.document_id, w.object_keys
  FROM app.document_deletion_work w
  WHERE w.created_at < grace_before
  ORDER BY w.created_at;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_cleanup_finish(p_org uuid, p_document uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- M2 precondition discipline: the function is cross-tenant and granted to
  -- lexon_app, so it must never hard-delete outside the legitimate sweep.
  -- Without a work row there is nothing to converge — touch nothing.
  PERFORM 1 FROM app.document_deletion_work
    WHERE org_id=p_org AND document_id=p_document FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Document/version rows may be hard-deleted only when the document is
  -- absent (the project-delete cascade already wiped it) or tombstoned.
  -- A live document is a refusal even when a work row exists.
  PERFORM 1 FROM app.documents
    WHERE org_id=p_org AND id=p_document AND deleted_at IS NULL;
  IF FOUND THEN RETURN false; END IF;
  -- Called after the object purge: removes the work row and hard-deletes
  -- any surviving tombstone rows (standalone document deletion leaves the
  -- rows; project deletion already cascaded them). Re-entry is harmless.
  DELETE FROM app.document_versions WHERE org_id=p_org AND document_id=p_document;
  DELETE FROM app.documents WHERE org_id=p_org AND id=p_document;
  DELETE FROM app.document_deletion_work WHERE org_id=p_org AND document_id=p_document;
  RETURN true;
END;
$$;
--> statement-breakpoint
-- PG 17 ACL check: CREATE OR REPLACE fails here because 0049's REVOKE
-- stripped lexon_migrator's EXECUTE grant on its own function — the house
-- pattern for replacing a definer is DROP + CREATE (see provision.ts's
-- rewind commentary). The grants below restore 0049's exact posture.
DROP FUNCTION ops.project_delete(uuid,uuid,uuid,integer);
--> statement-breakpoint
CREATE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_project app.projects%ROWTYPE;
  chat_row app.chats%ROWTYPE;
  chat_run_ids uuid[];
  chat_permit_refs jsonb;
  run_id uuid;
  chats jsonb := '[]'::jsonb;
  document_count integer := 0;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_project_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR input_grace_ms IS NULL OR input_grace_ms < 1
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
  SELECT * INTO locked_project FROM app.projects
    WHERE org_id=context_org AND id=input_project_id FOR UPDATE;
  IF NOT FOUND OR locked_project.owner_user_id IS DISTINCT FROM context_user THEN
    RETURN NULL;
  END IF;
  -- Document fanout: capture every version object key into deletion work
  -- rows BEFORE the project row delete cascades the document rows away —
  -- the sweeper converges bytes from the work rows afterwards. Tombstoning
  -- is unnecessary here because the cascade removes the rows wholesale.
  INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
  SELECT d.org_id, d.id, COALESCE(keys.keys, '[]'::jsonb)
  FROM app.documents d
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(key) AS keys FROM (
      SELECT v.object_key AS key FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.object_key IS NOT NULL
      UNION
      SELECT f.quarantine_object_key FROM app.document_upload_session_files f
      JOIN app.document_versions v
        ON v.org_id=f.org_id AND v.id=f.resulting_version_id
      WHERE v.org_id=d.org_id AND v.document_id=d.id
        AND f.quarantine_object_key IS NOT NULL
    ) all_keys
  ) keys ON true
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  GET DIAGNOSTICS document_count = ROW_COUNT;
  FOR chat_row IN
    SELECT * FROM app.chats
      WHERE org_id=context_org AND project_id=input_project_id AND deleted_at IS NULL
      ORDER BY id FOR UPDATE
  LOOP
    UPDATE app.chats SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
      WHERE org_id=chat_row.org_id AND id=chat_row.id;
    SELECT array_agg(cr.run_id ORDER BY cr.run_id) INTO chat_run_ids
      FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id AND cr.chat_id=chat_row.id;
    chat_run_ids:=COALESCE(chat_run_ids,'{}'::uuid[]);
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'orgId',p.org_id,'runId',p.run_id,'sequence',p.sequence,
        'expectedVersion',p.expected_version,'stepId',p.step_id,
        'fence',p.fence,'slot',p.slot,'ownerToken',p.owner_token)
        ORDER BY p.run_id,p.sequence),'[]'::jsonb) INTO chat_permit_refs
      FROM app.ai_step_permit_references p
      WHERE p.org_id=chat_row.org_id AND p.user_id=chat_row.owner_user_id
        AND p.run_id=ANY(chat_run_ids);
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES (chat_row.org_id,chat_row.owner_user_id,chat_row.id,'grace',
        chat_run_ids,chat_permit_refs,clock_timestamp()+input_grace_ms*interval '1 millisecond');
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=clock_timestamp()
      WHERE r.org_id=chat_row.org_id AND r.initiating_user_id=chat_row.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
          AND cr.chat_id=chat_row.id AND cr.run_id=r.id AND cr.kind='answer');
    FOREACH run_id IN ARRAY chat_run_ids LOOP
      PERFORM pg_notify('lexon_chat_deleted',run_id::text);
    END LOOP;
    chats:=chats || jsonb_build_object(
      'chatId',chat_row.id,'ownerUserId',chat_row.owner_user_id,'runIds',chat_run_ids);
  END LOOP;
  DELETE FROM app.projects WHERE org_id=context_org AND id=input_project_id;
  RETURN jsonb_build_object('chatCount',jsonb_array_length(chats),'chats',chats,
    'documentCount',document_count);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) FROM PUBLIC,lexon_auth,lexon_migrator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) TO lexon_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_cleanup_pending(timestamptz) FROM PUBLIC,lexon_auth,lexon_app;
REVOKE ALL ON FUNCTION ops.document_cleanup_finish(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_pending(timestamptz) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_finish(uuid,uuid) TO lexon_app;
--> statement-breakpoint
-- Standalone document deletion tombstones through a SECURITY DEFINER for
-- the same reason chats do (0026): postgres enforces the SELECT policy as
-- an implicit WITH CHECK on UPDATE, so an app-lane UPDATE can never set
-- deleted_at — the row would become invisible to its own writer. The
-- definer validates the tenant-context binding and the delete discipline
-- internally, captures every object key, and lands tombstone plus work row
-- atomically. Absent and invisible collapse to not_found identically;
-- a visible member without the right is forbidden (M1).
CREATE FUNCTION ops.document_mark_deleted(input_org_id uuid,input_user_id uuid,input_document_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_document app.documents%ROWTYPE;
  access text;
  keys jsonb;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_document_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  access:=ops.lexon_project_access(context_org,locked_document.project_id,context_user);
  -- M1: invisible (none) collapses to not_found; a member who can see the
  -- document but lacks the right is forbidden — distinct by design.
  IF access='none' THEN RETURN 'not_found'; END IF;
  IF access='owner' THEN NULL;
  ELSIF access='editor' AND locked_document.uploaded_by_user_id=context_user THEN NULL;
  ELSE RETURN 'forbidden';
  END IF;
  SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) INTO keys FROM (
    SELECT v.object_key AS key FROM app.document_versions v
    WHERE v.org_id=context_org AND v.document_id=input_document_id AND v.object_key IS NOT NULL
    UNION
    SELECT f.quarantine_object_key FROM app.document_upload_session_files f
    JOIN app.document_versions v
      ON v.org_id=f.org_id AND v.id=f.resulting_version_id
    WHERE v.org_id=context_org AND v.document_id=input_document_id
      AND f.quarantine_object_key IS NOT NULL
  ) all_keys;
  UPDATE app.documents SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE org_id=context_org AND id=input_document_id;
  INSERT INTO app.document_deletion_work (org_id,document_id,object_keys)
    VALUES (context_org,input_document_id,keys);
  RETURN 'deleted';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) TO lexon_app;
