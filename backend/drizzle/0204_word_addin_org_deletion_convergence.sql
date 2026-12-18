-- F19 task 10: organization deletion must converge the word-addin security
-- artifacts — handoff tickets and refresh grants are org-scoped rows, and
-- an explicit enumeration that omits them leaves orphaned residue behind an
-- org deletion. Hash-only by construction, but zero-orphan means zero.
ALTER FUNCTION ops.organization_deletion_cleanup(uuid) RENAME TO organization_deletion_cleanup_pre_0204;
--> statement-breakpoint
CREATE FUNCTION ops.organization_deletion_cleanup(p_org uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM app.document_deletion_work WHERE org_id=p_org)
    OR EXISTS (SELECT 1 FROM app.chat_deletion_work WHERE org_id=p_org AND phase<>'complete')
    OR EXISTS (SELECT 1 FROM app.lifecycle_deletion_work WHERE org_id=p_org AND resource_type='tabular_review' AND status<>'completed') THEN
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

  DELETE FROM app.tabular_cells WHERE org_id=p_org;
  DELETE FROM app.tabular_runs WHERE org_id=p_org;
  DELETE FROM app.tabular_exports WHERE org_id=p_org;
  DELETE FROM app.tabular_review_chats WHERE org_id=p_org;
  DELETE FROM app.tabular_review_shares WHERE org_id=p_org;
  DELETE FROM app.tabular_columns WHERE org_id=p_org;
  DELETE FROM app.tabular_rows WHERE org_id=p_org;
  DELETE FROM app.tabular_reviews WHERE org_id=p_org;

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

  DELETE FROM app.word_addin_refresh_grants WHERE org_id=p_org;
  DELETE FROM app.word_addin_handoff_tickets WHERE org_id=p_org;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_cleanup(uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_cleanup(uuid) TO lexon_app;
