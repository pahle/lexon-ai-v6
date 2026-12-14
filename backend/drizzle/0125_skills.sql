-- F21 spec S2: custom skills. Built-in skills never occupy rows — they are
-- frozen catalog constants in shared code. Tenant-keyed, fail-closed under
-- ENABLE+FORCE RLS, write policies enforcing scope/visibility shape at the
-- database layer (F10 precedent). Personal-scope rows are constrained to
-- private visibility: personal skills share with specific members only,
-- never org-wide. enabled_in_org is a catalog-inclusion toggle, NOT access
-- control (owner STOP (a) clarification): org-wide visibility still governs
-- reads; the AI catalog provider filters on it.
CREATE TABLE app.skills (
  org_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK (scope IN ('organization','personal')),
  visibility text NOT NULL CHECK (visibility IN ('private','organization')),
  owner_user_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  license text,
  compatibility text,
  metadata jsonb,
  body text NOT NULL,
  enabled_in_org boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,id),
  CONSTRAINT skills_personal_private CHECK (
    scope='organization' OR visibility='private'
  ),
  CONSTRAINT skills_name_shape CHECK (
    char_length(name) BETWEEN 1 AND 64
    AND name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ),
  CONSTRAINT skills_description_shape CHECK (
    char_length(description) BETWEEN 1 AND 1024
    AND position(E'\r' IN description)=0
    AND description !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT skills_license_shape CHECK (
    license IS NULL OR char_length(license) BETWEEN 1 AND 200
  ),
  CONSTRAINT skills_compatibility_shape CHECK (
    compatibility IS NULL OR char_length(compatibility) BETWEEN 1 AND 500
  ),
  CONSTRAINT skills_metadata_shape CHECK (
    metadata IS NULL OR jsonb_typeof(metadata)='object'
  ),
  CONSTRAINT skills_body_shape CHECK (
    char_length(body) BETWEEN 1 AND 24000
    AND octet_length(body)<=24000
    AND position(E'\r' IN body)=0
    AND body !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  )
);
-- Name uniqueness partitions per scope (F10 S6 precedent): personal names
-- unique per owner, organization names unique per organization. Collision
-- with a built-in slug is rejected at the service layer — built-ins are code,
-- not rows, so the database cannot enforce it.
CREATE UNIQUE INDEX skills_personal_name_key ON app.skills(org_id,owner_user_id,name)
  WHERE scope='personal';
CREATE UNIQUE INDEX skills_organization_name_key ON app.skills(org_id,name)
  WHERE scope='organization';
CREATE INDEX skills_org_updated ON app.skills(org_id,updated_at DESC);
ALTER TABLE app.skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.skills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Access definer mirroring ops.lexon_workflow_access (0088): claims-bound,
-- org-membership-gated, level-only output. Resolution order: owner_user_id is
-- owner; org owner/admin management override applies to organization-scope
-- rows only (never personal — the strict-privacy boundary); explicit share
-- grants beat org-wide visibility, which is the weakest read tier.
-- enabled_in_org does NOT gate access — it is a catalog toggle only.
CREATE FUNCTION ops.lexon_skill_access(input_org_id uuid, input_skill_id uuid, input_user_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,app,auth,pg_temp AS $$
DECLARE context_org uuid; context_user uuid;
  row_scope text; row_visibility text; row_owner uuid; share_role text;
BEGIN
  context_org:=NULLIF(current_setting('app.org_id',true),'')::uuid;
  context_user:=NULLIF(current_setting('app.user_id',true),'')::uuid;
  IF context_org IS NULL OR context_user IS NULL
    OR input_org_id IS DISTINCT FROM context_org
    OR input_user_id IS DISTINCT FROM context_user
    OR input_skill_id IS NULL THEN RETURN 'none'; END IF;
  IF NOT ops.lexon_org_member(input_org_id,input_user_id) THEN RETURN 'none'; END IF;
  SELECT s.scope,s.visibility,s.owner_user_id INTO row_scope,row_visibility,row_owner
    FROM app.skills s
    WHERE s.org_id=input_org_id AND s.id=input_skill_id;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  IF row_owner=input_user_id THEN RETURN 'owner'; END IF;
  IF row_scope='organization'
    AND ops.lexon_org_owner_admin(input_org_id,input_user_id) THEN RETURN 'owner'; END IF;
  SELECT sh.role INTO share_role FROM app.skill_shares sh
    WHERE sh.org_id=input_org_id AND sh.skill_id=input_skill_id
      AND sh.user_id=input_user_id;
  IF FOUND THEN RETURN share_role; END IF;
  IF row_scope='organization' AND row_visibility='organization' THEN RETURN 'viewer'; END IF;
  RETURN 'none';
END $$;
REVOKE ALL ON FUNCTION ops.lexon_skill_access(uuid,uuid,uuid) FROM PUBLIC,lexon_auth;
GRANT EXECUTE ON FUNCTION ops.lexon_skill_access(uuid,uuid,uuid) TO lexon_app;
--> statement-breakpoint
CREATE POLICY skills_access_select ON app.skills FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none');
-- Insert: owner self-claims the row; org scope requires a team organization.
CREATE POLICY skills_write_insert ON app.skills FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
    AND (scope='personal'
      OR EXISTS (SELECT 1 FROM auth.organization o
        WHERE o.id=org_id AND o.kind='team')));
CREATE POLICY skills_write_update ON app.skills FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'));
CREATE POLICY skills_write_delete ON app.skills FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY skills_internal ON app.skills FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Shares: within-org member grants mirroring 0088 exactly — readable when
-- the caller can read the skill at all or the share is about the caller;
-- writable only by skill owners; the share target must be a member of the
-- same organization — cross-tenant sharing is rejected structurally.
CREATE TABLE app.skill_shares (
  org_id uuid NOT NULL,
  skill_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('viewer','editor','owner')),
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,skill_id,user_id),
  CONSTRAINT skill_shares_skill_fk FOREIGN KEY (org_id,skill_id)
    REFERENCES app.skills(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.skill_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.skill_shares FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY skill_shares_access_select ON app.skill_shares FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
    AND (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_skill_access(org_id,skill_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none'));
CREATE POLICY skill_shares_write_insert ON app.skill_shares FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY skill_shares_write_update ON app.skill_shares FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner')
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
    AND ops.lexon_org_member(org_id,user_id));
CREATE POLICY skill_shares_write_delete ON app.skill_shares FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND ops.lexon_skill_access(org_id,skill_id,
      NULLIF(current_setting('app.user_id',true),'')::uuid)='owner');
CREATE POLICY skill_shares_internal ON app.skill_shares FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.skills,app.skill_shares TO lexon_app;
REVOKE TRUNCATE ON app.skills,app.skill_shares FROM lexon_app,lexon_auth,PUBLIC;
