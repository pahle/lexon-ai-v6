-- F7.2 task 4 (spec section 3 Q5/Q6, section 5): in-container move definers
-- for documents and folders, plus the audit validator arms for
-- document.moved.v1 / folder.moved.v1. Moves are metadata-only re-parenting
-- inside one container: bytes, versions and derived artifacts never change,
-- so enforcement is entirely about container equality, access recheck, cycles
-- and depth. The 0074 write-time triggers remain the structural backstop;
-- these definers re-validate under lock so refusal outcomes are controlled
-- wire vocabulary rather than bare constraint errors.
--
-- Lock-order conformance (spec must-fix-2): every definer that touches folder
-- rows acquires locks ancestors-before-descendants ordered by depth then id
-- in one ordered acquisition loop, and folder rows are always locked before
-- document rows. document_move locks at most one folder row — the target —
-- before the document row. folder_move locks the target ancestor chain plus
-- the moved subtree in depth-then-id order: because moving any folder F
-- requires F's own row lock, holding the target lock freezes the target's
-- ancestor chain (a chain ancestor cannot be reparented without locking the
-- target inside its subtree), and holding the moving-folder lock freezes
-- entry into the subtree (every path in passes through the locked folder).
-- Validation therefore runs on a stable shape. Depth values feeding the
-- ordering are recomputed per transaction from the live tree, so the residual
-- inversion window — two movers observing shapes on opposite sides of a third
-- committed move — is covered by PostgreSQL's deadlock detector, exactly the
-- residual the spec's ordering discipline cannot structurally exclude.
--
-- Existence hiding is per-container: items foreign to the route container do
-- not exist inside its namespace, and invisible cross-container targets are
-- indistinguishable from missing ones. A visible foreign-container target is
-- the only cross-boundary signal, and it is safe because the caller can
-- already list that container.
--
-- The audit validator arms for folder.created.v1 / folder.renamed.v1 are
-- reproduced verbatim from the parallel task-3 migration (0075_folder_audit)
-- because 0076 applies after it in the integrated chain and the validator
-- must never regress event acceptance.

-- The library access oracle was revoked from lexon_migrator in 0074, but
-- SECURITY DEFINER definers execute as their owner and compose the oracle
-- internally — exactly like lexon_project_access, which was never revoked
-- from the migrator for the same reason. Without this grant every definer
-- that rechecks library access (the move pair here, and the 0074 deletion
-- definer's library arm) dies with 42501 inside the transaction.
GRANT EXECUTE ON FUNCTION ops.lexon_library_access(uuid,text,text,uuid,uuid) TO lexon_migrator;
--> statement-breakpoint
CREATE FUNCTION ops.document_move(
  input_org_id uuid,input_user_id uuid,
  input_project_id uuid,input_library_scope text,input_library_kind text,input_library_owner_user_id uuid,
  input_document_id uuid,input_target_folder_id uuid
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  target_folder app.folders%ROWTYPE;
  locked_document app.documents%ROWTYPE;
  container_access text;
  target_access text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_document_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN 'not_found';
  END IF;
  -- Exactly one container arm, mirroring documents_container_check.
  IF NOT (
    (input_project_id IS NOT NULL AND input_library_scope IS NULL
      AND input_library_kind IS NULL AND input_library_owner_user_id IS NULL)
    OR (input_project_id IS NULL AND input_library_scope IN ('personal','firm')
      AND input_library_kind IN ('files','templates')
      AND ((input_library_scope='personal' AND input_library_owner_user_id IS NOT NULL)
        OR (input_library_scope='firm' AND input_library_owner_user_id IS NULL)))) THEN
    RETURN 'not_found';
  END IF;
  -- Container access recheck at execution time (Q5/Q10): never cached client
  -- state. lexon_project_access applies deny-beats-owner internally, so a
  -- denied member collapses to none regardless of role.
  IF input_project_id IS NOT NULL THEN
    container_access:=ops.lexon_project_access(context_org,input_project_id,context_user);
    IF container_access='none' THEN RETURN 'not_found'; END IF;
    IF container_access NOT IN ('owner','editor') THEN RETURN 'forbidden'; END IF;
  ELSE
    container_access:=ops.lexon_library_access(context_org,input_library_scope,input_library_kind,
      input_library_owner_user_id,context_user);
    IF container_access='none' THEN RETURN 'not_found'; END IF;
    IF container_access<>'owner' THEN RETURN 'forbidden'; END IF;
  END IF;
  -- Lock order (spec must-fix-2): folders before documents. A document move
  -- touches at most one folder row — the target — so the target lock precedes
  -- the document lock unconditionally. Holding the target lock serializes
  -- against a concurrent cascade delete of that folder: either the delete
  -- commits first and the target reads as missing, or the move lands first
  -- and the cascade honestly deletes the document with its folder.
  IF input_target_folder_id IS NOT NULL THEN
    SELECT * INTO target_folder FROM app.folders
      WHERE org_id=context_org AND id=input_target_folder_id FOR UPDATE;
  END IF;
  SELECT * INTO locked_document FROM app.documents
    WHERE org_id=context_org AND id=input_document_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  -- Items foreign to the route container do not exist inside its namespace —
  -- the same existence-hiding discipline as the document detail routes.
  IF locked_document.project_id IS DISTINCT FROM input_project_id
    OR locked_document.library_scope IS DISTINCT FROM input_library_scope
    OR locked_document.library_kind IS DISTINCT FROM input_library_kind
    OR locked_document.library_owner_user_id IS DISTINCT FROM input_library_owner_user_id THEN
    RETURN 'not_found';
  END IF;
  IF input_target_folder_id IS NOT NULL THEN
    IF target_folder.id IS NULL THEN RETURN 'target_not_accessible'; END IF;
    IF target_folder.project_id IS DISTINCT FROM input_project_id
      OR target_folder.library_scope IS DISTINCT FROM input_library_scope
      OR target_folder.library_kind IS DISTINCT FROM input_library_kind
      OR target_folder.library_owner_user_id IS DISTINCT FROM input_library_owner_user_id THEN
      -- Cross-container target. Invisible targets collapse into the same
      -- refusal as missing ones; only a target the caller can already see is
      -- named cross-container.
      IF target_folder.project_id IS NOT NULL THEN
        target_access:=ops.lexon_project_access(context_org,target_folder.project_id,context_user);
      ELSE
        target_access:=ops.lexon_library_access(context_org,target_folder.library_scope,
          target_folder.library_kind,target_folder.library_owner_user_id,context_user);
      END IF;
      IF target_access='none' THEN RETURN 'target_not_accessible'; END IF;
      RETURN 'move_cross_container';
    END IF;
  END IF;
  -- A move to the current folder is an idempotent no-op: it neither writes
  -- nor bumps updated_at, so retries never disturb ordering or etags.
  IF locked_document.folder_id IS DISTINCT FROM input_target_folder_id THEN
    UPDATE app.documents SET folder_id=input_target_folder_id,updated_at=clock_timestamp()
      WHERE org_id=context_org AND id=input_document_id;
  END IF;
  RETURN 'moved';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.document_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.document_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE FUNCTION ops.folder_move(
  input_org_id uuid,input_user_id uuid,
  input_project_id uuid,input_library_scope text,input_library_kind text,input_library_owner_user_id uuid,
  input_folder_id uuid,input_target_folder_id uuid
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,app,ops,pg_temp AS $$
DECLARE
  context_org uuid; context_user uuid;
  moving_folder app.folders%ROWTYPE;
  target_folder app.folders%ROWTYPE;
  container_access text;
  target_access text;
  target_depth integer := 0;
  subtree_height integer := 1;
  chain_has_cycle boolean := false;
  lock_row record;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL OR input_folder_id IS NULL
    OR context_org IS DISTINCT FROM input_org_id OR context_user IS DISTINCT FROM input_user_id
    OR NOT ops.lexon_org_member(input_org_id,input_user_id) THEN
    RETURN 'not_found';
  END IF;
  IF NOT (
    (input_project_id IS NOT NULL AND input_library_scope IS NULL
      AND input_library_kind IS NULL AND input_library_owner_user_id IS NULL)
    OR (input_project_id IS NULL AND input_library_scope IN ('personal','firm')
      AND input_library_kind IN ('files','templates')
      AND ((input_library_scope='personal' AND input_library_owner_user_id IS NOT NULL)
        OR (input_library_scope='firm' AND input_library_owner_user_id IS NULL)))) THEN
    RETURN 'not_found';
  END IF;
  IF input_project_id IS NOT NULL THEN
    container_access:=ops.lexon_project_access(context_org,input_project_id,context_user);
    IF container_access='none' THEN RETURN 'not_found'; END IF;
    IF container_access NOT IN ('owner','editor') THEN RETURN 'forbidden'; END IF;
  ELSE
    container_access:=ops.lexon_library_access(context_org,input_library_scope,input_library_kind,
      input_library_owner_user_id,context_user);
    IF container_access='none' THEN RETURN 'not_found'; END IF;
    IF container_access<>'owner' THEN RETURN 'forbidden'; END IF;
  END IF;
  IF input_target_folder_id IS NOT NULL AND input_target_folder_id=input_folder_id THEN
    RETURN 'move_cycle';
  END IF;
  SELECT * INTO moving_folder FROM app.folders
    WHERE org_id=context_org AND id=input_folder_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF moving_folder.project_id IS DISTINCT FROM input_project_id
    OR moving_folder.library_scope IS DISTINCT FROM input_library_scope
    OR moving_folder.library_kind IS DISTINCT FROM input_library_kind
    OR moving_folder.library_owner_user_id IS DISTINCT FROM input_library_owner_user_id THEN
    RETURN 'not_found';
  END IF;
  -- Lock phase (spec must-fix-2): the target ancestor chain plus the moved
  -- subtree, acquired ancestors-before-descendants ordered by depth then id
  -- in one deterministic loop. Because moving a folder requires its own row
  -- lock, holding the moving-folder lock freezes entry into the subtree
  -- (every descendant path passes through it) and holding the target lock
  -- freezes the target's chain, so validation below reads a stable shape.
  FOR lock_row IN (
    WITH RECURSIVE
    chain(id,parent_id,steps) AS (
      SELECT f.id,f.parent_id,1 FROM app.folders f
        WHERE f.org_id=context_org AND f.id=input_target_folder_id
      UNION ALL
      SELECT f.id,f.parent_id,c.steps+1 FROM app.folders f
        JOIN chain c ON f.id=c.parent_id AND f.org_id=context_org
        WHERE c.steps<11
    ),
    rise(id,parent_id,steps) AS (
      SELECT f.id,f.parent_id,1 FROM app.folders f
        WHERE f.org_id=context_org AND f.id=input_folder_id
      UNION ALL
      SELECT f.id,f.parent_id,r.steps+1 FROM app.folders f
        JOIN rise r ON f.id=r.parent_id AND f.org_id=context_org
        WHERE r.steps<11
    ),
    subtree(id,rel) AS (
      SELECT f.id,1 FROM app.folders f
        WHERE f.org_id=context_org AND f.id=input_folder_id
      UNION ALL
      SELECT f.id,s.rel+1 FROM app.folders f
        JOIN subtree s ON f.parent_id=s.id AND f.org_id=context_org
        WHERE s.rel<10
    ),
    lockset(id,depth) AS (
      SELECT c.id,COALESCE((SELECT max(chain.steps) FROM chain),0)-c.steps+1 FROM chain c
      UNION
      SELECT s.id,COALESCE((SELECT max(rise.steps) FROM rise),1)+s.rel-1 FROM subtree s
    )
    SELECT l.id FROM lockset l ORDER BY l.depth,l.id
  ) LOOP
    PERFORM 1 FROM app.folders f
      WHERE f.org_id=context_org AND f.id=lock_row.id FOR UPDATE;
  END LOOP;
  -- Revalidation under lock: rows missing now were deleted concurrently.
  SELECT * INTO moving_folder FROM app.folders
    WHERE org_id=context_org AND id=input_folder_id;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF input_target_folder_id IS NOT NULL THEN
    SELECT * INTO target_folder FROM app.folders
      WHERE org_id=context_org AND id=input_target_folder_id;
    IF NOT FOUND THEN RETURN 'target_not_accessible'; END IF;
    IF target_folder.project_id IS DISTINCT FROM input_project_id
      OR target_folder.library_scope IS DISTINCT FROM input_library_scope
      OR target_folder.library_kind IS DISTINCT FROM input_library_kind
      OR target_folder.library_owner_user_id IS DISTINCT FROM input_library_owner_user_id THEN
      IF target_folder.project_id IS NOT NULL THEN
        target_access:=ops.lexon_project_access(context_org,target_folder.project_id,context_user);
      ELSE
        target_access:=ops.lexon_library_access(context_org,target_folder.library_scope,
          target_folder.library_kind,target_folder.library_owner_user_id,context_user);
      END IF;
      IF target_access='none' THEN RETURN 'target_not_accessible'; END IF;
      RETURN 'move_cross_container';
    END IF;
    -- Cycle check: a bounded walk-up from the target (cap 10 makes this
    -- O(10)); the moving folder anywhere on the target's ancestor chain means
    -- the target sits inside the moved subtree.
    WITH RECURSIVE walk(id,parent_id,steps) AS (
      SELECT f.id,f.parent_id,1 FROM app.folders f
        WHERE f.org_id=context_org AND f.id=input_target_folder_id
      UNION ALL
      SELECT f.id,f.parent_id,w.steps+1 FROM app.folders f
        JOIN walk w ON f.id=w.parent_id AND f.org_id=context_org
        WHERE w.steps<11
    )
    SELECT COALESCE(max(w.steps),0),COALESCE(bool_or(w.id=input_folder_id),false)
      INTO target_depth,chain_has_cycle FROM walk w;
    IF chain_has_cycle THEN RETURN 'move_cycle'; END IF;
  END IF;
  -- Depth validation of the moved subtree: deepest descendant after the move
  -- is target depth + 1 (new depth of the folder) + subtree height - 1. The
  -- height computation mirrors the write-time trigger exactly so the definer
  -- refuses before the structural backstop ever has to fire. A null target
  -- means depth zero, and a valid existing tree can never violate the cap at
  -- the container root.
  WITH RECURSIVE descendants(id,rel) AS (
    SELECT f.id,1 FROM app.folders f
      WHERE f.org_id=context_org AND f.parent_id=input_folder_id
    UNION ALL
    SELECT f.id,d.rel+1 FROM app.folders f
      JOIN descendants d ON f.parent_id=d.id AND f.org_id=context_org
      WHERE d.rel<10
  )
  SELECT COALESCE(max(rel)+1,1) INTO subtree_height FROM descendants;
  IF target_depth+1+subtree_height-1>10 THEN
    RETURN 'folder_depth_exceeded';
  END IF;
  IF moving_folder.parent_id IS DISTINCT FROM input_target_folder_id THEN
    UPDATE app.folders SET parent_id=input_target_folder_id,updated_at=clock_timestamp()
      WHERE org_id=context_org AND id=input_folder_id;
  END IF;
  RETURN 'moved';
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ops.folder_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid) FROM PUBLIC,lexon_auth,lexon_migrator;
GRANT EXECUTE ON FUNCTION ops.folder_move(uuid,uuid,uuid,text,text,uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
ALTER FUNCTION auth.lexon_validate_audit(jsonb) RENAME TO lexon_validate_audit_pre_0076;
--> statement-breakpoint
CREATE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
BEGIN
  IF event->>'type' NOT IN ('folder.created.v1','folder.renamed.v1','folder.moved.v1','document.moved.v1') THEN
    PERFORM auth.lexon_validate_audit_pre_0076(event);
    RETURN;
  END IF;

  -- Common envelope validation mirrored from the predecessor validator. The
  -- dispatcher cannot reuse that function for the intercepted types because
  -- its CASE either rejects the then-unknown move types or predates the
  -- folder fact shapes.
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
    WHEN 'folder.renamed.v1' THEN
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
    WHEN 'folder.moved.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','folderId','targetFolderId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata ? 'targetFolderId'
        AND jsonb_typeof(metadata->'folderId')='string'
        AND metadata->>'folderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (jsonb_typeof(metadata->'targetFolderId')='null'
          OR (jsonb_typeof(metadata->'targetFolderId')='string'
            AND metadata->>'targetFolderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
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
    WHEN 'document.moved.v1' THEN
      allowed_metadata := ARRAY['projectId','libraryScope','libraryKind','libraryOwnerUserId','documentId','targetFolderId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata ? 'targetFolderId'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (jsonb_typeof(metadata->'targetFolderId')='null'
          OR (jsonb_typeof(metadata->'targetFolderId')='string'
            AND metadata->>'targetFolderId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'))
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

