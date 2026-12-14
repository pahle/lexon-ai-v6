-- F7.1 added the converting pipeline stage after the original reconciliation
-- lane. A crashed or queue-lost conversion otherwise remains nonterminal
-- forever even though its claim timestamp is the intended recovery evidence.
-- Keep the same lease fence as every other nonterminal processing stage.

CREATE OR REPLACE FUNCTION ops.document_reconcile_stuck_versions(lease_before timestamptz)
RETURNS TABLE(org_id uuid, id uuid, created_by_user_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE AS $$
  SELECT v.org_id, v.id, v.created_by_user_id
  FROM app.document_versions v
  WHERE v.status IN ('scanning','validating','converting','extracting','chunking')
    AND v.processing_claimed_at IS NOT NULL
    AND v.processing_claimed_at < lease_before;
$$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_reconcile_stuck_versions(timestamptz) TO lexon_app;
