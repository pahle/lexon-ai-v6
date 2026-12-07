-- F7.1 task 11 (design spec §4.4): DOCX preview rendition orchestration.
-- The preview state machine (§4.1: not_needed | preparing | ready |
-- unavailable) is enforced through SECURITY DEFINER transitions guarded by
-- the machine context, exactly like the 0069 OCR definers:
-- document_versions is FORCE RLS with user-scoped policies, so machine
-- mutations must go through ops definers. Preview differs from OCR in three
-- deliberate ways: there is no queued state (the job itself is the only
-- work, so preparing begins at enqueue), there is no capacity gate or page
-- cap (the sandbox is the only scarce resource and busy is a wait, not a
-- failure), and conversion failures are terminal immediately — the same
-- bytes would fail the same way and the document is fully readable without
-- the rendition, so automatic retry has no value (§4.4). The retry
-- generation counter exists solely so editor requeues mint distinct
-- deterministic job ids per generation.

ALTER TABLE app.document_versions ADD COLUMN preview_attempts integer;
--> statement-breakpoint

-- Trigger-side transition: not_needed → preparing, written in the same
-- transaction as the pipeline completion and the outbox row. The definer
-- itself refuses non-DOCX media types — the preview rendition exists for
-- DOCX only (PDFs are read directly, images read through their converted
-- PDF), so the SQL machine is the second guard after the pipeline branch.
CREATE FUNCTION ops.document_preview_mark_preparing(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; updated integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('marked',false); END IF;
  UPDATE app.document_versions
    SET preview_state='preparing', updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' AND preview_state='not_needed'
     AND media_type='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('marked',updated > 0);
END $$;
--> statement-breakpoint

-- Job entry read lane: everything the preview job needs to decide and act,
-- in one machine-context read. `documentDeleted` drives the boundary stops
-- of spec §4.4; `mediaType` is the defense-in-depth guard against a
-- non-DOCX version ever reaching the conversion port; `objectKey` locates
-- the encrypted original the conversion consumes.
CREATE FUNCTION ops.document_preview_facts(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; row_record record;
  is_deleted boolean;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('found',false); END IF;
  SELECT v.id, v.document_id, v.status, v.media_type, v.preview_state,
         v.object_key, v.preview_rendition_object_id
    INTO row_record
    FROM app.document_versions v
   WHERE v.org_id=input_org_id AND v.id=input_document_version_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found',false); END IF;
  SELECT (d.deleted_at IS NOT NULL) INTO is_deleted
    FROM app.documents d
   WHERE d.org_id=input_org_id AND d.id=row_record.document_id;
  RETURN jsonb_build_object(
    'found',true,
    'documentId',row_record.document_id,
    'status',row_record.status,
    'mediaType',row_record.media_type,
    'state',row_record.preview_state,
    'objectKey',row_record.object_key,
    'renditionObjectId',row_record.preview_rendition_object_id,
    'documentDeleted',COALESCE(is_deleted,false));
END $$;
--> statement-breakpoint

-- Terminal transition: preparing → ready | unavailable. ready carries the
-- freshly stored rendition object id; unavailable carries a reason from the
-- fixed vocabulary only (never error text — no K1 path). Other transitions
-- refuse: a deleted document's stopped job, a superseded enqueue, or a
-- duplicate execution can never move the machine backwards or sideways.
CREATE FUNCTION ops.document_preview_finish(
  input_org_id uuid, input_document_version_id uuid,
  input_state text, input_reason text, input_rendition_object_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; updated integer;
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
     AND preview_state='preparing';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('finished',updated > 0);
END $$;
--> statement-breakpoint

-- Editor retry re-queue: unavailable → preparing, clearing the failure
-- reason. The returned generation (the incremented retry counter) feeds the
-- deterministic retry job id `preview-retry:{versionId}:{generation}`, so a
-- double-clicked retry in one generation converges on one row — the second
-- click refuses because the state already left unavailable — while a retry
-- after a later failure is a distinct job.
CREATE FUNCTION ops.document_preview_requeue(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; generation integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('requeued',false); END IF;
  UPDATE app.document_versions
    SET preview_state='preparing', preview_failure_reason=NULL,
        preview_attempts=COALESCE(preview_attempts,0)+1,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' AND preview_state='unavailable'
  RETURNING preview_attempts INTO generation;
  IF NOT FOUND THEN RETURN jsonb_build_object('requeued',false); END IF;
  RETURN jsonb_build_object('requeued',true,'generation',generation);
END $$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION ops.document_preview_mark_preparing(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_preview_facts(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_preview_requeue(uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_preview_mark_preparing(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_preview_facts(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_preview_finish(uuid,uuid,text,text,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_preview_requeue(uuid,uuid) TO lexon_app;
