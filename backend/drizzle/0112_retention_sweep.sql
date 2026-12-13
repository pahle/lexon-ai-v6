ALTER TABLE ops.deletion_ledger ALTER COLUMN actor_user_id DROP NOT NULL;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.lifecycle_ledger_append_v2(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis text,p_object_keys jsonb,p_stream_keys jsonb,p_cache_keys jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $$
DECLARE ledger_id uuid := gen_random_uuid();
BEGIN
  IF p_org IS NULL OR p_resource_id IS NULL
    OR p_resource_type NOT IN ('chat','workflow','project','account','organization','ai_run_artifacts','document')
    OR p_basis NOT IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention') THEN
    RETURN NULL;
  END IF;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
    VALUES (p_org,ledger_id,2,p_resource_type,p_resource_id,'[]'::jsonb,coalesce(p_object_keys,'[]'::jsonb),coalesce(p_stream_keys,'[]'::jsonb),coalesce(p_cache_keys,'[]'::jsonb),p_actor,p_basis);
  RETURN ledger_id;
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.retention_sweep_org(p_org uuid,p_now timestamptz,p_queue_prefix text,p_limit integer) RETURNS jsonb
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
      WHERE r.org_id=p_org AND r.status IN ('completed','failed','cancelled')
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
        SELECT COALESCE(jsonb_agg(p_queue_prefix||':{run-streams}:'||id::text||':events'),'[]'::jsonb) INTO stream_keys FROM unnest(run_ids) AS ids(id);
        SELECT COALESCE(jsonb_agg(key),'[]'::jsonb) INTO cache_keys FROM (
          SELECT p_queue_prefix||':{run-streams}:'||id::text||':guard' AS key FROM unnest(run_ids) AS ids(id)
          UNION ALL SELECT p_queue_prefix||':{run-streams}:'||id::text||':generation' FROM unnest(run_ids) AS ids(id)
        ) keys;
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
            AND EXISTS (SELECT 1 FROM app.chat_runs cr WHERE cr.org_id=p_org AND cr.chat_id=item.resource_id AND cr.run_id=r.id AND cr.kind='answer');
        FOREACH run_id IN ARRAY run_ids LOOP PERFORM pg_notify('lexon_chat_deleted',run_id::text); END LOOP;
        INSERT INTO ops.deletion_ledger(org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause,created_at)
          VALUES(p_org,gen_random_uuid(),2,'chat',item.resource_id,'[]'::jsonb,'[]'::jsonb,stream_keys,cache_keys,NULL,'retention_sweep',p_now);
      ELSE
        SELECT * INTO run FROM app.ai_runs WHERE org_id=p_org AND id=item.resource_id FOR UPDATE;
        IF NOT FOUND OR run.status NOT IN ('completed','failed','cancelled')
          OR policy.ai_results_retention_days IS NULL
          OR coalesce(run.completed_at,run.created_at) + policy.ai_results_retention_days * interval '1 day' > p_now
          OR EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c ON c.org_id=m.org_id AND c.id=m.chat_id
            WHERE m.org_id=p_org AND m.run_id=item.resource_id AND c.deleted_at IS NULL) THEN
          UPDATE app.retention_warning_items SET status='cancelled',held_legal_hold_id=NULL,failure_code=NULL,updated_at=clock_timestamp() WHERE org_id=p_org AND id=item.id;
          cancelled_count := cancelled_count + 1; CONTINUE;
        END IF;
        stream_keys := jsonb_build_array(p_queue_prefix||':{run-streams}:'||item.resource_id::text||':events');
        cache_keys := jsonb_build_array(p_queue_prefix||':{run-streams}:'||item.resource_id::text||':guard',p_queue_prefix||':{run-streams}:'||item.resource_id::text||':generation');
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
CREATE FUNCTION ops.retention_sweep_all(p_now timestamptz,p_queue_prefix text,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  org RECORD;
  result jsonb;
  organizations integer := 0;
  warning_count integer := 0;
  executed_count integer := 0;
  held_count integer := 0;
  cancelled_count integer := 0;
  failed_count integer := 0;
  failed_orgs integer := 0;
BEGIN
  IF NULLIF(current_setting('app.user_id',true),'') IS NOT NULL THEN
    RAISE EXCEPTION 'retention sweep requires service lane' USING ERRCODE='42501';
  END IF;
  FOR org IN SELECT org_id FROM app.organization_retention_policies ORDER BY org_id LOOP
    BEGIN
      result := ops.retention_sweep_org(org.org_id,p_now,p_queue_prefix,p_limit);
      organizations := organizations + 1;
      warning_count := warning_count + coalesce((result->>'warningItemsCreated')::integer,0);
      executed_count := executed_count + coalesce((result->>'executed')::integer,0);
      held_count := held_count + coalesce((result->>'held')::integer,0);
      cancelled_count := cancelled_count + coalesce((result->>'cancelled')::integer,0);
      failed_count := failed_count + coalesce((result->>'failed')::integer,0);
    EXCEPTION WHEN OTHERS THEN
      failed_orgs := failed_orgs + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object(
    'organizations',organizations,
    'warningItemsCreated',warning_count,
    'executed',executed_count,
    'held',held_count,
    'cancelled',cancelled_count,
    'failed',failed_count,
    'failedOrganizations',failed_orgs
  );
END $$;
REVOKE ALL ON FUNCTION ops.retention_sweep_all(timestamptz,text,integer) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.retention_sweep_all(timestamptz,text,integer) TO lexon_app;
