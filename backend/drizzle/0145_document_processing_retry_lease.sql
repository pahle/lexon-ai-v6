-- F7 retry convergence: a graceful retryable pipeline failure is finished
-- with its claim. BullMQ owns the backoff/redelivery boundary, so the lease
-- that protects against a crashed or partitioned worker must be released
-- before the processor rethrows; otherwise every automatic retry is fenced
-- out until the crash-recovery lease expires. The original claim timestamp
-- stays behind as recovery evidence: if the queue itself loses the retry,
-- reconciliation can still requeue the nonterminal version after that lease
-- horizon. The null token is the fencing release.

CREATE FUNCTION ops.document_processing_release(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL THEN
    RETURN jsonb_build_object('released',false); END IF;
  UPDATE app.document_versions SET
    processing_claim_token=NULL,
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND status NOT IN ('ready','failed','blocked');
  IF NOT FOUND THEN RETURN jsonb_build_object('released',false); END IF;
  RETURN jsonb_build_object('released',true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_processing_release(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_release(uuid,uuid,uuid) TO lexon_app;
