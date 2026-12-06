-- F7.1 task 3 (design spec §4.1): enrichment state is additive and never
-- blocks the F7 pipeline. States are the only non-null columns; progress,
-- attempts, failure reasons, and object ids stay null until the corresponding
-- enrichment has meaning for the version. The object ids are encrypted-object
-- identities in active storage, not database rows, so they intentionally have
-- no SQL foreign key.

ALTER TABLE app.document_versions
  ADD COLUMN ocr_state text NOT NULL DEFAULT 'not_needed',
  ADD COLUMN ocr_pages_done integer NULL,
  ADD COLUMN ocr_pages_total integer NULL,
  ADD COLUMN ocr_page_limit_total integer NULL,
  ADD COLUMN ocr_failure_reason text NULL,
  ADD COLUMN ocr_attempts integer NULL,
  ADD COLUMN ocr_artifact_object_id uuid NULL,
  ADD COLUMN converted_pdf_object_id uuid NULL,
  ADD COLUMN preview_state text NOT NULL DEFAULT 'not_needed',
  ADD COLUMN preview_failure_reason text NULL,
  ADD COLUMN preview_rendition_object_id uuid NULL;
--> statement-breakpoint
ALTER TABLE app.document_versions ADD CONSTRAINT document_versions_ocr_state_check
  CHECK (ocr_state IN ('not_needed','queued','waiting_capacity','running','done','done_partial','failed'));
--> statement-breakpoint
ALTER TABLE app.document_versions ADD CONSTRAINT document_versions_preview_state_check
  CHECK (preview_state IN ('not_needed','preparing','ready','unavailable'));
--> statement-breakpoint
-- org_id is denormalized onto the page rows for tenant filtering and the
-- composite parent FK, exactly as document_chunks does. The primary key stays
-- the spec-required (version_id,page_no); the composite FK carries the tenant
-- boundary back to document_versions.
CREATE TABLE app.document_version_ocr_pages (
  org_id uuid NOT NULL,
  version_id uuid NOT NULL,
  page_no integer NOT NULL CHECK (page_no >= 1),
  outcome text NOT NULL CHECK (outcome IN ('text','low_confidence','blank','unavailable','not_read')),
  confidence integer NULL,
  PRIMARY KEY (version_id,page_no),
  CONSTRAINT document_version_ocr_pages_confidence_range_check
    CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 100)),
  CONSTRAINT document_version_ocr_pages_confidence_outcome_check
    CHECK (
      (outcome IN ('text','low_confidence') AND confidence IS NOT NULL)
      OR (outcome IN ('blank','unavailable','not_read') AND confidence IS NULL)
    )
);
--> statement-breakpoint
ALTER TABLE app.document_version_ocr_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.document_version_ocr_pages FORCE ROW LEVEL SECURITY;
ALTER TABLE app.document_version_ocr_pages ADD CONSTRAINT document_version_ocr_pages_version_fk
  FOREIGN KEY (org_id,version_id) REFERENCES app.document_versions(org_id,id) ON DELETE CASCADE;
--> statement-breakpoint
-- User reads follow the parent document through the same F6 access definer as
-- versions/chunks. Writes are internal-only here; enrichment mutations arrive
-- through worker-side definers in their own tasks.
CREATE POLICY document_version_ocr_pages_access_select ON app.document_version_ocr_pages FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.document_versions v
      JOIN app.documents d ON d.org_id=v.org_id AND d.id=v.document_id
      WHERE v.org_id=document_version_ocr_pages.org_id
      AND v.id=document_version_ocr_pages.version_id
      AND d.deleted_at IS NULL
      AND ops.lexon_project_access(d.org_id,d.project_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none'));
CREATE POLICY document_version_ocr_pages_internal ON app.document_version_ocr_pages FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT ON app.document_version_ocr_pages TO lexon_app;
