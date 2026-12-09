-- F8 security fix: document_version_ocr_pages was created in 0065 with only
-- the F6 project-access SELECT arm. Migration 0074 later split every
-- document-adjacent user-read policy into the container disjunction —
-- matter/project access OR library access — but this table was missed. OCR
-- page rows remain directly selectable by lexon_app (0081 controlled only the
-- chunk read path), so the missing arm made OCR outcomes for personal/firm
-- library versions invisible to readers authorized for those documents. The
-- table has no user-lane write grant; only the SELECT policy needs the split.
-- The two policies below mirror 0074's document_versions/document_chunks
-- disjunction exactly, including the soft-delete fence and claim-binding
-- definers. PostgreSQL permissive SELECT policies are combined with OR, which
-- is why separate project/library policies are the container disjunction.

DROP POLICY document_version_ocr_pages_access_select ON app.document_version_ocr_pages;
CREATE POLICY document_version_ocr_pages_project_access_select ON app.document_version_ocr_pages FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_version_ocr_pages.org_id AND v.id=document_version_ocr_pages.version_id
      AND d.deleted_at IS NULL
      AND (d.project_id IS NOT NULL AND ops.lexon_project_access(d.org_id,d.project_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
CREATE POLICY document_version_ocr_pages_library_access_select ON app.document_version_ocr_pages FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_version_ocr_pages.org_id AND v.id=document_version_ocr_pages.version_id
      AND d.deleted_at IS NULL
      AND (d.library_scope IS NOT NULL AND ops.lexon_library_access(d.org_id,d.library_scope,d.library_kind,
          d.library_owner_user_id,NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')));
