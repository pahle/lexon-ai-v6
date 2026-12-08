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
CREATE OR REPLACE FUNCTION auth.lexon_validate_audit(event jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, auth, pg_temp AS $$
DECLARE
  field text;
  metadata jsonb := event->'metadata';
  allowed_metadata text[];
  valid boolean := false;
  correlated boolean;
BEGIN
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
  correlated := CASE WHEN event ? 'subjectUserId' THEN
    NOT (metadata ? 'subjectHmac' OR metadata ? 'keyId')
  ELSE
    jsonb_typeof(metadata->'subjectHmac') = 'string' AND metadata->>'subjectHmac' ~ '^[a-f0-9]{64}$'
    AND jsonb_typeof(metadata->'keyId') = 'string' AND metadata->>'keyId' ~ '^[a-z0-9_-]{1,32}$'
  END;
  CASE event->>'type'
    WHEN 'identity.sign_in_failed.v1' THEN
      allowed_metadata := ARRAY['reason','subjectHmac','keyId'];
      valid := event->>'outcome' = 'failure' AND correlated
        AND metadata->>'reason' IN ('invalid_credentials','disabled','invalid_factor','rate_limited');
    WHEN 'identity.security_changed.v1' THEN
      allowed_metadata := ARRAY['action'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['subjectUserId','actorUserId','sessionId']
        AND metadata->>'action' IN ('enrollment_started','disabled','recovery_regenerated','mfa_verified','reauthenticated');
    WHEN 'identity.account_changed.v1' THEN
      allowed_metadata := ARRAY['action'];
      valid := event->>'outcome' = 'success' AND event ? 'subjectUserId'
        AND metadata->>'action' IN ('password_changed','password_reset','email_change_requested','email_changed','sessions_revoked','signed_out');
    WHEN 'identity.sign_in_succeeded.v1' THEN
      allowed_metadata := ARRAY['channel'];
      valid := event->>'outcome' = 'success' AND event ? 'subjectUserId'
        AND metadata->>'channel' IN ('cookie','bearer');
    WHEN 'platform.admin_activated.v1' THEN
      allowed_metadata:=ARRAY['additional'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId','sessionId'] AND jsonb_typeof(metadata->'additional')='boolean';
    WHEN 'platform.provisioning_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','orgId','invitationId'] AND metadata->>'action' IN ('created','resent','owner_replaced','cancelled');
    WHEN 'platform.user_disabled_changed.v1' THEN
      allowed_metadata:=ARRAY['disabled'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'] AND jsonb_typeof(metadata->'disabled')='boolean';
    WHEN 'identity.session_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId','sessionId'] AND metadata->>'action' IN ('bearer_issued','revoked');
    WHEN 'organization.member_departed.v1' THEN
      allowed_metadata:=ARRAY['reason'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId'] AND metadata->>'reason' IN ('leave','remove');
    WHEN 'organization.member_role_changed.v1' THEN
      allowed_metadata:=ARRAY['previousRole','role'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId'] AND metadata->>'previousRole' IN ('member','admin','owner') AND metadata->>'role' IN ('member','admin','owner');
    WHEN 'organization.invitation_changed.v1' THEN
      allowed_metadata:=ARRAY['action'];
      valid:=event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','invitationId']
        AND metadata->>'action' IN ('created','resent','cancelled','declined','accepted','expired_replaced');
    WHEN 'organization.settings_changed.v1' THEN
      allowed_metadata := ARRAY['fields'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'fields')='array' AND jsonb_array_length(metadata->'fields') BETWEEN 1 AND 3
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(metadata->'fields') AS entries(value) WHERE entries.value NOT IN ('"name"'::jsonb,'"slug"'::jsonb,'"require2fa"'::jsonb))
        AND (SELECT count(DISTINCT entries.value) FROM jsonb_array_elements(metadata->'fields') AS entries(value))=jsonb_array_length(metadata->'fields');
    WHEN 'organization.created.v1' THEN
      allowed_metadata := ARRAY['kind','source'];
      valid := event->>'outcome' = 'success' AND event ?& ARRAY['orgId','actorUserId']
        AND metadata->>'kind' IN ('personal','team') AND metadata->>'source' IN ('user','platform');
    WHEN 'platform.admin_setup_invoked.v1' THEN
      allowed_metadata := ARRAY['additional','status','subjectHmac','keyId'];
      valid := correlated AND jsonb_typeof(metadata->'additional') = 'boolean'
        AND ((metadata->>'status' IN ('created','pending') AND event->>'outcome' = 'success')
          OR (metadata->>'status' = 'refused' AND event->>'outcome' = 'refused'));
    WHEN 'platform.user_sessions_revoked.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'];
    WHEN 'platform.verification_email_resent.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId'];
    WHEN 'platform.organization_members_viewed.v1' THEN
      allowed_metadata := ARRAY['page'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','orgId']
        AND jsonb_typeof(metadata->'page')='number' AND metadata->>'page' ~ '^[1-9][0-9]{0,8}$';
    WHEN 'platform.account_invitation_created.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_resent.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_cancelled.v1' THEN
      allowed_metadata := ARRAY[]::text[];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','invitationId'];
    WHEN 'platform.account_invitation_accepted.v1' THEN
      allowed_metadata := ARRAY['invitationId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['actorUserId','subjectUserId']
        AND event->>'actorUserId' = event->>'subjectUserId'
        AND jsonb_typeof(metadata->'invitationId')='string'
        AND metadata->>'invitationId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.created.v1' THEN
      allowed_metadata := ARRAY['projectId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.settings_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','fields'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'fields')='array' AND jsonb_array_length(metadata->'fields') BETWEEN 1 AND 3
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(metadata->'fields') AS entries(value) WHERE entries.value NOT IN ('"name"'::jsonb,'"matterNumber"'::jsonb,'"practiceArea"'::jsonb))
        AND (SELECT count(DISTINCT entries.value) FROM jsonb_array_elements(metadata->'fields') AS entries(value))=jsonb_array_length(metadata->'fields');
    WHEN 'project.instructions_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','action'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'action' IN ('set','cleared');
    WHEN 'project.member_added.v1' THEN
      allowed_metadata := ARRAY['projectId','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'role' IN ('viewer','editor');
    WHEN 'project.member_role_changed.v1' THEN
      allowed_metadata := ARRAY['projectId','previousRole','role'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'previousRole' IN ('viewer','editor') AND metadata->>'role' IN ('viewer','editor');
    WHEN 'project.member_removed.v1' THEN
      allowed_metadata := ARRAY['projectId','reason'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId','memberId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (NOT (metadata ? 'reason') OR metadata->>'reason'='deny');
    WHEN 'project.deny_added.v1' THEN
      allowed_metadata := ARRAY['projectId','setByUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'setByUserId')='string'
        AND metadata->>'setByUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.deny_lifted.v1' THEN
      allowed_metadata := ARRAY['projectId','setByUserId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'setByUserId')='string'
        AND metadata->>'setByUserId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

    WHEN 'chat.shared.v1' THEN
      allowed_metadata := ARRAY['chatId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'chatId')='string'
        AND metadata->>'chatId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'chat.share_revoked.v1' THEN
      allowed_metadata := ARRAY['chatId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','subjectUserId']
        AND jsonb_typeof(metadata->'chatId')='string'
        AND metadata->>'chatId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'project.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','chatCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'chatCount')='number';
    WHEN 'document.uploaded.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','versionNumber','sizeBytes'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number'
        AND jsonb_typeof(metadata->'sizeBytes')='number';
    WHEN 'document.upload_refused.v1' THEN
      allowed_metadata := ARRAY['projectId','reason'];
      valid := event->>'outcome'='refused' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.blocked.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.processing_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('unsupported_type','file_too_large','batch_too_large','too_many_files','size_mismatch','magic_mismatch','checksum_mismatch','scan_unavailable','malware_detected','invalid_pdf','invalid_docx','password_protected','archive_limits','xml_forbidden','page_limit','parser_timeout','parser_memory','processing_unavailable','image_decode_failed','conversion_failed');
    WHEN 'document.version_created.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','versionNumber'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionNumber')='number';
    WHEN 'document.renamed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.downloaded.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.viewed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId','sessionId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.deleted.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','versionCount'];
      valid := event->>'outcome'='success' AND event ?& ARRAY['orgId','actorUserId']
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'versionCount')='number';
    WHEN 'document.ocr_completed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','pagesDone','pagesTotal','lowConfidencePages'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'pagesDone')='number'
        AND jsonb_typeof(metadata->'pagesTotal')='number'
        AND jsonb_typeof(metadata->'lowConfidencePages')='number';
    WHEN 'document.ocr_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('source_missing','artifact_missing','artifact_store_failed','invalid_args','spawn_failed','no_envelope','envelope_malformed','timeout','driver_failed','encrypted_pdf','fillable_form','input_invalid_pdf','page_out_of_range','hocr_missing','ocrmypdf_failed','ocrmypdf_spawn_failed','output_missing','ocr_failed');
    WHEN 'document.ocr_limit_reached.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','pagesTotal','pagesOverLimit'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'pagesTotal')='number'
        AND jsonb_typeof(metadata->'pagesOverLimit')='number';
    WHEN 'document.preview_failed.v1' THEN
      allowed_metadata := ARRAY['projectId','documentId','documentVersionId','reason'];
      valid := event->>'outcome'='failure'
        AND jsonb_typeof(metadata->'projectId')='string'
        AND metadata->>'projectId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentId')='string'
        AND metadata->>'documentId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND jsonb_typeof(metadata->'documentVersionId')='string'
        AND metadata->>'documentVersionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND metadata->>'reason' IN ('conversion_failed','conversion_timeout','conversion_unavailable','source_missing');
    WHEN 'document.dek_created.v1' THEN
      allowed_metadata := ARRAY['dekId'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'dekId')='string'
        AND metadata->>'dekId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
    WHEN 'document.kek_rewrapped.v1' THEN
      allowed_metadata := ARRAY['dekId'];
      valid := event->>'outcome'='success'
        AND jsonb_typeof(metadata->'dekId')='string'
        AND metadata->>'dekId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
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
