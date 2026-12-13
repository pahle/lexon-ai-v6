CREATE FUNCTION ops.organization_deletion_set_error(p_job uuid,p_error_code text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  UPDATE app.organization_deletion_jobs SET error_code=p_error_code
   WHERE id=p_job AND status='running';
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_set_error(uuid,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_set_error(uuid,text) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_destroy_key(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  UPDATE app.organization_keys SET destroyed_at=clock_timestamp()
   WHERE org_id=p_org AND destroyed_at IS NULL;
  RETURN EXISTS (SELECT 1 FROM app.organization_keys WHERE org_id=p_org AND destroyed_at IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_destroy_key(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_destroy_key(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_cleanup(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM app.document_deletion_work WHERE org_id=p_org)
    OR EXISTS (SELECT 1 FROM app.chat_deletion_work WHERE org_id=p_org AND phase<>'complete') THEN
    RETURN false;
  END IF;

  -- Org-scoped rows converge child-to-parent. Audit events and the deletion
  -- ledger are deliberately excluded: they are append-only evidence and carry
  -- ids/metadata rather than content. organization_keys is also retained as a
  -- destroyed-key tombstone rather than a reusable secret row.
  DELETE FROM ops.outbox WHERE org_id=p_org;
  DELETE FROM app.usage_events WHERE org_id=p_org;
  DELETE FROM app.ai_operations WHERE org_id=p_org;
  DELETE FROM app.ai_attempts WHERE org_id=p_org;
  DELETE FROM app.ai_steps WHERE org_id=p_org;
  DELETE FROM app.ai_checkpoints WHERE org_id=p_org;
  DELETE FROM app.ai_step_permit_references WHERE org_id=p_org;
  DELETE FROM app.ai_runs WHERE org_id=p_org;

  DELETE FROM app.message_workflow_applications WHERE org_id=p_org;
  DELETE FROM app.message_citations WHERE org_id=p_org;
  DELETE FROM app.message_feedback WHERE org_id=p_org;
  DELETE FROM app.message_search_activity WHERE org_id=p_org;
  DELETE FROM app.chat_mutation_requests WHERE org_id=p_org;
  DELETE FROM app.chat_create_requests WHERE org_id=p_org;
  DELETE FROM app.chat_messages WHERE org_id=p_org;
  DELETE FROM app.chat_runs WHERE org_id=p_org;
  DELETE FROM app.chat_shares WHERE org_id=p_org;
  DELETE FROM app.chat_deleted_ids WHERE org_id=p_org;
  DELETE FROM app.chat_deletion_work WHERE org_id=p_org;
  DELETE FROM app.chats WHERE org_id=p_org;

  DELETE FROM app.document_version_ocr_pages WHERE org_id=p_org;
  DELETE FROM app.document_chunks WHERE org_id=p_org;
  DELETE FROM app.document_versions WHERE org_id=p_org;
  DELETE FROM app.document_upload_session_files WHERE org_id=p_org;
  DELETE FROM app.document_upload_sessions WHERE org_id=p_org;
  DELETE FROM app.document_deletion_work WHERE org_id=p_org;
  DELETE FROM app.documents WHERE org_id=p_org;
  DELETE FROM app.folders WHERE org_id=p_org;

  DELETE FROM app.project_instructions WHERE org_id=p_org;
  DELETE FROM app.project_denies WHERE org_id=p_org;
  DELETE FROM app.project_members WHERE org_id=p_org;
  DELETE FROM app.projects WHERE org_id=p_org;

  DELETE FROM app.quick_actions WHERE org_id=p_org;
  DELETE FROM app.workflow_shares WHERE org_id=p_org;
  DELETE FROM app.workflows WHERE org_id=p_org;
  DELETE FROM app.memory_items WHERE org_id=p_org;
  DELETE FROM app.memory_settings WHERE org_id=p_org;
  DELETE FROM app.retention_warning_items WHERE org_id=p_org;
  DELETE FROM app.retention_warning_batches WHERE org_id=p_org;
  DELETE FROM app.legal_holds WHERE org_id=p_org;
  DELETE FROM app.organization_retention_policies WHERE org_id=p_org;
  DELETE FROM app.audit_export_jobs WHERE org_id=p_org OR requester_org_id=p_org;
  DELETE FROM app.personal_export_jobs WHERE storage_org_id=p_org;
  DELETE FROM app.organization_usage_quotas WHERE org_id=p_org;
  DELETE FROM app.lifecycle_deletion_work WHERE org_id=p_org;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_cleanup(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_cleanup(uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_complete(
  p_org uuid,p_job uuid,p_now timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  DELETE FROM auth.invitation WHERE organization_id=p_org;
  DELETE FROM auth.member WHERE organization_id=p_org;
  UPDATE auth.organization SET state='deleted' WHERE id=p_org AND kind='team';
  UPDATE app.organization_deletion_jobs
    SET status='completed',completed_at=p_now
   WHERE id=p_job AND org_id=p_org AND status='running';
  IF NOT FOUND THEN RAISE EXCEPTION 'organization deletion completion missing' USING ERRCODE='22023'; END IF;
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
    VALUES(gen_random_uuid(),1,'organization.deletion_completed.v1',p_now,'success',p_org,
      jsonb_build_object('deletionJobId',p_job));
  INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
    VALUES(gen_random_uuid(),1,'deletion.completed.v1',p_now,'success',p_org,
      jsonb_build_object('deletionJobId',p_job));
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_complete(uuid,uuid,timestamptz) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_complete(uuid,uuid,timestamptz) TO lexon_app;
--> statement-breakpoint
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0117;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  uuid_re CONSTANT text := '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
BEGIN
  IF event->>'type' NOT IN ('organization.deletion_completed.v1','account.deletion_completed.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0117(event);
    RETURN;
  END IF;
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object'
    OR jsonb_typeof(metadata->'deletionJobId') IS DISTINCT FROM 'string'
    OR metadata->>'deletionJobId' !~* uuid_re
    OR (metadata ? 'errorCode' AND jsonb_typeof(metadata->'errorCode') IS DISTINCT FROM 'string') THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(event) LOOP
    IF NOT (field = ANY(ARRAY['version','eventId','type','occurredAt','outcome','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId','metadata'])) THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['eventId','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId'] LOOP
    IF event ? field AND (jsonb_typeof(event->field) IS DISTINCT FROM 'string' OR event->>field !~* uuid_re) THEN
      RAISE EXCEPTION 'Invalid audit identifier' USING ERRCODE='23514';
    END IF;
  END LOOP;
  IF jsonb_typeof(event->'occurredAt') IS DISTINCT FROM 'string'
    OR event->>'occurredAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?Z$' THEN
    RAISE EXCEPTION 'Invalid audit timestamp' USING ERRCODE='23514';
  END IF;
  PERFORM (event->>'occurredAt')::timestamptz;
  IF event->>'type' LIKE '%.deletion_completed.v1' AND event->>'outcome' IS DISTINCT FROM 'success' THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
  IF event->>'type' LIKE 'organization.%' AND NOT (event ? 'orgId') THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF field NOT IN ('deletionJobId','errorCode') THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE='23514';
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
