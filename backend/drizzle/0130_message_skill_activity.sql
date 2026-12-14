-- F21 task 4: skill tool activity receipts. Mirrors message_web_activity
-- (F11) — the wire payload is contract-owned jsonb (shared/ai-run.ts
-- SkillLoadActivityDataSchema/SkillReferenceActivityDataSchema) and the row
-- exists so reloads hydrate the same pills the stream carried. Skill names
-- and reference paths are conversation content here: permitted in this table
-- and on the owning client's stream, forbidden in observability.

CREATE TABLE app.message_skill_activity (
  org_id uuid NOT NULL,
  message_id uuid NOT NULL,
  activity_seq integer NOT NULL CHECK (activity_seq > 0),
  operation_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('skill_load','skill_reference')),
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,message_id,activity_seq),
  CONSTRAINT message_skill_activity_message_fk
    FOREIGN KEY (org_id,message_id) REFERENCES app.chat_messages(org_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE app.message_skill_activity ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.message_skill_activity FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY message_skill_activity_access_select ON app.message_skill_activity FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_skill_activity.org_id AND m.id=message_skill_activity.message_id));
--> statement-breakpoint
CREATE POLICY owner_message_skill_activity_insert ON app.message_skill_activity FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_skill_activity.org_id AND m.id=message_skill_activity.message_id
        AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND c.deleted_at IS NULL));
--> statement-breakpoint
CREATE POLICY message_skill_activity_trigger_internal ON app.message_skill_activity FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT,INSERT ON app.message_skill_activity TO lexon_app;
