-- F7.1 task 10 (design spec §4.3): OCR job orchestration. The outbox queue
-- name check widens for the document-family lane split (doc-ocr carries OCR
-- jobs, doc-convert carries preview/conversion jobs — the split keeps heavy
-- child-process work off the lightweight document lane and the AI queues).
-- The OCR state machine (§4.1: not_needed | queued | waiting_capacity |
-- running | done | done_partial | failed) is enforced through SECURITY
-- DEFINER transitions guarded by the machine context, exactly like the 0068
-- integration definers: document_versions is FORCE RLS with user-scoped
-- policies, so machine-context mutations must not bypass them through plain
-- client statements. The one-time backfill sweep state lives in ops — the
-- sweep is a cross-tenant service lane and its progress must be durable and
-- observable across worker restarts.

ALTER TABLE ops.outbox DROP CONSTRAINT IF EXISTS outbox_queue_name_check;
--> statement-breakpoint
ALTER TABLE ops.outbox ADD CONSTRAINT outbox_queue_name_check
  CHECK (queue_name IS NULL OR queue_name IN
    ('ai-interactive','ai-batch','document','doc-ocr','doc-convert'));
--> statement-breakpoint

-- Enqueue-side transition: not_needed → queued, recording the OCR target
-- totals. input_total is the number of low-text pages the run will OCR
-- (already capped by the caller); input_limit_total counts the pages the
-- 500-page cap excludes (§4.1: "pages over the 500 cap"), NULL before any
-- run. Idempotent by guard: a version already past not_needed returns
-- marked=false and the deterministic outbox row id makes a duplicate
-- enqueue harmless.
CREATE FUNCTION ops.document_ocr_mark_queued(
  input_org_id uuid, input_document_version_id uuid,
  input_total integer, input_limit_total integer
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
    OR input_total IS NULL OR input_total < 1
    OR input_limit_total IS NULL OR input_limit_total < 0 THEN
    RETURN jsonb_build_object('marked',false); END IF;
  UPDATE app.document_versions
    SET ocr_state='queued',
        ocr_pages_total=input_total,
        ocr_pages_done=0,
        ocr_page_limit_total=input_limit_total,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' AND ocr_state='not_needed';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('marked',updated > 0);
END $$;
--> statement-breakpoint

-- Job entry read lane: everything the OCR job needs to decide and act, in
-- one machine-context read. `documentDeleted`/`superseded` drive the
-- boundary stops of spec §4.3 step 1; `state` drives the capacity/begin
-- branch; the object references pick the OCR source (converted PDF when
-- present, original otherwise).
CREATE FUNCTION ops.document_ocr_facts(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; row_record record;
  is_superseded boolean; is_deleted boolean;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('found',false); END IF;
  SELECT v.id, v.document_id, v.status, v.ocr_state, v.ocr_pages_done,
         v.ocr_pages_total, v.ocr_page_limit_total, v.ocr_attempts,
         v.page_count, v.object_key, v.converted_pdf_object_id,
         v.low_text_pages, v.ocr_artifact_object_id
    INTO row_record
    FROM app.document_versions v
   WHERE v.org_id=input_org_id AND v.id=input_document_version_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('found',false); END IF;
  SELECT (d.current_version_id IS DISTINCT FROM input_document_version_id),
         (d.deleted_at IS NOT NULL)
    INTO is_superseded, is_deleted
    FROM app.documents d
   WHERE d.org_id=input_org_id AND d.id=row_record.document_id;
  RETURN jsonb_build_object(
    'found',true,
    'documentId',row_record.document_id,
    'status',row_record.status,
    'state',row_record.ocr_state,
    'pagesDone',row_record.ocr_pages_done,
    'pagesTotal',row_record.ocr_pages_total,
    'pageLimitTotal',row_record.ocr_page_limit_total,
    'attempts',COALESCE(row_record.ocr_attempts,0),
    'pageCount',row_record.page_count,
    'objectKey',row_record.object_key,
    'convertedPdfObjectId',row_record.converted_pdf_object_id,
    'lowTextPages',row_record.low_text_pages,
    'artifactObjectId',row_record.ocr_artifact_object_id,
    'superseded',COALESCE(is_superseded,false),
    'documentDeleted',COALESCE(is_deleted,false));
END $$;
--> statement-breakpoint

-- Capacity-gate transition: queued → waiting_capacity (idempotently
-- waiting_capacity → waiting_capacity). Never reachable from running —
-- capacity is consumed before the run begins, so a running job never goes
-- back to waiting.
CREATE FUNCTION ops.document_ocr_wait(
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
    RETURN jsonb_build_object('waiting',false); END IF;
  UPDATE app.document_versions
    SET ocr_state='waiting_capacity', updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND ocr_state IN ('queued','waiting_capacity');
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('waiting',updated > 0);
END $$;
--> statement-breakpoint

-- Run begin: queued | waiting_capacity | running → running, incrementing the
-- SQL-side attempt counter (BullMQ attempts are invisible to cleanup-work
-- handlers, so the bounded-retry count lives here) and resetting progress
-- for the fresh driver execution. Terminal states refuse — a superseded or
-- deleted version finished/stopped at a boundary can never re-enter.
CREATE FUNCTION ops.document_ocr_begin(
  input_org_id uuid, input_document_version_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid; attempt_count integer;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL THEN
    RETURN jsonb_build_object('begun',false); END IF;
  UPDATE app.document_versions
    SET ocr_state='running',
        ocr_attempts=COALESCE(ocr_attempts,0)+1,
        ocr_pages_done=0,
        updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND ocr_state IN ('queued','waiting_capacity','running')
  RETURNING ocr_attempts INTO attempt_count;
  IF NOT FOUND THEN RETURN jsonb_build_object('begun',false); END IF;
  RETURN jsonb_build_object('begun',true,'attempts',attempt_count);
END $$;
--> statement-breakpoint

-- Throttled progress writes — running only. The throttling itself is the
-- backend emission-path property of spec §4.5 (implemented in the worker);
-- this definer only refuses writes outside a live run.
CREATE FUNCTION ops.document_ocr_progress(
  input_org_id uuid, input_document_version_id uuid, input_done integer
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
    OR input_done IS NULL OR input_done < 0 THEN
    RETURN jsonb_build_object('updated',false); END IF;
  UPDATE app.document_versions
    SET ocr_pages_done=input_done, updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND ocr_state='running';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('updated',updated > 0);
END $$;
--> statement-breakpoint

-- Terminal transition: running → done | done_partial | failed, with the
-- reason code column only ever carrying the fixed vocabulary (never error
-- text — no K1 path). Completion writes the final page count so progress
-- ends consistent regardless of throttle coalescing.
CREATE FUNCTION ops.document_ocr_finish(
  input_org_id uuid, input_document_version_id uuid,
  input_state text, input_reason text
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
     AND ocr_state='running';
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN jsonb_build_object('finished',updated > 0);
END $$;
--> statement-breakpoint

-- Editor retry re-queue: failed → queued, clearing the failure reason. The
-- returned generation (the SQL attempt count) feeds the deterministic
-- retry job id `ocr-retry:{versionId}:{generation}`, so a double-clicked
-- retry in one generation converges on one row while a retry after a later
-- failure is a distinct job.
CREATE FUNCTION ops.document_ocr_requeue(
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
    SET ocr_state='queued', ocr_failure_reason=NULL,
        ocr_pages_done=0, updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND status='ready' AND ocr_state='failed'
  RETURNING COALESCE(ocr_attempts,0) INTO generation;
  IF NOT FOUND THEN RETURN jsonb_build_object('requeued',false); END IF;
  RETURN jsonb_build_object('requeued',true,'generation',generation);
END $$;
--> statement-breakpoint

-- One-time backfill (§4.3 decision 15): a resumable oldest-first sweep over
-- pre-orchestration versions. The scan criterion is self-resuming — a
-- version leaves the candidate set the moment it is marked queued, so a
-- restarted sweep re-scans without duplicating enqueues (the deterministic
-- outbox row ids make any overlap harmless anyway) — and the ops table
-- records durable progress plus the completion marker so the sweep is a
-- one-time boot task rather than a permanent reconcile loop.
CREATE TABLE ops.document_ocr_backfill (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  scanned integer NOT NULL DEFAULT 0,
  enqueued integer NOT NULL DEFAULT 0,
  completed_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
--> statement-breakpoint
INSERT INTO ops.document_ocr_backfill (id) VALUES (true)
  ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION ops.document_ocr_backfill_scan(
  input_limit integer
) RETURNS TABLE(org_id uuid, id uuid, created_at timestamptz, low_text_count integer)
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp STABLE AS $$
  SELECT v.org_id, v.id, v.created_at, jsonb_array_length(v.low_text_pages)
  FROM app.document_versions v
  JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
  WHERE v.status='ready'
    AND v.ocr_state='not_needed'
    AND jsonb_array_length(v.low_text_pages) > 0
    AND d.deleted_at IS NULL
  ORDER BY v.created_at ASC, v.id ASC
  LIMIT input_limit;
$$;
--> statement-breakpoint
-- Progress recording and the completion marker are separate definers so the
-- sweep never needs table grants on ops. `complete` is monotonic: once the
-- marker is set it stays, and the scan short-circuits on it in the worker.
CREATE FUNCTION ops.document_ocr_backfill_record(
  input_scanned integer, input_enqueued integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  UPDATE ops.document_ocr_backfill
    SET scanned=scanned+GREATEST(input_scanned,0),
        enqueued=enqueued+GREATEST(input_enqueued,0),
        updated_at=clock_timestamp()
   WHERE id=true AND completed_at IS NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.document_ocr_backfill_complete()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
BEGIN
  UPDATE ops.document_ocr_backfill
    SET completed_at=clock_timestamp(), updated_at=clock_timestamp()
   WHERE id=true AND completed_at IS NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION ops.document_ocr_backfill_status()
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp STABLE AS $$
  SELECT jsonb_build_object(
    'scanned',b.scanned,'enqueued',b.enqueued,
    'completed',b.completed_at IS NOT NULL)
  FROM ops.document_ocr_backfill b WHERE b.id=true;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION ops.document_ocr_mark_queued(uuid,uuid,integer,integer) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_facts(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_wait(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_begin(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_progress(uuid,uuid,integer) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_finish(uuid,uuid,text,text) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_requeue(uuid,uuid) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_backfill_scan(integer) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_backfill_record(integer,integer) FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_backfill_complete() FROM PUBLIC,lexon_auth;
REVOKE ALL ON FUNCTION ops.document_ocr_backfill_status() FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.document_ocr_mark_queued(uuid,uuid,integer,integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_facts(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_wait(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_begin(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_progress(uuid,uuid,integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_finish(uuid,uuid,text,text) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_requeue(uuid,uuid) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_backfill_scan(integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_backfill_record(integer,integer) TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_backfill_complete() TO lexon_app;
GRANT EXECUTE ON FUNCTION ops.document_ocr_backfill_status() TO lexon_app;
