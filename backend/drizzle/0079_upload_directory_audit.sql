-- F7.2 task 8: extend the backend-owned audit validator for folder creation
-- facts and container-aware upload/version facts. Metadata remains ids/counts-only; folder names
-- are K1 data and are structurally rejected by the closed metadata whitelist.
-- The zod union in modules/audit/audit-event.ts is the application-side twin
-- of this validator and must remain in lockstep.

-- Folder deletion must not be blocked by historical or in-flight upload
-- sessions, and the reference must survive so completion can distinguish an
-- unbound session from one whose target disappeared. Container/session write
-- validation remains trigger-enforced; completion performs the liveness check.
ALTER TABLE app.document_upload_sessions DROP CONSTRAINT upload_sessions_folder_fk;
--> statement-breakpoint

ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0079;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
BEGIN
  IF event->>'type' NOT IN ('folder.created.v1','document.uploaded.v1','document.version_created.v1','document.upload_refused.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0079(event);
    RETURN;
  END IF;

  -- Common envelope validation mirrored from the predecessor validator. The
  -- dispatcher cannot reuse that function for the intercepted types because
  -- its CASE either rejects the then-unknown folder.created.v1 or validates
  -- the upload facts against the narrower pre-container shapes.
  IF jsonb_typeof(event) IS DISTINCT FROM 'object'
    OR NOT (event ?& ARRAY['version','eventId','type','occurredAt','outcome','metadata'])
    OR event->'version' IS DISTINCT FROM '1'::jsonb
    OR jsonb_typeof(metadata) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
  END IF;
  FOR field IN SELECT jsonb_object_keys(event) LOOP
    IF NOT (field = ANY(ARRAY['version','eventId','type','occurredAt','outcome','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId','metadata'])) THEN
      RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  FOREACH field IN ARRAY ARRAY['eventId','actorUserId','subjectUserId','sessionId','orgId','invitationId','memberId','requestId'] LOOP
    IF event ? field AND (jsonb_typeof(event->field) IS DISTINCT FROM 'string'
      OR event->>field !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN
      RAISE EXCEPTION 'Invalid audit identifier' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  IF jsonb_typeof(event->'occurredAt') IS DISTINCT FROM 'string'
    OR event->>'occurredAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\.[0-9]+)?Z$' THEN
    RAISE EXCEPTION 'Invalid audit timestamp' USING ERRCODE = '23514';
  END IF;
  PERFORM (event->>'occurredAt')::timestamptz;

  CASE event->>'type'
    WHEN 'folder.created.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','folderId','parentFolderId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata ? 'parentFolderId'
        AND jsonb_typeof(metadata->'folderId')='string'
        AND metadata->>'folderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (jsonb_typeof(metadata->'parentFolderId')='null'
          OR (jsonb_typeof(metadata->'parentFolderId')='string'
            AND metadata->>'parentFolderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
        AND (
          (jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            AND metadata->'libraryScope' IS NULL AND metadata->'libraryKind' IS NULL
            AND metadata->'libraryOwnerUserId' IS NULL)
          OR
          (metadata->'projectId' IS NULL
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')
            AND ((metadata->>'libraryScope'='personal'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='string'
                AND metadata->>'libraryOwnerUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
              OR (metadata->>'libraryScope'='firm'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='null')))
        );
    WHEN 'document.uploaded.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','documentId','documentVersionId','versionNumber','sizeBytes'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND (
          (jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            AND metadata->'libraryScope' IS NULL AND metadata->'libraryKind' IS NULL
            AND metadata->'libraryOwnerUserId' IS NULL)
          OR
          (metadata->'projectId' IS NULL
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')
            AND ((metadata->>'libraryScope'='personal'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='string'
                AND metadata->>'libraryOwnerUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
              OR (metadata->>'libraryScope'='firm'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='null')))
        )
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number'
        AND jsonb_typeof(metadata->'sizeBytes')='number';
    WHEN 'document.version_created.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','documentId','documentVersionId','versionNumber'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND (
          (jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            AND metadata->'libraryScope' IS NULL AND metadata->'libraryKind' IS NULL
            AND metadata->'libraryOwnerUserId' IS NULL)
          OR
          (metadata->'projectId' IS NULL
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')
            AND ((metadata->>'libraryScope'='personal'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='string'
                AND metadata->>'libraryOwnerUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
              OR (metadata->>'libraryScope'='firm'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='null')))
        )
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number';
    WHEN 'document.upload_refused.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','reason'];
      valid := event->>'outcome'='refused' AND event ?& ARRAY['orgId','actorUserId']
        AND (
          (jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
            AND metadata->'libraryScope' IS NULL AND metadata->'libraryKind' IS NULL
            AND metadata->'libraryOwnerUserId' IS NULL)
          OR
          (metadata->'projectId' IS NULL
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')
            AND ((metadata->>'libraryScope'='personal'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='string'
                AND metadata->>'libraryOwnerUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
              OR (metadata->>'libraryScope'='firm'
                AND jsonb_typeof(metadata->'libraryOwnerUserId')='null')))
        )
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed','ocr_failed','preview_failed','folder_depth_exceeded','folder_name_collision','folder_not_found','move_cross_container','target_not_accessible');
    ELSE RAISE EXCEPTION 'Invalid audit type' USING ERRCODE = '23514';
  END CASE;
  IF valid IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514'; END IF;
  FOR field IN SELECT jsonb_object_keys(metadata) LOOP
    IF NOT (field = ANY(allowed_metadata)) THEN
      RAISE EXCEPTION 'Invalid audit metadata' USING ERRCODE = '23514';
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'Invalid audit event' USING ERRCODE = '23514';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.lexon_validate_audit(jsonb) FROM PUBLIC;
