-- F14 task 6: version rename/delete are editor lifecycle mutations. Grants
-- remain container-scoped and forced through RLS; viewers receive no write
-- path. The service additionally serializes on the parent document row and
-- refuses legal-hold/last-version destruction before issuing these writes.
CREATE POLICY document_versions_project_access_update ON app.document_versions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY document_versions_library_access_update ON app.document_versions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
        d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
        d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
CREATE POLICY document_versions_project_access_delete ON app.document_versions FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor')));
CREATE POLICY document_versions_library_access_delete ON app.document_versions FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.documents d WHERE d.org_id=document_versions.org_id
      AND d.id=document_versions.document_id AND d.deleted_at IS NULL
      AND d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
        d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'));
GRANT UPDATE,DELETE ON app.document_versions TO lexon_app;
