-- F7.1 task 14: enrichment lifecycle, reconciliation classification, and
-- terminal audit events. Derived-object keys carry a kind dimension so the
-- worker can enumerate storage safely; this migration teaches deletion to
-- capture the pointed derivations, adds the SQL classifier the sweep uses to
-- distinguish live pointed objects from garbage generations, and makes the
-- terminal OCR/preview definers emit ids/counts/reason-codes-only audit rows
-- atomically with their state transitions.

DROP FUNCTION ops.document_reconcile_delete_tombstone(uuid,uuid);
--> statement-breakpoint
CREATE FUNCTION ops.document_reconcile_delete_tombstone(p_org uuid, p_document uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  removed integer;
BEGIN
  -- Hard deletion is only the tombstone convergence step. A live document
  -- must not lose its current pointer or versions even if this service-lane
  -- definer is invoked outside the reconcile worker.
  PERFORM 1 FROM app.documents
  WHERE org_id=p_org AND id=p_document AND deleted_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE app.documents SET current_version_id=NULL
  WHERE org_id=p_org AND id=p_document;
  DELETE FROM app.document_versions v
  WHERE v.org_id=p_org AND v.document_id=p_document;
  DELETE FROM app.documents d
  WHERE d.org_id=p_org AND d.id=p_document AND d.deleted_at IS NOT NULL;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed > 0;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_reconcile_delete_tombstone(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_reconcile_delete_tombstone(uuid,uuid) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.document_cleanup_finish(uuid,uuid);
--> statement-breakpoint
CREATE FUNCTION ops.document_cleanup_finish(p_org uuid, p_document uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM app.document_deletion_work
    WHERE org_id=p_org AND document_id=p_document FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM app.documents
    WHERE org_id=p_org AND id=p_document AND deleted_at IS NULL;
  IF FOUND THEN RETURN false; END IF;
  -- Clear the self-referencing current pointer before hard-deleting version
  -- rows. Project deletion has usually cascaded everything already; standalone
  -- deletion still owns both rows here.
  UPDATE app.documents SET current_version_id=NULL
    WHERE org_id=p_org AND id=p_document;
  DELETE FROM app.document_versions WHERE org_id=p_org AND document_id=p_document;
  DELETE FROM app.documents WHERE org_id=p_org AND id=p_document;
  DELETE FROM app.document_deletion_work WHERE org_id=p_org AND document_id=p_document;
  RETURN true;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_cleanup_finish(uuid,uuid) FROM PUBLIC,lexon_auth,lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_cleanup_finish(uuid,uuid) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.document_mark_deleted(uuid,uuid,uuid);
--> statement-breakpoint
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
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/ocr-artifact/' || v.ocr_artifact_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=context_org AND v.document_id=input_document_id AND v.ocr_artifact_object_id IS NOT NULL
    UNION
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/converted-pdf/' || v.converted_pdf_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=context_org AND v.document_id=input_document_id AND v.converted_pdf_object_id IS NOT NULL
    UNION
    SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
           '/preview-rendition/' || v.preview_rendition_object_id::text
    FROM app.document_versions v
    WHERE v.org_id=context_org AND v.document_id=input_document_id AND v.preview_rendition_object_id IS NOT NULL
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
GRANT EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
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
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/ocr-artifact/' || v.ocr_artifact_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.ocr_artifact_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/converted-pdf/' || v.converted_pdf_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.converted_pdf_object_id IS NOT NULL
      UNION
      SELECT 'active/' || v.org_id::text || '/' || v.document_id::text || '/' || v.id::text ||
             '/preview-rendition/' || v.preview_rendition_object_id::text
      FROM app.document_versions v
      WHERE v.org_id=d.org_id AND v.document_id=d.id AND v.preview_rendition_object_id IS NOT NULL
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
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.document_derived_object_state(
  input_org_id uuid, input_document_id uuid, input_document_version_id uuid,
  input_kind text, input_object_id uuid
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp STABLE AS $$
DECLARE row_record record; deleted_document boolean;
BEGIN
  IF input_kind NOT IN ('ocr-artifact','converted-pdf','preview-rendition')
    OR input_org_id IS NULL OR input_document_id IS NULL
    OR input_document_version_id IS NULL OR input_object_id IS NULL THEN
    RETURN 'orphan';
  END IF;
  SELECT v.ocr_state, v.ocr_artifact_object_id, v.converted_pdf_object_id,
         v.preview_state, v.preview_rendition_object_id, v.status
    INTO row_record
    FROM app.document_versions v
   WHERE v.org_id=input_org_id AND v.document_id=input_document_id
     AND v.id=input_document_version_id;
  IF NOT FOUND THEN RETURN 'orphan'; END IF;
  SELECT (d.deleted_at IS NOT NULL) INTO deleted_document
    FROM app.documents d
   WHERE d.org_id=input_org_id AND d.id=input_document_id;
  IF NOT FOUND OR deleted_document THEN RETURN 'orphan'; END IF;
  IF input_kind='converted-pdf' THEN
    IF row_record.converted_pdf_object_id=input_object_id THEN RETURN 'live'; END IF;
    IF row_record.status IN ('uploaded','scanning','validating','converting','extracting','chunking') THEN
      RETURN 'retain';
    END IF;
    RETURN 'orphan';
  END IF;
  IF input_kind='preview-rendition' THEN
    IF row_record.preview_rendition_object_id=input_object_id THEN RETURN 'live'; END IF;
    IF row_record.preview_state='preparing' THEN RETURN 'retain'; END IF;
    RETURN 'orphan';
  END IF;
  IF row_record.ocr_artifact_object_id=input_object_id THEN RETURN 'live'; END IF;
  -- Superseded OCR checkpoints are deliberately retained while the version
  -- is nonterminal: they may be the committed input chain of an in-flight or
  -- resumable run. Once terminal (or once the version/document is gone), a
  -- generation not pointed by the row is garbage.
  IF row_record.ocr_state IN ('queued','waiting_capacity','running') THEN
    RETURN 'retain';
  END IF;
  RETURN 'orphan';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_derived_object_state(uuid,uuid,uuid,text,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_derived_object_state(uuid,uuid,uuid,text,uuid) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.document_ocr_finish(uuid,uuid,text,text);
--> statement-breakpoint
CREATE FUNCTION ops.document_ocr_finish(
  input_org_id uuid, input_document_version_id uuid,
  input_state text, input_reason text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; updated integer;
  owner_document uuid; owner_project uuid; low_confidence_count integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL
    OR input_state NOT IN ('done','done_partial','failed') THEN
    RETURN jsonb_build_object('finished',false); END IF;
  UPDATE app.document_versions
    SET ocr_state=input_state,
        ocr_pages_done=CASE WHEN input_state='failed'
          THEN ocr_pages_done ELSE ocr_pages_total END,
        ocr_failure_reason=CASE WHEN input_state='failed'
          THEN input_reason ELSE NULL END,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND ocr_state='running'
  RETURNING document_id INTO owner_document;
  GET DIAGNOSTICS updated = ROW_COUNT;
  IF updated > 0 THEN
    SELECT project_id INTO owner_project FROM app.documents
     WHERE org_id=input_org_id AND id=owner_document;
    SELECT count(*)::integer INTO low_confidence_count
      FROM app.document_version_ocr_pages p
     WHERE p.org_id=input_org_id AND p.version_id=input_document_version_id
       AND p.outcome='low_confidence';
    IF input_state IN ('done','done_partial') THEN
      INSERT INTO ops.audit_events
        (event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES
        (gen_random_uuid(),1,'document.ocr_completed.v1',clock_timestamp(),'success',input_org_id,
         jsonb_build_object('projectId',owner_project,'documentId',owner_document,
           'documentVersionId',input_document_version_id,
           'pagesDone',(SELECT v.ocr_pages_done FROM app.document_versions v
             WHERE v.org_id=input_org_id AND v.id=input_document_version_id),
           'pagesTotal',(SELECT v.ocr_pages_total FROM app.document_versions v
             WHERE v.org_id=input_org_id AND v.id=input_document_version_id),
           'lowConfidencePages',low_confidence_count));
    END IF;
    IF input_state='done_partial' THEN
      INSERT INTO ops.audit_events
        (event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES
        (gen_random_uuid(),1,'document.ocr_limit_reached.v1',clock_timestamp(),'success',input_org_id,
         jsonb_build_object('projectId',owner_project,'documentId',owner_document,
           'documentVersionId',input_document_version_id,
           'pagesTotal',(SELECT v.ocr_pages_total FROM app.document_versions v
             WHERE v.org_id=input_org_id AND v.id=input_document_version_id),
           'pagesOverLimit',(SELECT v.ocr_page_limit_total FROM app.document_versions v
             WHERE v.org_id=input_org_id AND v.id=input_document_version_id)));
    END IF;
    IF input_state='failed' THEN
      INSERT INTO ops.audit_events
        (event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES
        (gen_random_uuid(),1,'document.ocr_failed.v1',clock_timestamp(),'failure',input_org_id,
         jsonb_build_object('projectId',owner_project,'documentId',owner_document,
           'documentVersionId',input_document_version_id,
           'reason',CASE WHEN input_reason IN ('source_missing','artifact_missing','artifact_store_failed','invalid_args','spawn_failed','no_envelope','envelope_malformed','timeout','driver_failed','encrypted_pdf','fillable_form','input_invalid_pdf','page_out_of_range','hocr_missing','ocrmypdf_failed','ocrmypdf_spawn_failed','output_missing','ocr_failed') THEN input_reason ELSE 'ocr_failed' END));
    END IF;
  END IF;
  RETURN jsonb_build_object('finished',updated > 0);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_ocr_finish(uuid,uuid,text,text) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_ocr_finish(uuid,uuid,text,text) TO lexon_app;
--> statement-breakpoint
DROP FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid);
--> statement-breakpoint
CREATE FUNCTION ops.document_preview_finish(
  input_org_id uuid, input_document_version_id uuid,
  input_state text, input_reason text, input_rendition_object_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; updated integer;
  owner_document uuid; owner_project uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL
    OR input_state NOT IN ('ready','unavailable') THEN
    RETURN jsonb_build_object('finished',false); END IF;
  IF input_state='ready' AND input_rendition_object_id IS NULL THEN
    RETURN jsonb_build_object('finished',false); END IF;
  IF input_state='unavailable' AND (input_reason IS NULL OR input_reason NOT IN
    ('conversion_failed','conversion_timeout','conversion_unavailable','source_missing')) THEN
    RETURN jsonb_build_object('finished',false); END IF;
  UPDATE app.document_versions
    SET preview_state=input_state,
        preview_failure_reason=CASE WHEN input_state='unavailable'
          THEN input_reason ELSE NULL END,
        preview_rendition_object_id=CASE WHEN input_state='ready'
          THEN input_rendition_object_id ELSE NULL END,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND preview_state='preparing'
  RETURNING document_id INTO owner_document;
  GET DIAGNOSTICS updated = ROW_COUNT;
  IF updated > 0 AND input_state='unavailable' THEN
    SELECT project_id INTO owner_project FROM app.documents
     WHERE org_id=input_org_id AND id=owner_document;
    INSERT INTO ops.audit_events
      (event_id,version,type,occurred_at,outcome,org_id,metadata)
    VALUES
      (gen_random_uuid(),1,'document.preview_failed.v1',clock_timestamp(),'failure',input_org_id,
       jsonb_build_object('projectId',owner_project,'documentId',owner_document,
         'documentVersionId',input_document_version_id,'reason',input_reason));
  END IF;
  RETURN jsonb_build_object('finished',updated > 0);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid) TO lexon_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  correlated boolean;
BEGIN
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(event) LOOP
    IF NOT (field = ANY(ARRAY['version','eventId','type','occurredAt','outcome','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId','metadata'])) THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['eventId','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId'] LOOP
    IF event ? field AND (jsonb_typeof(event->field) IS DISTINCT FROM 'string'
      OR event->>field !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'Invalid audit identifier' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF jsonb_typeof(event->'occurredAt') IS DISTINCT FROM 'string'
    OR event->>'occurredAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?Z$' THEN
    RAISE EXCEPTION 'Invalid audit timestamp' USING ERRCODE = '23514';
  END IF;
  PERFORM (event->>'occurredAt')::timestamptz;
  correlated := CASE WHEN event ? 'subjectUserId' THEN
    NOT (metadata ? 'subjectHmac' OR metadata ? 'keyId')
  ELSE
    jsonb_typeof(metadata->'subjectHmac') = 'string' AND metadata->>'subjectHmac' ~ '^[a-f0-9]{64}$'
    AND jsonb_typeof(metadata->'keyId') = 'string' AND metadata->>'keyId' ~ '^[a-z0-9_-]{1,32}$'
  END;
  CASE event->>'type'
    WHEN 'identity.sign_in_failed.v1' THEN
      allowed_metadata := ARRAY['reason','subjectHmac','keyId'];
      valid := event->>'outcome' = 'failure' AND correlated
        AND metadata->>'reason' IN ('invalid_credentials','disabled','invalid_factor','rate_limited');
    WHEN 'identity.security_changed.v1' THEN
      allowed_metadata := ARRAY['action'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['subjectUserId','actorUserId','sessionId']
        AND metadata->>'action' IN ('enrollment_started','disabled','recovery_regenerated','mfa_verified','reauthenticated');
    WHEN 'identity.account_changed.v1' THEN
      allowed_metadata := ARRAY['action'];
      valid := event->>'outcome' = 'success' AND event ? 'subjectUserId'
        AND metadata->>'action' IN ('password_changed','password_reset','email_change_requested','email_changed','sessions_revoked','signed_out');
    WHEN 'identity.sign_in_succeeded.v1' THEN
      allowed_metadata := ARRAY['channel'];
      valid := event->>'outcome' = 'success' AND event ? 'subjectUserId'
        AND metadata->>'channel' IN ('cookie','bearer');
    WHEN 'platform.admin_activated.v1' THEN
      allowed_metadata:=ARRAY['additional'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId','sessionId'] AND jsonb_typeof(metadata->'additional')='boolean';
    WHEN 'platform.provisioning_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','orgId','invitationId'] AND metadata->>'action' IN ('created','resent','owner_replaced','cancelled');
    WHEN 'platform.user_disabled_changed.v1' THEN
      allowed_metadata:=ARRAY['disabled'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'] AND jsonb_typeof(metadata->'disabled')='boolean';
    WHEN 'identity.session_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId','sessionId'] AND metadata->>'action' IN ('bearer_issued','revoked');
    WHEN 'organization.member_departed.v1' THEN
      allowed_metadata:=ARRAY['reason'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId'] AND metadata->>'reason' IN ('leave','remove');
    WHEN 'organization.member_role_changed.v1' THEN
      allowed_metadata:=ARRAY['previousRole','role'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId'] AND metadata->>'previousRole' IN ('member','admin','owner') AND metadata->>'role' IN ('member','admin','owner');
    WHEN 'organization.invitation_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','invitationId']
        AND metadata->>'action' IN ('created','resent','cancelled','declined','accepted','expired_replaced');
    WHEN 'organization.settings_changed.v1' THEN
      allowed_metadata := ARRAY['fields'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'fields')='array' AND jsonb_array_length(metadata->'fields') BETWEEN 1 AND 3
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(metadata->'fields') AS entries(value) WHERE entries.value NOT IN ('"name"'::jsonb,'"slug"'::jsonb,'"require2fa"'::jsonb))
        AND (SELECT count(DISTINCT entries.value) FROM jsonb_array_elements(metadata->'fields') AS entries(value))=jsonb_array_length(metadata->'fields');
    WHEN 'organization.created.v1' THEN
      allowed_metadata := ARRAY['kind','source'];
      valid := event->>'outcome' = 'success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'kind' IN ('personal','team') AND metadata->>'source' IN ('user','platform');
    WHEN 'platform.admin_setup_invoked.v1' THEN
      allowed_metadata := ARRAY['additional','status','subjectHmac','keyId'];
      valid := correlated AND jsonb_typeof(metadata->'additional') = 'boolean'
        AND ((metadata->>'status' IN ('created','pending') AND event->>'outcome' = 'success')
          OR (metadata->>'status' = 'refused' AND event->>'outcome' = 'refused'));
    WHEN 'platform.user_sessions_revoked.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'];
    WHEN 'platform.verification_email_resent.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'];
    WHEN 'platform.organization_members_viewed.v1' THEN
      allowed_metadata := ARRAY['page'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','orgId']
        AND jsonb_typeof(metadata->'page')='number' AND metadata->>'page' ~ '^[1-9][0-9]{0,8}$';
    WHEN 'platform.account_invitation_created.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_resent.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_cancelled.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_accepted.v1' THEN
      allowed_metadata := ARRAY['invitationId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId']
        AND event->>'actorUserId' = event->>'subjectUserId'
        AND jsonb_typeof(metadata->'invitationId')='string'
        AND metadata->>'invitationId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.created.v1' THEN
      allowed_metadata := ARRAY['projectId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.settings_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','fields'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'fields')='array' AND jsonb_array_length(metadata->'fields') BETWEEN 1 AND 3
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(metadata->'fields') AS entries(value) WHERE entries.value NOT IN ('"name"'::jsonb,'"matterNumber"'::jsonb,'"practiceArea"'::jsonb))
        AND (SELECT count(DISTINCT entries.value) FROM jsonb_array_elements(metadata->'fields') AS entries(value))=jsonb_array_length(metadata->'fields');
    WHEN 'project.instructions_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','action'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'action' IN ('set','cleared');
    WHEN 'project.member_added.v1' THEN
      allowed_metadata := ARRAY['projectId','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'role' IN ('viewer','editor');
    WHEN 'project.member_role_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','previousRole','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'previousRole' IN ('viewer','editor') AND metadata->>'role' IN ('viewer','editor');
    WHEN 'project.member_removed.v1' THEN
      allowed_metadata := ARRAY['projectId','reason'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (NOT (metadata ? 'reason') OR metadata->>'reason'='deny');
    WHEN 'project.deny_added.v1' THEN
      allowed_metadata := ARRAY['projectId','setByUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'setByUserId')='string'
        AND metadata->>'setByUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.deny_lifted.v1' THEN
      allowed_metadata := ARRAY['projectId','setByUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'setByUserId')='string'
        AND metadata->>'setByUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

    WHEN 'chat.shared.v1' THEN
      allowed_metadata := ARRAY['chatId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'chatId')='string'
        AND metadata->>'chatId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'chat.share_revoked.v1' THEN
      allowed_metadata := ARRAY['chatId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'chatId')='string'
        AND metadata->>'chatId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','chatCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'chatCount')='number';
    WHEN 'document.uploaded.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','versionNumber','sizeBytes'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number'
        AND jsonb_typeof(metadata->'sizeBytes')='number';
    WHEN 'document.upload_refused.v1' THEN
      allowed_metadata := ARRAY['projectId','reason'];
      valid := event->>'outcome'='refused' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.blocked.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.processing_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.version_created.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','versionNumber'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number';
    WHEN 'document.renamed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.downloaded.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.viewed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','sessionId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','versionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionCount')='number';
    WHEN 'document.ocr_completed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','pagesDone','pagesTotal','lowConfidencePages'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'pagesDone')='number'
        AND jsonb_typeof(metadata->'pagesTotal')='number'
        AND jsonb_typeof(metadata->'lowConfidencePages')='number';
    WHEN 'document.ocr_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('source_missing','artifact_missing','artifact_store_failed','invalid_args','spawn_failed','no_envelope','envelope_malformed','timeout','driver_failed','encrypted_pdf','fillable_form','input_invalid_pdf','page_out_of_range','hocr_missing','ocrmypdf_failed','ocrmypdf_spawn_failed','output_missing','ocr_failed');
    WHEN 'document.ocr_limit_reached.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','pagesTotal','pagesOverLimit'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'pagesTotal')='number'
        AND jsonb_typeof(metadata->'pagesOverLimit')='number';
    WHEN 'document.preview_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('conversion_failed','conversion_timeout','conversion_unavailable','source_missing');
    WHEN 'document.dek_created.v1' THEN
      allowed_metadata := ARRAY['dekId'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'dekId')='string'
        AND metadata->>'dekId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.kek_rewrapped.v1' THEN
      allowed_metadata := ARRAY['dekId'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'dekId')='string'
        AND metadata->>'dekId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    ELSE RAISE EXCEPTION 'Invalid audit type' USING ERRCODE = '23514';
  END CASE;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
