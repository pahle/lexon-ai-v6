-- F7 task 10: document deletion fanout and the cleanup sweeper lane.
-- Tombstoned documents are invisible even to their own org through RLS, so
-- discovery and physical convergence live in SECURITY DEFINER lane functions
-- — the same cross-tenant pattern as the 0057 reconciliation lane. Storage
-- bytes are never touched here; the worker deletes objects itself and only
-- then finishes rows. project_delete gains document fanout: a project
-- deletion must tombstone its documents in the same transaction so their
-- bytes converge through the sweeper instead of leaking.

CREATE OR REPLACE FUNCTION ops.document_cleanup_pending(grace_before timestamptz)
RETURNS TABLE(org_id uuid, id uuid, deleted_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT d.org_id, d.id, d.deleted_at
  FROM app.documents d
  WHERE d.deleted_at IS NOT NULL
    AND d.deleted_at < grace_before
  ORDER BY d.deleted_at;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_cleanup_objects(p_org uuid, p_document uuid)
RETURNS TABLE(version_id uuid, object_key text, quarantine_object_key text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT v.id, v.object_key, f.quarantine_object_key
  FROM app.document_versions v
  LEFT JOIN app.document_upload_session_files f
    ON f.org_id=v.org_id AND f.resulting_version_id=v.id
  WHERE v.org_id=p_org AND v.document_id=p_document
    AND EXISTS (SELECT 1 FROM app.documents d
      WHERE d.org_id=p_org AND d.id=p_document AND d.deleted_at IS NOT NULL);
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.document_cleanup_finish(p_org uuid, p_document uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Physical row convergence is only legal once tombstoned: the worker calls
  -- this after the object purge, and re-entry is harmless because the rows
  -- are simply gone. Chunks cascade with versions through the composite FK.
  IF NOT EXISTS (SELECT 1 FROM app.documents d
    WHERE d.org_id=p_org AND d.id=p_document AND d.deleted_at IS NOT NULL) THEN
    RETURN false;
  END IF;
  DELETE FROM app.document_versions WHERE org_id=p_org AND document_id=p_document;
  DELETE FROM app.documents WHERE org_id=p_org AND id=p_document;
  RETURN true;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer) RETURNS jsonb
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
  -- Document fanout: tombstone every live document of the project in this
  -- transaction. Reads fence immediately through the deleted_at predicates;
  -- bytes and rows converge through the cleanup lane afterwards.
  UPDATE app.documents SET deleted_at=clock_timestamp(),updated_at=clock_timestamp()
   WHERE org_id=context_org AND project_id=input_project_id AND deleted_at IS NULL;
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
REVOKE ALL ON FUNCTION ops.document_cleanup_pending(timestamptz) FROM PUBLIC,lexon_auth,lexon_app;
REVOKE ALL ON FUNCTION ops.document_cleanup_objects(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
REVOKE ALL ON FUNCTION ops.document_cleanup_finish(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_pending(timestamptz) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_objects(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_finish(uuid,uuid) TO lexon_app;
