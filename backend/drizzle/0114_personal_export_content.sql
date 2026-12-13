CREATE FUNCTION ops.personal_export_resource_batch(
  p_user uuid,p_kind text,p_after_org uuid,p_after_id uuid,p_after_version uuid,p_limit integer
) RETURNS TABLE(org_id uuid,id uuid,version_id uuid,payload jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'personal export resources require service lane' USING ERRCODE='42501';
  END IF;
  IF p_user IS NULL OR p_kind NOT IN ('chat','document','memory','workflow','quickAction')
    OR p_limit IS NULL OR p_limit<1 OR p_limit>500 THEN
    RAISE EXCEPTION 'invalid personal export resource input' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
  SELECT rows.org_id,rows.id,rows.version_id,rows.payload FROM (
    SELECT c.org_id,c.id,NULL::uuid AS version_id,
      jsonb_build_object('title',c.title,'createdAt',c.created_at,'lastActivityAt',c.last_activity_at) AS payload
      FROM app.chats c
      WHERE p_kind='chat' AND c.owner_user_id=p_user AND c.deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM auth.member m WHERE m.organization_id=c.org_id AND m.user_id=p_user)
        AND (c.org_id>p_after_org OR (c.org_id=p_after_org AND c.id>p_after_id))
    UNION ALL
    SELECT d.org_id,d.id,v.id,
      jsonb_build_object('documentId',d.id,'versionId',v.id,'originalFileName',v.original_file_name,
        'mediaType',v.media_type,'sizeBytes',v.size_bytes,'objectKey',v.object_key,'createdAt',v.created_at)
      FROM app.documents d JOIN app.document_versions v
        ON v.org_id=d.org_id AND v.document_id=d.id
      WHERE p_kind='document' AND d.uploaded_by_user_id=p_user AND d.deleted_at IS NULL
        AND v.object_key IS NOT NULL
        AND EXISTS (SELECT 1 FROM auth.member m WHERE m.organization_id=d.org_id AND m.user_id=p_user)
        AND (d.org_id>p_after_org OR (d.org_id=p_after_org AND d.id>p_after_id)
          OR (d.org_id=p_after_org AND d.id=p_after_id AND v.id>p_after_version))
    UNION ALL
    SELECT mi.org_id,mi.id,NULL::uuid,
      jsonb_build_object('scope',mi.scope,'projectId',mi.project_id,'content',mi.content,
        'source',mi.source,'createdAt',mi.created_at,'updatedAt',mi.updated_at)
      FROM app.memory_items mi
      WHERE p_kind='memory' AND mi.created_by=p_user
        AND EXISTS (SELECT 1 FROM auth.member m WHERE m.organization_id=mi.org_id AND m.user_id=p_user)
        AND (mi.org_id>p_after_org OR (mi.org_id=p_after_org AND mi.id>p_after_id))
    UNION ALL
    SELECT w.org_id,w.id,NULL::uuid,
      jsonb_build_object('slug',w.slug,'title',w.title,'description',w.description,
        'instructions',w.instructions,'practiceArea',w.practice_area,'jurisdictions',w.jurisdictions,
        'language',w.language,'createdAt',w.created_at,'updatedAt',w.updated_at)
      FROM app.workflows w
      WHERE p_kind='workflow' AND w.scope='personal' AND w.created_by=p_user
        AND EXISTS (SELECT 1 FROM auth.member m WHERE m.organization_id=w.org_id AND m.user_id=p_user)
        AND (w.org_id>p_after_org OR (w.org_id=p_after_org AND w.id>p_after_id))
    UNION ALL
    SELECT q.org_id,q.id,NULL::uuid,
      jsonb_build_object('workflowId',q.workflow_id,'name',q.name,'prompt',q.prompt,
        'requiresDocument',q.requires_document,'enabled',q.enabled,'sortOrder',q.sort_order,
        'createdAt',q.created_at,'updatedAt',q.updated_at)
      FROM app.quick_actions q
      WHERE p_kind='quickAction' AND q.user_id=p_user
        AND EXISTS (SELECT 1 FROM auth.member m WHERE m.organization_id=q.org_id AND m.user_id=p_user)
        AND (q.org_id>p_after_org OR (q.org_id=p_after_org AND q.id>p_after_id))
  ) rows
  ORDER BY rows.org_id,rows.id,rows.version_id NULLS FIRST
  LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION ops.personal_export_resource_batch(uuid,text,uuid,uuid,uuid,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.personal_export_resource_batch(uuid,text,uuid,uuid,uuid,integer) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.personal_export_message_batch(
  p_user uuid,p_org uuid,p_chat uuid,p_before timestamptz,
  p_after_created timestamptz,p_after_id uuid,p_limit integer
) RETURNS TABLE(id uuid,parent_message_id uuid,role text,user_text text,effort text,run_id uuid,
  assistant_text text,run_status text,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'personal export messages require service lane' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM app.chats c JOIN auth.member m ON m.organization_id=c.org_id AND m.user_id=p_user
    WHERE c.org_id=p_org AND c.id=p_chat AND c.owner_user_id=p_user AND c.deleted_at IS NULL
  ) THEN RETURN; END IF;
  RETURN QUERY
  SELECT m.id,m.parent_message_id,m.role,m.user_text,m.effort,m.run_id,
    r.final_output AS assistant_text,r.status AS run_status,m.created_at
  FROM app.chat_messages m
  LEFT JOIN app.ai_runs r ON r.org_id=m.org_id AND r.id=m.run_id
  WHERE m.org_id=p_org AND m.chat_id=p_chat AND m.created_at<=p_before
    AND (p_after_created IS NULL OR m.created_at>p_after_created
      OR (m.created_at=p_after_created AND m.id>p_after_id))
  ORDER BY m.created_at,m.id
  LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION ops.personal_export_message_batch(uuid,uuid,uuid,timestamptz,timestamptz,uuid,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.personal_export_message_batch(uuid,uuid,uuid,timestamptz,timestamptz,uuid,integer) TO lexon_app;
