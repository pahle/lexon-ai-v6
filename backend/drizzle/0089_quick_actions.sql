-- F10 spec S3: quick actions and applied-workflow persistence.
-- quick_actions.workflow_id carries either a built-in catalog UUID or a custom
-- workflow UUID and therefore has NO foreign key: built-ins are not rows, and
-- dangling bindings after workflow deletion are an explicit design consequence
-- the read path silently filters (spec S1/S5). Rows are strictly owner-private
-- — organization owners/admins receive no escape, mirroring personal memory.
CREATE TABLE app.quick_actions (
  org_id uuid NOT NULL,
  user_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  workflow_id uuid NOT NULL,
  name text NOT NULL,
  prompt text,
  requires_document boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,user_id,id),
  CONSTRAINT quick_actions_name_shape CHECK (
    char_length(name) BETWEEN 1 AND 80
    AND name=btrim(name)
    AND position(E'\r' IN name)=0
    AND name !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'
  ),
  CONSTRAINT quick_actions_prompt_shape CHECK (
    prompt IS NULL
    OR (char_length(prompt)<=2000
      AND position(E'\r' IN prompt)=0
      AND prompt !~ '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]')
  )
);
CREATE INDEX quick_actions_user_order ON app.quick_actions(org_id,user_id,sort_order,id);
ALTER TABLE app.quick_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.quick_actions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quick_actions_access_select ON app.quick_actions FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY quick_actions_write_insert ON app.quick_actions FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
    AND ops.lexon_org_member(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid));
CREATE POLICY quick_actions_write_update ON app.quick_actions FOR UPDATE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY quick_actions_write_delete ON app.quick_actions FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
CREATE POLICY quick_actions_internal ON app.quick_actions FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Applied-workflow persistence (spec S3/§6): the message_search_activity
-- template (0084) adapted. workflow_title/scope are denormalized snapshots so
-- reloads render the indicator even after the workflow is deleted; workflow_id
-- may be a built-in catalog UUID (no FK). operation_id is null for explicit
-- composer attachment, which never passes through a tool operation.
-- Dedupe is structural: one row per (message, workflow, source).
CREATE TABLE app.message_workflow_applications (
  org_id uuid NOT NULL,
  message_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  workflow_title text NOT NULL,
  workflow_scope text NOT NULL CHECK (workflow_scope IN ('built_in','organization','personal')),
  source text NOT NULL CHECK (source IN ('attached','tool')),
  operation_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,message_id,workflow_id,source),
  CONSTRAINT message_workflow_applications_message_fk
    FOREIGN KEY (org_id,message_id) REFERENCES app.chat_messages(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.message_workflow_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_workflow_applications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Read access inherits the chat fence transitively: the EXISTS subquery runs
-- as the invoker, so chat_messages/chats RLS decides visibility (0084 shape).
CREATE POLICY message_workflow_applications_select ON app.message_workflow_applications FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_workflow_applications.org_id AND m.id=message_workflow_applications.message_id));
-- Writes are engine-internal: the ai-fence pattern requires the session user
-- to be the chat/run owner; the executor writes inside the owner-bound run
-- transaction, never through user-facing requests.
CREATE POLICY message_workflow_applications_insert ON app.message_workflow_applications FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_workflow_applications.org_id AND m.id=message_workflow_applications.message_id
        AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND c.deleted_at IS NULL));
CREATE POLICY message_workflow_applications_internal ON app.message_workflow_applications FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT,UPDATE,DELETE ON app.quick_actions TO lexon_app;
GRANT SELECT,INSERT ON app.message_workflow_applications TO lexon_app;
REVOKE TRUNCATE ON app.quick_actions,app.message_workflow_applications FROM lexon_app,lexon_auth,PUBLIC;
