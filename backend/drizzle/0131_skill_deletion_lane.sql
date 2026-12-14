-- F21 task 5: skills join the lifecycle deletion lane. The vocabulary is
-- CHECK-fenced in three places — the ops.deletion_ledger constraints, the
-- inline CHECKs on app.lifecycle_deletion_work, and the validator inside
-- ops.lifecycle_ledger_append_v2 — so all three extend together with the
-- 'skill' resource type and the 'skill_delete' basis. No object/stream/cache
-- keys: skill rows are database-only, so the ledger entry carries empty
-- arrays exactly like workflow deletions.

ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_resource_type_check;
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger
  ADD CONSTRAINT deletion_ledger_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts','skill'));
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger DROP CONSTRAINT deletion_ledger_cause_check;
--> statement-breakpoint
ALTER TABLE ops.deletion_ledger
  ADD CONSTRAINT deletion_ledger_cause_check CHECK (cause IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete'));
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_resource_type_check;
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work
  ADD CONSTRAINT lifecycle_deletion_work_resource_type_check CHECK (resource_type IN ('document','chat','workflow','project','account','organization','ai_run_artifacts','skill'));
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work DROP CONSTRAINT IF EXISTS lifecycle_deletion_work_basis_check;
--> statement-breakpoint
ALTER TABLE app.lifecycle_deletion_work
  ADD CONSTRAINT lifecycle_deletion_work_basis_check CHECK (basis IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops.lifecycle_ledger_append_v2(p_org uuid,p_actor uuid,p_resource_type text,p_resource_id uuid,p_basis text,p_object_keys jsonb,p_stream_keys jsonb,p_cache_keys jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,ops,pg_temp AS $$
DECLARE ledger_id uuid := gen_random_uuid();
BEGIN
  IF p_org IS NULL OR p_resource_id IS NULL
    OR p_resource_type NOT IN ('chat','workflow','project','account','organization','ai_run_artifacts','document','skill')
    OR p_basis NOT IN ('document_delete','project_cascade','chat_delete','workflow_delete','project_delete','account_delete','organization_delete','retention_sweep','ai_results_retention','skill_delete') THEN
    RETURN NULL;
  END IF;
  INSERT INTO ops.deletion_ledger
    (org_id,id,schema_version,resource_type,resource_id,document_version_ids,object_keys,stream_keys,cache_keys,actor_user_id,cause)
    VALUES (p_org,ledger_id,2,p_resource_type,p_resource_id,'[]'::jsonb,coalesce(p_object_keys,'[]'::jsonb),coalesce(p_stream_keys,'[]'::jsonb),coalesce(p_cache_keys,'[]'::jsonb),p_actor,p_basis);
  RETURN ledger_id;
END $$;
