-- F7.2 task 6 (spec section 3 Q4, section 5): cascade delete backend.
-- ops.folder_delete_cascade is a recursive enumeration problem over the
-- existing F7 deletion machinery, never a new deletion mechanism: every
-- document in the subtree is tombstoned through the same
-- ops.document_mark_deleted path, so deletion-ledger rows, deletion work rows
-- and per-document audit events fire exactly as they do for single deletes.
-- The whole cascade is one transaction — a partial cascade is impossible by
-- construction. Lock order is load-bearing for deadlock freedom: the root
-- folder first, then descendants ancestors-before-descendants ordered by
-- depth then id, then document rows — a concurrent overlapping cascade blocks
-- on a row outside its own subtree while holding nothing inside the winner's,
-- so the wait graph can never cycle.
--
-- The upload-session folder foreign key is dropped deliberately: in-flight
-- sessions are ephemeral rows that must never block a folder hard-delete.
-- They survive the cascade with their folder reference dangling, and the
-- completion transaction revalidates folder liveness and refuses (must-fix-2
-- interaction a). Container consistency for newly written session rows stays
-- enforced by the upload_sessions_folder_reference_validate trigger, which
-- already tolerates dangling references by shape. Copy-into-deleted-folder
-- revalidation is task 5's boundary and move-into-deleted-folder is task 4's;
-- this migration owns only the upload-completion interaction.

ALTER TABLE app.document_upload_sessions DROP CONSTRAINT upload_sessions_folder_fk;
--> statement-breakpoint
CREATE FUNCTION ops.folder_delete_cascade(
  input_org_id uuid,
  input_user_id uuid,
  input_folder_id uuid,
  input_expected_folder_count integer,
  input_expected_document_count integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  root app.folders%ROWTYPE;
  access text;
  descendants jsonb;
  locked jsonb := '[]'::jsonb;
  folder_ids uuid[];
  element record;
  elem jsonb;
  lock_check uuid;
  idx integer;
  subtree_folder_count integer;
  subtree_document_count integer;
  document_row record;
  documents jsonb := '[]'::jsonb;
  outcome text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_folder_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id
    OR context_user IS DISTINCT FROM input_user_id
    OR input_expected_folder_count IS NULL OR input_expected_folder_count < 1
    OR input_expected_document_count IS NULL OR input_expected_document_count < 0
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN jsonb_build_object('result','not_found');
  END IF;
  -- Lock order step one: the root folder row, always before any descendant.
  SELECT * INTO root FROM app.folders
    WHERE org_id=context_org AND id=input_folder_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('result','not_found'); END IF;
  IF root.project_id IS NOT NULL THEN
    access:=ops.lexon_project_access(context_org,root.project_id,context_user);
  ELSE
    access:=ops.lexon_library_access(context_org,root.library_scope,root.library_kind,
      root.library_owner_user_id,context_user);
  END IF;
  -- M1 discipline inside the definer: invisible collapses to not_found, a
  -- visible member without the right is forbidden — distinct by design.
  IF access='none' THEN RETURN jsonb_build_object('result','not_found'); END IF;
  IF access='viewer' THEN RETURN jsonb_build_object('result','forbidden'); END IF;
  -- Recursive enumeration, depth relative to the root. The depth cap makes
  -- the walk bounded by construction; cycles are impossible because the
  -- folder_validate_write trigger refuses them at write time.
  WITH RECURSIVE tree AS (
    SELECT f.id, 1 AS depth FROM app.folders f
      WHERE f.org_id=context_org AND f.parent_id=root.id
    UNION ALL
    SELECT f.id, t.depth+1 FROM app.folders f
      JOIN tree t ON f.parent_id=t.id
      WHERE f.org_id=context_org AND t.depth<10
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'depth',depth)
    ORDER BY depth ASC, id ASC),'[]'::jsonb) INTO descendants FROM tree;
  -- Lock order step two: descendants one row at a time in depth-then-id
  -- order. Rows concurrently hard-deleted simply do not exist when their turn
  -- comes — they are skipped here and surface below as a count mismatch.
  FOR element IN SELECT value FROM jsonb_array_elements(descendants) LOOP
    SELECT f.id INTO lock_check FROM app.folders f
      WHERE f.org_id=context_org AND f.id=(element.value->>'id')::uuid
      FOR UPDATE;
    IF FOUND THEN
      locked:=locked || jsonb_build_array(element.value);
    END IF;
  END LOOP;
  SELECT array_agg((value->>'id')::uuid) INTO folder_ids FROM jsonb_array_elements(locked);
  folder_ids:=ARRAY[root.id] || COALESCE(folder_ids,'{}'::uuid[]);
  subtree_folder_count:=1+jsonb_array_length(locked);
  -- Counts are computed under lock, never trusted from stale UI state. A
  -- concurrent move/copy/upload changing the subtree since enumeration
  -- refuses the cascade clearly; the caller re-enumerates and re-confirms.
  SELECT count(*) INTO subtree_document_count FROM app.documents d
    WHERE d.org_id=context_org AND d.deleted_at IS NULL
      AND d.folder_id=ANY(folder_ids);
  IF subtree_folder_count IS DISTINCT FROM input_expected_folder_count
    OR subtree_document_count IS DISTINCT FROM input_expected_document_count THEN
    RETURN jsonb_build_object('result','counts_changed',
      'folderCount',subtree_folder_count,'documentCount',subtree_document_count);
  END IF;
  -- Matter editors may delete only subtrees whose every document they
  -- uploaded themselves; the matter owner is exempt. Library containers have
  -- no per-item constraint by construction (personal is owner-only; firm
  -- write access is owner/admin only).
  IF access='editor' AND EXISTS (
    SELECT 1 FROM app.documents d
      WHERE d.org_id=context_org AND d.deleted_at IS NULL
        AND d.folder_id=ANY(folder_ids)
        AND d.uploaded_by_user_id IS DISTINCT FROM context_user) THEN
    RETURN jsonb_build_object('result','forbidden');
  END IF;
  -- Lock order step three: document rows after all folder rows, in id order.
  -- Each tombstone goes through the same ops.document_mark_deleted path as a
  -- single delete, so ledger rows, work rows and the access discipline are
  -- identical — anything but 'deleted' here is a logic error and aborts the
  -- whole transaction rather than producing a partial cascade.
  FOR document_row IN
    SELECT d.id, d.version_count, d.project_id, d.library_scope, d.library_kind
      FROM app.documents d
      WHERE d.org_id=context_org AND d.deleted_at IS NULL
        AND d.folder_id=ANY(folder_ids)
      ORDER BY d.id ASC
  LOOP
    outcome:=ops.document_mark_deleted(context_org,context_user,document_row.id);
    IF outcome IS DISTINCT FROM 'deleted' THEN
      RAISE EXCEPTION 'Folder cascade document tombstone failed' USING ERRCODE='23514';
    END IF;
    documents:=documents || jsonb_build_array(jsonb_build_object(
      'documentId',document_row.id,
      'versionCount',document_row.version_count,
      'projectId',document_row.project_id,
      'libraryScope',document_row.library_scope,
      'libraryKind',document_row.library_kind));
  END LOOP;
  -- Folder references on every document in the subtree — including rows
  -- tombstoned before the cascade — must clear so the hard delete never
  -- violates the documents_folder_fk restrict. Tombstoned rows are invisible
  -- and folder membership is meaningless for them.
  UPDATE app.documents SET folder_id=NULL
    WHERE org_id=context_org AND folder_id=ANY(folder_ids);
  -- Hard-delete folder rows bottom-up: the reversed lock order is deepest
  -- first, so no folders_parent_fk restrict can fire. Tombstoned documents
  -- converge through the existing cleanup/reconcile workers exactly as
  -- single deletes do.
  -- plpgsql REVERSE counts down from the first expression to the second:
  -- length-1 .. 0 walks the depth-ascending lock order backwards, so the
  -- deepest rows delete first and no folders_parent_fk restrict can fire.
  -- The empty case never executes (start -1 is below the 0 end).
  FOR idx IN REVERSE jsonb_array_length(locked)-1..0 LOOP
    elem:=locked->idx;
    DELETE FROM app.folders WHERE org_id=context_org AND id=(elem->>'id')::uuid;
  END LOOP;
  DELETE FROM app.folders WHERE org_id=context_org AND id=root.id;
  RETURN jsonb_build_object(
    'result','deleted',
    'folderCount',subtree_folder_count,
    'documentCount',subtree_document_count,
    'projectId',root.project_id,
    'libraryScope',root.library_scope,
    'libraryKind',root.library_kind,
    'documents',documents);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.folder_delete_cascade(uuid,uuid,uuid,integer,integer) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.folder_delete_cascade(uuid,uuid,uuid,integer,integer) TO lexon_app;
--> statement-breakpoint
-- The cascade definer is security-definer and migrator-owned, so its nested
-- calls execute with the migrator's privileges: both the tombstone path and
-- the library access classifier must be executable by lexon_migrator for the
-- composition to run. 0074 revoked them because no definer called them
-- internally then; the cascade is exactly that caller now. lexon_app keeps
-- its existing grant and direct execution discipline is unchanged.
GRANT EXECUTE ON FUNCTION ops.document_mark_deleted(uuid,uuid,uuid) TO lexon_migrator;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ops.lexon_library_access(uuid,text,text,uuid,uuid) TO lexon_migrator;
--> statement-breakpoint
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0078;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
BEGIN
  IF event->>'type' NOT IN ('folder.deleted.v1','document.deleted.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0078(event);
    RETURN;
  END IF;

  -- Common envelope validation mirrored from the predecessor validator. The
  -- dispatcher cannot reuse that function for the intercepted types because
  -- its CASE either rejects the then-unknown folder.deleted.v1 or validates
  -- document.deleted.v1 against the narrower project-only shape.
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
    WHEN 'folder.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','folderId','folderCount','documentCount','libraryScope','libraryKind'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'folderId')='string'
        AND metadata->>'folderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'folderCount')='number'
        AND (metadata->>'folderCount')::bigint >= 1
        AND jsonb_typeof(metadata->'documentCount')='number'
        AND (metadata->>'documentCount')::bigint >= 0
        AND ((metadata ? 'projectId' AND NOT (metadata ? 'libraryScope') AND NOT (metadata ? 'libraryKind')
            AND jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
          OR (NOT (metadata ? 'projectId') AND metadata ? 'libraryScope' AND metadata ? 'libraryKind'
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')));
    WHEN 'document.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','versionCount','libraryScope','libraryKind'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionCount')='number'
        AND ((metadata ? 'projectId' AND NOT (metadata ? 'libraryScope') AND NOT (metadata ? 'libraryKind')
            AND jsonb_typeof(metadata->'projectId')='string'
            AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
          OR (NOT (metadata ? 'projectId') AND metadata ? 'libraryScope' AND metadata ? 'libraryKind'
            AND metadata->>'libraryScope' IN ('personal','firm')
            AND metadata->>'libraryKind' IN ('files','templates')));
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
--> statement-breakpoint
