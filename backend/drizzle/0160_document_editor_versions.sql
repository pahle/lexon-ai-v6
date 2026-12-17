-- F14 task 2: immutable editor version lineage. Existing upload rows remain
-- upload-origin; editor saves/AI edits/conflict branches opt into the new
-- lineage metadata without changing pipeline semantics.
ALTER TABLE app.document_versions
  ADD COLUMN origin text NOT NULL DEFAULT 'upload';
ALTER TABLE app.document_versions
  ADD CONSTRAINT document_versions_origin_check
  CHECK (origin IN ('upload','user_edit','ai_edit','branch'));
ALTER TABLE app.document_versions
  ADD COLUMN parent_version_id uuid NULL;
ALTER TABLE app.document_versions
  ADD COLUMN branch_label text NULL;
ALTER TABLE app.document_versions
  ADD CONSTRAINT document_versions_branch_label_shape
  CHECK (branch_label IS NULL OR char_length(branch_label) BETWEEN 1 AND 240);
--> statement-breakpoint
-- Lineage is tenant-composite like every document relationship. A parent in
-- another organization is structurally invalid, not merely hidden by RLS.
ALTER TABLE app.document_versions
  ADD CONSTRAINT document_versions_parent_fk
  FOREIGN KEY (org_id,parent_version_id)
  REFERENCES app.document_versions(org_id,id);
CREATE INDEX document_versions_parent ON app.document_versions(org_id,parent_version_id)
  WHERE parent_version_id IS NOT NULL;
CREATE INDEX document_versions_document_created ON app.document_versions(org_id,document_id,created_at DESC,id);
