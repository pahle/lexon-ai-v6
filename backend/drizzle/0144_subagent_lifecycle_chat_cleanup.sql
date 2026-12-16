-- F12 lifecycle closure: chat deletion treats depth-one subagent children as
-- part of their parent answer family. The run hierarchy is deliberately
-- enumerated through root_run_id (never keyspace scans) so cancellation,
-- usage settlement, row purge, permit cleanup, and Valkey deletion converge
-- on the same deterministic artifact set.

CREATE OR REPLACE FUNCTION ops.ai_chat_begin_delete_cancel(input_org_id uuid,input_user_id uuid,input_chat_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user OR input_chat_id IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:' || input_org_id::text,0));
  IF NOT EXISTS (SELECT 1 FROM app.chats c WHERE c.org_id=input_org_id AND c.id=input_chat_id
      AND c.owner_user_id=input_user_id AND c.deleted_at IS NOT NULL) THEN RETURN; END IF;
  UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,
    updated_at=clock_timestamp()
   WHERE r.org_id=input_org_id AND r.initiating_user_id=input_user_id
     AND r.status IN ('queued','running','awaiting_approval')
     AND (
       EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=input_org_id
         AND cr.chat_id=input_chat_id AND cr.run_id=r.id AND cr.kind='answer')
       OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=input_org_id
         AND cr.chat_id=input_chat_id AND cr.run_id=r.root_run_id AND cr.kind='answer')
     );
END $$;
REVOKE ALL ON FUNCTION ops.ai_chat_begin_delete_cancel(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.ai_chat_begin_delete_cancel(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.ai_chat_deleted_cancel_facts(
  input_org_id uuid,input_user_id uuid,input_run_id uuid,input_expected_version integer,
  input_sequence integer,input_step_id uuid,input_fence bigint
) RETURNS TABLE(run_status text,run_version integer,next_sequence integer,lease_until timestamptz,active_attempt_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; chat_id uuid; resource_ids jsonb; run_depth smallint;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:'||input_org_id::text,0));
  SELECT cr.chat_id INTO chat_id
    FROM app.ai_runs target
    JOIN app.chat_runs cr
      ON cr.org_id=target.org_id AND cr.run_id=COALESCE(target.root_run_id,target.id)
    JOIN app.chats c ON c.org_id=cr.org_id AND c.id=cr.chat_id
   WHERE target.org_id=input_org_id AND target.id=input_run_id
     AND cr.org_id=input_org_id
     AND c.owner_user_id=input_user_id AND c.deleted_at IS NOT NULL FOR UPDATE OF c;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT r.status,r.run_version,r.next_sequence,r.resolved_config->'resourceIds',r.depth
    INTO run_status,run_version,next_sequence,resource_ids,run_depth FROM app.ai_runs r
   WHERE r.org_id=input_org_id AND r.id=input_run_id
     AND ((r.status='cancelling' AND r.run_version=input_expected_version+1)
       OR (r.status='cancelled' AND r.run_version=input_expected_version+2))
     AND r.next_sequence=input_sequence FOR UPDATE;
  IF NOT FOUND OR (run_depth=0 AND (
    jsonb_typeof(resource_ids) IS DISTINCT FROM 'array'
    OR jsonb_array_length(resource_ids)<>1 OR resource_ids->>0 IS DISTINCT FROM chat_id::text
  )) THEN RETURN; END IF;
  SELECT s.lease_until INTO lease_until FROM app.ai_steps s
   WHERE s.org_id=input_org_id AND s.run_id=input_run_id AND s.id=input_step_id
     AND s.sequence=input_sequence AND s.expected_version=input_expected_version
     AND s.fence=input_fence AND s.state='claimed' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(array_agg(a.id ORDER BY a.id),'{}'::uuid[]) INTO active_attempt_ids
    FROM app.ai_attempts a WHERE a.org_id=input_org_id AND a.run_id=input_run_id
      AND a.step_id=input_step_id AND a.fence=input_fence AND a.active;
  RETURN NEXT;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.ai_chat_terminalize_deleted_runs(input_org_id uuid,input_user_id uuid,input_chat_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; owner_id uuid; work_phase text; run_row record; step_row record; final record; expected integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user OR input_chat_id IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:'||input_org_id::text,0));
  SELECT c.owner_user_id INTO owner_id FROM app.chats c
   WHERE c.org_id=input_org_id AND c.id=input_chat_id AND c.deleted_at IS NOT NULL FOR UPDATE;
  SELECT d.phase INTO work_phase FROM app.chat_deletion_work d
   WHERE d.org_id=input_org_id AND d.owner_user_id=input_user_id AND d.chat_id=input_chat_id FOR UPDATE;
  IF owner_id IS DISTINCT FROM input_user_id OR work_phase IS DISTINCT FROM 'purge_db' THEN RETURN false; END IF;
  UPDATE app.chat_deletion_work d SET late_attempt_refs=COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'attemptId',a.id,'runId',a.run_id,'stepId',a.step_id,'sequence',s.sequence,
      'expectedVersion',s.expected_version,'fence',a.fence) ORDER BY a.id)
    FROM app.ai_attempts a JOIN app.ai_steps s
      ON s.org_id=a.org_id AND s.run_id=a.run_id AND s.id=a.step_id
    JOIN app.ai_runs target ON target.org_id=a.org_id AND target.id=a.run_id
    JOIN app.chat_runs cr ON cr.org_id=a.org_id
      AND cr.run_id=COALESCE(target.root_run_id,target.id)
    WHERE cr.org_id=input_org_id AND cr.chat_id=input_chat_id AND a.active
      AND s.state='claimed'), d.late_attempt_refs, '[]'::jsonb)
   WHERE d.org_id=input_org_id AND d.owner_user_id=input_user_id
     AND d.chat_id=input_chat_id AND d.phase='purge_db';
  FOR run_row IN
    SELECT r.id,r.status,r.run_version,r.next_sequence FROM app.ai_runs r
    JOIN app.chat_runs cr ON cr.org_id=r.org_id
      AND cr.run_id=COALESCE(r.root_run_id,r.id)
    WHERE cr.org_id=input_org_id AND cr.chat_id=input_chat_id
      AND r.status IN ('queued','running','awaiting_approval','cancelling')
    ORDER BY r.id FOR UPDATE OF r
  LOOP
    expected:=run_row.run_version;
    IF run_row.status<>'cancelling' THEN
      UPDATE app.ai_runs SET status='cancelling',run_version=run_version+1,updated_at=clock_timestamp()
       WHERE org_id=input_org_id AND id=run_row.id AND status=run_row.status AND run_version=expected;
      IF NOT FOUND THEN RETURN false; END IF;
      expected:=expected+1;
    END IF;
    SELECT s.id,s.sequence,s.expected_version,s.fence INTO step_row
      FROM app.ai_steps s WHERE s.org_id=input_org_id AND s.run_id=run_row.id
        AND s.sequence=run_row.next_sequence AND s.state='claimed' FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO final FROM ops.ai_chat_finalize_deleted_cancel(input_org_id,input_user_id,
        run_row.id,step_row.expected_version,step_row.sequence,step_row.id,step_row.fence);
      IF NOT COALESCE(final.changed,false) THEN RETURN false; END IF;
    ELSE
      UPDATE app.ai_runs SET status='cancelled',run_version=run_version+1,
        error_code=NULL,completed_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE org_id=input_org_id AND id=run_row.id AND status='cancelling' AND run_version=expected;
      IF NOT FOUND THEN RETURN false; END IF;
    END IF;
  END LOOP;
  RETURN NOT EXISTS(SELECT 1 FROM app.ai_runs r JOIN app.chat_runs cr
    ON cr.org_id=r.org_id AND cr.run_id=COALESCE(r.root_run_id,r.id)
    WHERE cr.org_id=input_org_id AND cr.chat_id=input_chat_id
      AND r.status IN ('queued','running','awaiting_approval','cancelling'));
END $$;
REVOKE ALL ON FUNCTION ops.ai_chat_terminalize_deleted_runs(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.ai_chat_terminalize_deleted_runs(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.ai_purge_deleted_chat(input_org_id uuid,input_user_id uuid,input_chat_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; related_runs uuid[]; owner_id uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user OR input_chat_id IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.ai_step_claim:'||input_org_id::text,0));
  SELECT owner_user_id INTO owner_id FROM app.chats
   WHERE org_id=input_org_id AND id=input_chat_id AND deleted_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR owner_id IS DISTINCT FROM input_user_id THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(run_id ORDER BY run_id),'{}'::uuid[]) INTO related_runs
   FROM (
     SELECT cr.run_id FROM app.chat_runs cr
      WHERE cr.org_id=input_org_id AND cr.chat_id=input_chat_id
     UNION
     SELECT child.id FROM app.ai_runs child
     JOIN app.chat_runs cr ON cr.org_id=child.org_id AND cr.run_id=child.root_run_id
      WHERE child.org_id=input_org_id AND cr.chat_id=input_chat_id AND child.depth=1
   ) related(run_id);

  IF EXISTS(SELECT 1 FROM app.ai_runs r WHERE r.org_id=input_org_id
    AND r.id=ANY(related_runs) AND r.status IN ('queued','running','awaiting_approval','cancelling')) THEN
    RETURN false;
  END IF;

  UPDATE app.chat_deletion_work d SET late_attempt_refs=CASE
    WHEN d.late_attempt_refs<>'[]'::jsonb THEN d.late_attempt_refs
    ELSE COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'attemptId',a.id,'runId',a.run_id,'stepId',a.step_id,'sequence',s.sequence,
      'expectedVersion',s.expected_version,'fence',a.fence) ORDER BY a.id)
    FROM app.ai_attempts a JOIN app.ai_steps s
      ON s.org_id=a.org_id AND s.run_id=a.run_id AND s.id=a.step_id
    WHERE a.org_id=input_org_id AND a.run_id=ANY(related_runs) AND a.active
      AND s.state='claimed'), '[]'::jsonb) END
   WHERE d.org_id=input_org_id AND d.owner_user_id=input_user_id
     AND d.chat_id=input_chat_id AND d.phase='purge_db';

  INSERT INTO app.usage_events
    (attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
     observed_provider,profile_id,resolved_effort,estimated_input_tokens,
     reserved_input_tokens,reserved_output_tokens,estimator_version,instruction_version,
     reported_input_tokens,reported_output_tokens,cached_input_tokens,
     reasoning_output_tokens,cost_usd,generation_id,outcome,created_at,settled_at)
  SELECT a.id,a.org_id,r.initiating_user_id,a.run_id,a.step_id,a.model_id,
    COALESCE(a.provider,r.resolved_config->>'provider','openrouter'),a.provider,r.profile_id,
    COALESCE(r.resolved_config->>'resolvedEffort',r.resolved_config#>>'{profileSnapshot,reasoning,default}'),
    a.estimated_input_tokens,a.reserved_input_tokens,a.reserved_output_tokens,
    a.estimator_version,r.resolved_config->>'instructionVersion',a.reported_input_tokens,
    a.reported_output_tokens,a.cached_input_tokens,a.reasoning_output_tokens,a.cost_usd,
    a.generation_id,COALESCE(a.outcome,'unknown'),a.created_at,
    COALESCE(a.settled_at,clock_timestamp())
  FROM app.ai_attempts a JOIN app.ai_runs r ON r.org_id=a.org_id AND r.id=a.run_id
  WHERE a.org_id=input_org_id AND a.run_id=ANY(related_runs)
  ON CONFLICT (attempt_id) DO UPDATE SET
    outcome=CASE WHEN app.usage_events.outcome='reserved' THEN EXCLUDED.outcome ELSE app.usage_events.outcome END,
    settled_at=COALESCE(app.usage_events.settled_at,EXCLUDED.settled_at),
    reported_input_tokens=COALESCE(app.usage_events.reported_input_tokens,EXCLUDED.reported_input_tokens),
    reported_output_tokens=COALESCE(app.usage_events.reported_output_tokens,EXCLUDED.reported_output_tokens),
    cached_input_tokens=COALESCE(app.usage_events.cached_input_tokens,EXCLUDED.cached_input_tokens),
    reasoning_output_tokens=COALESCE(app.usage_events.reasoning_output_tokens,EXCLUDED.reasoning_output_tokens),
    cost_usd=COALESCE(app.usage_events.cost_usd,EXCLUDED.cost_usd),
    generation_id=COALESCE(app.usage_events.generation_id,EXCLUDED.generation_id);

  INSERT INTO app.chat_deleted_ids(org_id,owner_user_id,entity_kind,entity_id,chat_id)
  SELECT input_org_id,input_user_id,'chat',input_chat_id,input_chat_id
  UNION ALL
  SELECT m.org_id,input_user_id,'message',m.id,input_chat_id
    FROM app.chat_messages m WHERE m.org_id=input_org_id AND m.chat_id=input_chat_id
  ON CONFLICT DO NOTHING;
  DELETE FROM app.ai_runs WHERE org_id=input_org_id AND id=ANY(related_runs);
  DELETE FROM app.ai_step_permit_references WHERE org_id=input_org_id AND run_id=ANY(related_runs);
  DELETE FROM app.chats WHERE org_id=input_org_id AND id=input_chat_id
    AND owner_user_id=input_user_id AND deleted_at IS NOT NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION ops.ai_purge_deleted_chat(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.ai_purge_deleted_chat(uuid,uuid,uuid) TO lexon_app;

--> statement-breakpoint
CREATE FUNCTION ops.lifecycle_run_key_inventory(p_org uuid,p_seed uuid[],p_queue_prefix text)
RETURNS TABLE(run_ids uuid[],stream_keys jsonb,cache_keys jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  IF p_org IS NULL OR p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$' THEN
    RAISE EXCEPTION 'invalid lifecycle run key inventory input' USING ERRCODE='22023';
  END IF;
  RETURN QUERY
  WITH family AS (
    SELECT DISTINCT r.id,COALESCE(r.root_run_id,r.id) AS root_id
    FROM unnest(COALESCE(p_seed,'{}'::uuid[])) seed(id)
    JOIN app.ai_runs r ON r.org_id=p_org
      AND (r.id=seed.id OR (r.depth=1 AND r.root_run_id=seed.id))
  ), budgeted AS (
    SELECT DISTINCT f.root_id
    FROM family f
    WHERE EXISTS (SELECT 1 FROM app.ai_delegations d
      WHERE d.org_id=p_org AND d.root_run_id=f.root_id)
  ), cache_key_rows AS (
    SELECT f.id AS sort_id,1 AS ordinal,p_queue_prefix||':{run-streams}:'||f.id::text||':guard' AS key
    FROM family f
    UNION ALL
    SELECT f.id,2,p_queue_prefix||':{run-streams}:'||f.id::text||':generation' FROM family f
    UNION ALL
    SELECT b.root_id,3,p_queue_prefix||':subagent-web:'||b.root_id::text||':search' FROM budgeted b
    UNION ALL
    SELECT b.root_id,4,p_queue_prefix||':subagent-web:'||b.root_id::text||':read' FROM budgeted b
  )
  SELECT
    COALESCE((SELECT array_agg(f.id ORDER BY f.id) FROM family f),'{}'::uuid[]),
    COALESCE((SELECT jsonb_agg(p_queue_prefix||':{run-streams}:'||f.id::text||':events' ORDER BY f.id) FROM family f),'[]'::jsonb),
    COALESCE((SELECT jsonb_agg(k.key ORDER BY k.sort_id,k.ordinal) FROM cache_key_rows k),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION ops.lifecycle_run_key_inventory(uuid,uuid[],text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lifecycle_run_key_inventory(uuid,uuid[],text) TO lexon_app;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.project_delete(input_org_id uuid,input_user_id uuid,input_project_id uuid,input_grace_ms integer,p_queue_prefix text) RETURNS jsonb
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
    SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO chat_run_ids
      FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id AND cr.chat_id=chat_row.id;
    SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
      INTO chat_run_ids,stream_keys,cache_keys
      FROM ops.lifecycle_run_key_inventory(chat_row.org_id,chat_run_ids,p_queue_prefix) inventory;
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
        AND (
          EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
            AND cr.chat_id=chat_row.id AND cr.run_id=r.id AND cr.kind='answer')
          OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=chat_row.org_id
            AND cr.chat_id=chat_row.id AND cr.run_id=r.root_run_id AND cr.kind='answer')
        );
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
REVOKE ALL ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.project_delete(uuid,uuid,uuid,integer,text) TO lexon_app;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.organization_deletion_initialize(
  p_org uuid,p_actor uuid,p_now timestamptz,p_queue_prefix text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,auth,ops,pg_temp AS $$
DECLARE
  doc app.documents%ROWTYPE;
  chat app.chats%ROWTYPE;
  workflow app.workflows%ROWTYPE;
  keys jsonb;
  version_ids jsonb;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'organization deletion requires service lane' USING ERRCODE='42501';
  END IF;
  IF p_org IS NULL OR p_actor IS NULL OR p_now IS NULL THEN
    RAISE EXCEPTION 'invalid organization deletion input' USING ERRCODE='22023';
  END IF;
  -- Manual organization deletion is still deletion: a live legal hold wins
  -- fail-closed before any fanout mutation. Lifting/overriding the hold makes
  -- the running job retryable because initialization is idempotent.
  IF EXISTS (SELECT 1 FROM app.legal_holds WHERE org_id=p_org AND lifted_at IS NULL) THEN
    RAISE EXCEPTION 'legal hold active' USING ERRCODE='LGLH1';
  END IF;

  FOR doc IN SELECT * FROM app.documents
    WHERE org_id=p_org AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    keys:=ops.document_deletion_object_keys(p_org,doc.id);
    version_ids:=ops.document_deletion_version_ids(p_org,doc.id);
    INSERT INTO app.document_deletion_work(org_id,document_id,object_keys)
      VALUES(p_org,doc.id,keys) ON CONFLICT (org_id,document_id) DO NOTHING;
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'document',doc.id,'organization_delete',p_actor,
        'organization_delete:document:'||doc.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    UPDATE app.documents SET deleted_at=p_now,updated_at=p_now
      WHERE org_id=p_org AND id=doc.id;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'document',doc.id,doc.id,version_ids,keys,
        '[]'::jsonb,'[]'::jsonb,p_actor,'organization_delete',p_now);
    INSERT INTO ops.outbox(id,type,org_id,user_id,payload,queue_name)
      VALUES(gen_random_uuid(),'document.cleanup.v1',p_org,doc.uploaded_by_user_id,
        jsonb_build_object('documentId',doc.id),'document');
  END LOOP;

  FOR chat IN SELECT * FROM app.chats
    WHERE org_id=p_org AND deleted_at IS NULL ORDER BY id FOR UPDATE
  LOOP
    SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO run_ids
      FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=chat.id;
    SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
      INTO run_ids,stream_keys,cache_keys
      FROM ops.lifecycle_run_key_inventory(p_org,run_ids,p_queue_prefix) inventory;
    UPDATE app.chats SET deleted_at=p_now,updated_at=p_now
      WHERE org_id=p_org AND id=chat.id;
    INSERT INTO app.chat_deletion_work
      (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
      VALUES(p_org,chat.owner_user_id,chat.id,'grace',run_ids,'[]'::jsonb,p_now)
      ON CONFLICT (org_id,chat_id) DO NOTHING;
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'chat',chat.id,'organization_delete',p_actor,
        'organization_delete:chat:'||chat.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'chat',chat.id,'[]'::jsonb,'[]'::jsonb,
        stream_keys,cache_keys,p_actor,'organization_delete',p_now);
    UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
      WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
        AND r.status IN ('queued','running','awaiting_approval')
        AND (
          EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
            AND cr.chat_id=chat.id AND cr.run_id=r.id AND cr.kind='answer')
          OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
            AND cr.chat_id=chat.id AND cr.run_id=r.root_run_id AND cr.kind='answer')
        );
    INSERT INTO ops.outbox(id,type,org_id,user_id,payload)
      VALUES(gen_random_uuid(),'chat.cleanup.v1',p_org,chat.owner_user_id,
        jsonb_build_object('chatId',chat.id,'phase','grace'));
  END LOOP;

  FOR workflow IN SELECT * FROM app.workflows WHERE org_id=p_org ORDER BY id FOR UPDATE
  LOOP
    INSERT INTO app.lifecycle_deletion_work
      (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
      VALUES(p_org,'workflow',workflow.id,'organization_delete',p_actor,
        'organization_delete:workflow:'||workflow.id::text,'running',p_now)
      ON CONFLICT (org_id,idempotency_key) DO NOTHING;
    INSERT INTO ops.deletion_ledger
      (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
      VALUES(p_org,gen_random_uuid(),2,'workflow',workflow.id,'[]'::jsonb,'[]'::jsonb,
        '[]'::jsonb,'[]'::jsonb,p_actor,'organization_delete',p_now);
    DELETE FROM app.workflow_shares WHERE org_id=p_org AND workflow_id=workflow.id;
    DELETE FROM app.workflows WHERE org_id=p_org AND id=workflow.id;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION ops.organization_deletion_initialize(uuid,uuid,timestamptz,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.organization_deletion_initialize(uuid,uuid,timestamptz,text) TO lexon_app;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.retention_sweep_org(p_org uuid,p_now timestamptz,p_queue_prefix text,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  policy app.organization_retention_policies%ROWTYPE;
  batch_id uuid;
  item RECORD;
  cand RECORD;
  doc RECORD;
  chat RECORD;
  run RECORD;
  hold_id uuid;
  keys jsonb;
  version_ids jsonb;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
  cutoff interval;
  warning_count integer := 0;
  executed_count integer := 0;
  held_count integer := 0;
  cancelled_count integer := 0;
  failed_count integer := 0;
  still_eligible boolean;
  resource_moment timestamptz;
  retention_days integer;
  run_id uuid;
BEGIN
  IF p_org IS NULL OR p_now IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'invalid retention sweep input' USING ERRCODE='22023';
  END IF;
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'retention sweep requires service lane' USING ERRCODE='42501';
  END IF;
  IF p_queue_prefix IS NULL OR p_queue_prefix !~ '^[a-zA-Z0-9:_-]{1,80}$' THEN
    p_queue_prefix := 'bull';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lexon.retention_sweep:' || p_org::text,0));
  SELECT * INTO policy FROM app.organization_retention_policies WHERE org_id=p_org;

  -- Cancel pending items whose policy was disabled/extended or whose resource
  -- disappeared through another deletion lane before execution.
  FOR item IN
    SELECT i.* FROM app.retention_warning_items i
    JOIN app.retention_warning_batches b ON b.org_id=i.org_id AND b.id=i.batch_id
    WHERE i.org_id=p_org AND i.status='pending' AND b.status='open'
    FOR UPDATE OF i
  LOOP
    still_eligible := false;
    resource_moment := NULL;
    retention_days := NULL;
    IF item.resource_type='chat' THEN
      SELECT c.last_activity_at INTO resource_moment FROM app.chats c
       WHERE c.org_id=p_org AND c.id=item.resource_id AND c.deleted_at IS NULL;
      retention_days := policy.conversations_retention_days;
    ELSIF item.resource_type='document' THEN
      SELECT d.created_at INTO resource_moment FROM app.documents d
       WHERE d.org_id=p_org AND d.id=item.resource_id AND d.deleted_at IS NULL;
      retention_days := policy.documents_retention_days;
    ELSE
      SELECT coalesce(r.completed_at,r.created_at) INTO resource_moment FROM app.ai_runs r
       WHERE r.org_id=p_org AND r.id=item.resource_id
        AND r.depth=0
        AND r.status IN ('completed','failed','cancelled')
        AND NOT EXISTS (
          SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
          WHERE m.org_id=p_org AND m.run_id=item.resource_id AND c.deleted_at IS NULL
        );
      retention_days := policy.ai_results_retention_days;
    END IF;
    still_eligible := resource_moment IS NOT NULL AND retention_days IS NOT NULL
      AND resource_moment + retention_days * interval '1 day' <= p_now;
    IF NOT still_eligible THEN
      UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp()
       WHERE org_id=p_org AND id=item.id;
      cancelled_count := cancelled_count + 1;
    END IF;
  END LOOP;

  -- Warning creation. Resources entering eligibility inside the next seven
  -- days are itemized now; deletion is always exactly seven days after the
  -- warning batch timestamp, never before the full warning window elapses.
  FOR cand IN
    SELECT 'chat'::text AS resource_type,c.id AS resource_id
      FROM app.chats c
      WHERE c.org_id=p_org AND c.deleted_at IS NULL
        AND policy.conversations_retention_days IS NOT NULL
        AND c.last_activity_at + policy.conversations_retention_days * interval '1 day' <= p_now + interval '7 days'
    UNION ALL
    SELECT 'document',d.id FROM app.documents d
      WHERE d.org_id=p_org AND d.deleted_at IS NULL
        AND policy.documents_retention_days IS NOT NULL
        AND d.created_at + policy.documents_retention_days * interval '1 day' <= p_now + interval '7 days'
    UNION ALL
    SELECT 'ai_run_artifacts',r.id FROM app.ai_runs r
      WHERE r.org_id=p_org AND r.depth=0 AND r.status IN ('completed','failed','cancelled')
        AND policy.ai_results_retention_days IS NOT NULL
        AND coalesce(r.completed_at,r.created_at) + policy.ai_results_retention_days * interval '1 day' <= p_now + interval '7 days'
        AND NOT EXISTS (
          SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
          WHERE m.org_id=p_org AND m.run_id=r.id AND c.deleted_at IS NULL
        )
    ORDER BY 1,2
  LOOP
    IF warning_count >= p_limit THEN EXIT; END IF;
    IF EXISTS (
      SELECT 1 FROM app.retention_warning_items existing
      WHERE existing.org_id=p_org AND existing.resource_type=cand.resource_type
        AND existing.resource_id=cand.resource_id AND existing.status IN ('pending','held')
    ) THEN CONTINUE; END IF;
    IF batch_id IS NULL THEN
      batch_id := gen_random_uuid();
      INSERT INTO app.retention_warning_batches(org_id,id,delete_after)
       VALUES(p_org,batch_id,p_now + interval '7 days');
    END IF;
    INSERT INTO app.retention_warning_items(org_id,id,batch_id,resource_type,resource_id,delete_after)
      VALUES(p_org,gen_random_uuid(),batch_id,cand.resource_type,cand.resource_id,p_now + interval '7 days')
      ON CONFLICT (org_id,resource_type,resource_id) WHERE status IN ('pending','held') DO NOTHING;
    IF FOUND THEN warning_count := warning_count + 1; END IF;
  END LOOP;

  -- Execute only items whose warning window has fully elapsed. Every item is
  -- revalidated against the live policy/resource/hold state immediately
  -- before mutation.
  FOR item IN
    SELECT i.* FROM app.retention_warning_items i
    JOIN app.retention_warning_batches b ON b.org_id=i.org_id AND b.id=i.batch_id
    WHERE i.org_id=p_org AND i.status IN ('pending','held') AND i.delete_after<=p_now AND b.status='open'
    ORDER BY i.delete_after,i.id LIMIT p_limit
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    BEGIN
      IF item.resource_type='document' THEN
        SELECT * INTO doc FROM app.documents WHERE org_id=p_org AND id=item.resource_id AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND OR policy.documents_retention_days IS NULL
          OR doc.created_at + policy.documents_retention_days * interval '1 day' > p_now THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT h.id INTO hold_id FROM app.legal_holds h
         WHERE h.org_id=p_org AND h.lifted_at IS NULL
          AND ((h.resource_type='document' AND h.resource_id=item.resource_id)
            OR (h.resource_type='project' AND h.resource_id=doc.project_id)) LIMIT 1;
        IF hold_id IS NOT NULL THEN
          IF item.status IS DISTINCT FROM 'held' THEN
            UPDATE app.retention_warning_items SET status='held',held_legal_hold_id=hold_id,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
            held_count := held_count + 1;
          END IF;
          CONTINUE;
        END IF;
        keys := ops.document_deletion_object_keys(p_org,item.resource_id);
        version_ids := ops.document_deletion_version_ids(p_org,item.resource_id);
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'document',item.resource_id,'retention_sweep','retention_sweep:document:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        UPDATE app.documents SET deleted_at=p_now,updated_at=p_now WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO app.document_deletion_work(org_id,document_id,object_keys) VALUES(p_org,item.resource_id,keys)
          ON CONFLICT (org_id,document_id) DO NOTHING;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'document',item.resource_id,item.resource_id,version_ids,keys,'[]'::jsonb,'[]'::jsonb,NULL,'retention_sweep',p_now);
      ELSIF item.resource_type='chat' THEN
        SELECT * INTO chat FROM app.chats WHERE org_id=p_org AND id=item.resource_id AND deleted_at IS NULL FOR UPDATE;
        IF NOT FOUND OR policy.conversations_retention_days IS NULL
          OR chat.last_activity_at + policy.conversations_retention_days * interval '1 day' > p_now THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO run_ids
          FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id;
        SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
          INTO run_ids,stream_keys,cache_keys
          FROM ops.lifecycle_run_key_inventory(p_org,run_ids,p_queue_prefix) inventory;
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'chat',item.resource_id,'retention_sweep','retention_sweep:chat:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        UPDATE app.chats SET deleted_at=p_now,updated_at=p_now WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO app.chat_deletion_work(org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
          VALUES(p_org,chat.owner_user_id,item.resource_id,'grace',run_ids,'[]'::jsonb,p_now + interval '5 minutes')
          ON CONFLICT (org_id,chat_id) DO NOTHING;
        UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
          WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
            AND r.status IN ('queued','running','awaiting_approval')
            AND (
              EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id AND cr.run_id=r.id AND cr.kind='answer')
              OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id AND cr.run_id=r.root_run_id AND cr.kind='answer')
            );
        FOREACH run_id IN ARRAY run_ids LOOP PERFORM pg_notify('lexon_chat_deleted',run_id::text); END LOOP;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'chat',item.resource_id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,NULL,'retention_sweep',p_now);
      ELSE
        SELECT * INTO run FROM app.ai_runs WHERE org_id=p_org AND id=item.resource_id AND depth=0 FOR UPDATE;
        IF NOT FOUND OR run.status NOT IN ('completed','failed','cancelled')
          OR policy.ai_results_retention_days IS NULL
          OR coalesce(run.completed_at,run.created_at) + policy.ai_results_retention_days * interval '1 day' > p_now
          OR EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
            WHERE m.org_id=p_org AND m.run_id=item.resource_id AND c.deleted_at IS NULL) THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
          INTO run_ids,stream_keys,cache_keys
          FROM ops.lifecycle_run_key_inventory(p_org,ARRAY[item.resource_id],p_queue_prefix) inventory;
        INSERT INTO app.lifecycle_deletion_work(org_id,resource_type,resource_id,basis,idempotency_key,status,started_at)
          VALUES(p_org,'ai_run_artifacts',item.resource_id,'ai_results_retention','ai_results_retention:ai_run_artifacts:'||item.resource_id::text,'running',p_now)
          ON CONFLICT (org_id,idempotency_key) DO NOTHING;
        DELETE FROM app.ai_runs WHERE org_id=p_org AND id=item.resource_id;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'ai_run_artifacts',item.resource_id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,NULL,'ai_results_retention',p_now);
      END IF;
      UPDATE app.retention_warning_items SET status='executed',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
      executed_count := executed_count + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE app.retention_warning_items SET status='failed',held_legal_hold_id=NULL,failure_code='execution_failed',updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
      failed_count := failed_count + 1;
    END;
  END LOOP;

  UPDATE app.retention_warning_batches b SET
    item_count=counts.total,held_count=counts.held,failed_count=counts.failed,
    status=CASE WHEN counts.open_items=0 THEN 'executed' ELSE 'open' END,
    executed_at=CASE WHEN counts.open_items=0 THEN p_now ELSE NULL END
   FROM (
     SELECT app.retention_warning_items.batch_id,count(*)::int AS total,
       count(*) FILTER (WHERE status='held')::int AS held,
       count(*) FILTER (WHERE status='failed')::int AS failed,
       count(*) FILTER (WHERE status IN ('pending','held'))::int AS open_items
     FROM app.retention_warning_items WHERE org_id=p_org GROUP BY app.retention_warning_items.batch_id
   ) counts
   WHERE b.org_id=p_org AND b.id=counts.batch_id AND b.status='open';

  IF warning_count>0 AND batch_id IS NOT NULL THEN
    INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES(gen_random_uuid(),1,'retention.warning_created.v1',p_now,'success',p_org,
        jsonb_build_object('batchId',batch_id,'itemCount',warning_count));
  END IF;
  IF executed_count+held_count+cancelled_count+failed_count>0 THEN
    INSERT INTO ops.audit_events(event_id,version,type,occurred_at,outcome,org_id,metadata)
      VALUES(gen_random_uuid(),1,'retention.sweep_completed.v1',p_now,'success',p_org,
        jsonb_build_object('executedCount',executed_count,'heldCount',held_count,
          'cancelledCount',cancelled_count,'failedCount',failed_count));
  END IF;

  RETURN jsonb_build_object(
    'warningBatchId',batch_id,
    'warningItemsCreated',warning_count,
    'executed',executed_count,
    'held',held_count,
    'cancelled',cancelled_count,
    'failed',failed_count
  );
END $$;
REVOKE ALL ON FUNCTION ops.retention_sweep_org(uuid,timestamptz,text,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.retention_sweep_org(uuid,timestamptz,text,integer) TO lexon_app;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.lifecycle_chat_delete_service(
  p_org uuid,p_chat uuid,p_actor uuid,p_now timestamptz,p_queue_prefix text,p_basis text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  chat app.chats%ROWTYPE;
  run_ids uuid[];
  stream_keys jsonb;
  cache_keys jsonb;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'chat lifecycle deletion requires service lane' USING ERRCODE='42501';
  END IF;
  SELECT * INTO chat FROM app.chats
   WHERE org_id=p_org AND id=p_chat AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT COALESCE(array_agg(cr.run_id ORDER BY cr.run_id),'{}'::uuid[]) INTO run_ids
    FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=chat.id;
  SELECT inventory.run_ids,inventory.stream_keys,inventory.cache_keys
    INTO run_ids,stream_keys,cache_keys
    FROM ops.lifecycle_run_key_inventory(p_org,run_ids,p_queue_prefix) inventory;
  UPDATE app.chats SET deleted_at=p_now,updated_at=p_now
    WHERE org_id=p_org AND id=chat.id;
  INSERT INTO app.chat_deletion_work
    (org_id,owner_user_id,chat_id,phase,run_ids,permit_refs,grace_until)
    VALUES(p_org,chat.owner_user_id,chat.id,'grace',run_ids,'[]'::jsonb,p_now)
    ON CONFLICT (org_id,chat_id) DO NOTHING;
  INSERT INTO app.lifecycle_deletion_work
    (org_id,resource_type,resource_id,basis,actor_user_id,idempotency_key,status,started_at)
    VALUES(p_org,'chat',chat.id,p_basis,p_actor,
      p_basis||':chat:'||chat.id::text,'running',p_now)
    ON CONFLICT (org_id,idempotency_key) DO NOTHING;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
    VALUES(p_org,gen_random_uuid(),2,'chat',chat.id,'[]'::jsonb,'[]'::jsonb,
      stream_keys,cache_keys,p_actor,p_basis,p_now);
  UPDATE app.ai_runs r SET status='cancelling',run_version=run_version+1,updated_at=p_now
    WHERE r.org_id=p_org AND r.initiating_user_id=chat.owner_user_id
      AND r.status IN ('queued','running','awaiting_approval')
      AND (
        EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
          AND cr.chat_id=chat.id AND cr.run_id=r.id AND cr.kind='answer')
        OR EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org
          AND cr.chat_id=chat.id AND cr.run_id=r.root_run_id AND cr.kind='answer')
      );
  INSERT INTO ops.outbox(id,type,org_id,user_id,payload)
    VALUES(gen_random_uuid(),'chat.cleanup.v1',p_org,chat.owner_user_id,
      jsonb_build_object('chatId',chat.id,'phase','grace'));
END $$;
REVOKE ALL ON FUNCTION ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lifecycle_chat_delete_service(uuid,uuid,uuid,timestamptz,text,text) TO lexon_app;
