-- F10 spec S3: workflows and workflow shares. Both tables are tenant-keyed and
-- fail-closed under ENABLE+FORCE RLS. Built-in workflows never occupy rows —
-- they are frozen catalog constants in shared code. Org-scoped rows are valid
-- only in team organizations (enforced in the write policies, not merely the
-- app, so even a service bug cannot write them into personal workspaces).
-- Personal-scope rows are constrained to private visibility: personal
-- workflows share with specific members only, never org-wide.
CREATE TABLE app.workflows (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('organization','personal')),
  visibility text NOT NULL CHECK (visibility IN ('private','organization')),
  created_by uuid NOT NULL,
  slug text NOT NULL,
  title text NOT NULL,
  description text,
  instructions text NOT NULL,
  practice_area text,
  jurisdictions jsonb,
  language text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT workflows_personal_private CHECK (
    scope='organization' OR visibility='private'
  ),
  CONSTRAINT workflows_title_shape CHECK (
    char_length(title) BETWEEN 1 AND 120
    AND title=btrim(title)
    AND position(E'\r' IN title)=0
    AND title !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT workflows_description_shape CHECK (
    description IS NULL
    OR (char_length(description)<=500
      AND description=btrim(description)
      AND position(E'\r' IN description)=0
      AND description !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]')
  ),
  -- The byte ceiling keeps every writable workflow inside the 16 KiB provider
  -- budget with fence/header headroom: mid-procedure truncation is then
  -- structurally impossible (spec S3).
  CONSTRAINT workflows_instructions_shape CHECK (
    char_length(instructions) BETWEEN 1 AND 16000
    AND octet_length(instructions)<=15000
    AND instructions=btrim(instructions)
    AND position(E'\r' IN instructions)=0
    AND instructions !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT workflows_slug_shape CHECK (
    char_length(slug) BETWEEN 1 AND 80
    AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ),
  CONSTRAINT workflows_practice_area_shape CHECK (
    practice_area IS NULL OR char_length(practice_area) BETWEEN 1 AND 80
  ),
  CONSTRAINT workflows_language_shape CHECK (
    language IS NULL OR char_length(language) BETWEEN 1 AND 40
  ),
  CONSTRAINT workflows_jurisdictions_shape CHECK (
    jurisdictions IS NULL
    OR (jsonb_typeof(jurisdictions)='array' AND jsonb_array_length(jurisdictions)<=10)
  )
);
-- Slug uniqueness partitions per spec S6: personal slugs are unique per
-- creator, organization slugs per organization scope.
CREATE UNIQUE INDEX workflows_personal_slug_key ON app.workflows(org_id,created_by,slug)
  WHERE scope='personal';
CREATE UNIQUE INDEX workflows_organization_slug_key ON app.workflows(org_id,slug)
  WHERE scope='organization';
CREATE INDEX workflows_org_updated ON app.workflows(org_id,updated_at DESC);
ALTER TABLE app.workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.workflows FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE app.workflow_shares (
  org_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','editor','owner')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,workflow_id,user_id),
  CONSTRAINT workflow_shares_workflow_fk FOREIGN KEY (org_id,workflow_id)
    REFERENCES app.workflows(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.workflow_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.workflow_shares FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Access definer mirroring ops.lexon_project_access (0043): claims-bound,
-- org-membership-gated, level-only output. Resolution order: creator is owner;
-- org owner/admin management override applies to organization-scope rows only
-- (never personal — the strict-privacy boundary); explicit share grants beat
-- org-wide visibility, which is the weakest read tier.
CREATE FUNCTION ops.lexon_workflow_access(input_org_id uuid, input_workflow_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_scope text; row_visibility text; row_creator uuid; share_role text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_workflow_id IS NULL THEN RETURN 'none'; END IF;
  IF NOT ops.lexon_org_member(input_org_id,input_user_id) THEN RETURN 'none'; END IF;
  SELECT w.scope,w.visibility,w.created_by INTO row_scope,row_visibility,row_creator
    FROM app.workflows w
    WHERE w.org_id=input_org_id AND w.id=input_workflow_id;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF row_creator=input_user_id THEN RETURN 'owner'; END IF;
  IF row_scope='organization'
    AND ops.lexon_org_owner_admin(input_org_id,input_user_id) THEN RETURN 'owner'; END IF;
  SELECT s.role INTO share_role FROM app.workflow_shares s
    WHERE s.org_id=input_org_id AND s.workflow_id=input_workflow_id
      AND s.user_id=input_user_id;
  IF FOUND THEN RETURN share_role; END IF;
  IF row_visibility='organization' THEN RETURN 'viewer'; END IF;
  RETURN 'none';
END $$;
REVOKE ALL ON FUNCTION ops.lexon_workflow_access(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_workflow_access(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE POLICY workflows_access_select ON app.workflows FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
-- Insert: creator self-claims the row; org scope requires a team organization.
CREATE POLICY workflows_write_insert ON app.workflows FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND created_by=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
    AND (scope='personal'
      OR EXISTS (SELECT 1 FROM auth.organization o
        WHERE o.id=org_id AND o.kind='team')));
CREATE POLICY workflows_write_update ON app.workflows FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY workflows_write_delete ON app.workflows FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY workflows_internal ON app.workflows FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Shares: readable when the caller can read the workflow at all or the share
-- is about the caller; writable only by workflow owners. The share target
-- must be a member of the same organization — cross-tenant sharing is
-- rejected structurally.
CREATE POLICY workflow_shares_access_select ON app.workflow_shares FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
    AND (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_workflow_access(org_id,workflow_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none'));
CREATE POLICY workflow_shares_write_insert ON app.workflow_shares FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,workflow_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY workflow_shares_write_update ON app.workflow_shares FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,workflow_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,workflow_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY workflow_shares_write_delete ON app.workflow_shares FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_workflow_access(org_id,workflow_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY workflow_shares_internal ON app.workflow_shares FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.workflows,app.workflow_shares TO lexon_app;
REVOKE TRUNCATE ON app.workflows,app.workflow_shares FROM lexon_app,lexon_auth,PUBLIC;
