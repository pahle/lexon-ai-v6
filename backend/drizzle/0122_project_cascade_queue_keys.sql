CREATE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer,p_queue_prefix text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  locked_project app.projects%ROWTYPE;
  chat_row app.chats%ROWTYPE;
  chat_run_ids uuid[];
  chat_permit_refs jsonb;
  stream_keys jsonb;
  cache_keys jsonb;
  run_id uuid;
  chats jsonb := '[]'::jsonb;
  document_count integer := 0;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_project_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR input_grace_ms IS NULL OR input_grace_ms < 1
    OR p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$'
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || context_org::text,0));
  SELECT * INTO locked_project FROM app.projects
    WHERE org_id=context_org AND id=input_project_id FOR UPDATE;
  IF NOT FOUND OR locked_project.owner_user_id IS DISTINCT FROM context_user THEN
    RETURN NULL;
  END IF;
  PERFORM ops.lifecycle_assert_no_legal_hold(context_org,'project',input_project_id);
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
  -- The ledger row is written in the same transaction and before the cascade
  -- delete. It intentionally preserves ids/object-key references after the
  -- document rows themselves are gone.
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
  SELECT d.org_id,gen_random_uuid(),1,'document',d.id,d.id,
    ops.document_deletion_version_ids(d.org_id,d.id),
    ops.document_deletion_object_keys(d.org_id,d.id),'[]'::jsonb,'[]'::jsonb,context_user,
    'project_cascade',clock_timestamp()
  FROM app.documents d
  WHERE d.org_id=context_org AND d.project_id=input_project_id;
  INSERT INTO app.lifecycle_deletion_work
    (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
  SELECT context_org,'document',d.id,'project_cascade',context_user,
    'project_cascade:document:'||d.id::text,'running',clock_timestamp()
  FROM app.documents d
  WHERE d.org_id=context_org AND d.project_id=input_project_id
  ON CONFLICT (org_id,idempotency_key) DO NOTHING;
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
    SELECT COALESCE(jsonb_agg(p_queue_prefix||':{run-streams}:'||id::text||':events'),'[]'::jsonb)
      INTO stream_keys FROM unnest(chat_run_ids) AS ids(id);
    SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) INTO cache_keys FROM (
      SELECT p_queue_prefix||':{run-streams}:'||id::text||':guard' AS key FROM unnest(chat_run_ids) AS ids(id)
      UNION ALL SELECT p_queue_prefix||':{run-streams}:'||id::text||':generation' FROM unnest(chat_run_ids) AS ids(id)
    ) keys;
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
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES (context_org,'chat',chat_row.id,'project_cascade',context_user,
        'project_cascade:chat:'||chat_row.id::text,'running',clock_timestamp())
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES (context_org,gen_random_uuid(),2,'chat',chat_row.id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,context_user,
        'project_cascade',clock_timestamp());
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
CREATE OR REPLACE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  RETURN ops.project_delete(input_org_id,input_user_id,input_project_id,input_grace_ms,'lexon');
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) FROM PUBLIC,lexon_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) TO lexon_app;
