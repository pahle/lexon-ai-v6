-- F7 task 9: extraction metadata write path. Extraction runs inside the
-- claim at the extracting stage; page_count, low_text_pages, and language
-- are observability and retry state on the version row, so they persist
-- mid-pipeline rather than only at completion. Claim-token fenced like the
-- rest of the service lane; completion still COALESCEs the same columns.
CREATE OR REPLACE FUNCTION ops.document_processing_extracted(
  input_org_id uuid, input_document_version_id uuid, input_claim_token uuid,
  input_page_count integer, input_low_text_pages jsonb, input_language text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NOT NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_document_version_id IS NULL OR input_claim_token IS NULL
    OR input_page_count < 0 THEN
    RETURN jsonb_build_object('recorded',false); END IF;
  UPDATE app.document_versions SET
    page_count=input_page_count,
    low_text_pages=COALESCE(input_low_text_pages,low_text_pages),
    language=COALESCE(input_language,language),
    updated_at=clock_timestamp()
   WHERE org_id=input_org_id AND id=input_document_version_id
     AND processing_claim_token=input_claim_token
     AND status='extracting';
  IF NOT FOUND THEN RETURN jsonb_build_object('recorded',false); END IF;
  RETURN jsonb_build_object('recorded',true);
END $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.document_processing_extracted(uuid,uuid,uuid,integer,jsonb,text) TO lexon_app;
