CREATE TABLE app.message_subagent_activity (
  org_id uuid NOT NULL,
  message_id uuid NOT NULL,
  activity_seq integer NOT NULL CHECK (activity_seq > 0),
  delegation_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  child_run_id uuid,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  effort text NOT NULL CHECK (effort IN ('quick','standard','deep')),
  model text CHECK (model IS NULL OR octet_length(model) BETWEEN 1 AND 160),
  status text NOT NULL CHECK (status IN ('queued','running','completed','incomplete','failed','cancelled','refused')),
  step_count integer NOT NULL DEFAULT 0 CHECK (step_count>=0),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms>=0),
  task text NOT NULL CHECK (char_length(task)<=4000),
  activity jsonb NOT NULL CHECK (octet_length(activity::text)<=8192),
  brief text NOT NULL CHECK (char_length(brief)<=12000),
  document_ids jsonb CHECK (document_ids IS NULL OR (jsonb_typeof(document_ids)='array' AND jsonb_array_length(document_ids)<=32)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,message_id,activity_seq),
  CONSTRAINT message_subagent_activity_message_fk
    FOREIGN KEY (org_id,message_id) REFERENCES app.chat_messages(org_id,id) ON DELETE CASCADE,
  CONSTRAINT message_subagent_activity_delegation_fk
    FOREIGN KEY (org_id,delegation_id) REFERENCES app.ai_delegations(org_id,delegation_id) ON DELETE CASCADE,
  CONSTRAINT message_subagent_activity_child_fk
    FOREIGN KEY (org_id,child_run_id) REFERENCES app.ai_runs(org_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE app.message_subagent_activity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.message_subagent_activity FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY message_subagent_activity_access_select ON app.message_subagent_activity FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_subagent_activity.org_id AND m.id=message_subagent_activity.message_id));
--> statement-breakpoint
CREATE POLICY owner_message_subagent_activity_insert ON app.message_subagent_activity FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_subagent_activity.org_id AND m.id=message_subagent_activity.message_id
        AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND c.deleted_at IS NULL));
--> statement-breakpoint
CREATE POLICY message_subagent_activity_trigger_internal ON app.message_subagent_activity FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT ON app.message_subagent_activity TO lexon_app;
