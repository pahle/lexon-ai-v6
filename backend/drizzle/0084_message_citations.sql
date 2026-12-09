-- F8 citation persistence (spec S5). Assistant-message citations are durable
-- verification receipts: the server verifies once at write time, stores the
-- tier/status and anchor snapshot, and read paths never re-verify. Rows share
-- the audience of their parent chat message. Citations intentionally do not
-- foreign-key to document_chunks: hallucinated or missing chunk references
-- must persist as unverified receipts, so document cleanup cannot be modeled
-- as a plain referential cascade without violating fail-closed persistence.
ALTER TABLE app.chat_messages ADD CONSTRAINT chat_messages_org_id_id_key UNIQUE (org_id,id);
--> statement-breakpoint
CREATE TABLE app.message_citations (
  org_id uuid NOT NULL,
  message_id uuid NOT NULL,
  citation_seq integer NOT NULL CHECK (citation_seq > 0),
  document_version_id uuid NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  quote text NOT NULL CHECK (char_length(quote) <= 240),
  char_offset integer NOT NULL CHECK (char_offset >= 0),
  status text NOT NULL CHECK (status IN ('verified','unverified')),
  tier integer CHECK (tier IN (1,2,3,4)),
  ocr_low_confidence boolean NOT NULL,
  anchor jsonb,
  document_id uuid,
  project_id uuid,
  document_title text,
  verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,message_id,citation_seq),
  CONSTRAINT message_citations_message_fk
    FOREIGN KEY (org_id,message_id) REFERENCES app.chat_messages(org_id,id) ON DELETE CASCADE,
  CONSTRAINT message_citations_status_tier_check CHECK (
    (status='verified' AND tier IS NOT NULL)
    OR (status='unverified' AND tier IS NULL)
  )
);
CREATE INDEX message_citations_chunk_lookup
  ON app.message_citations(org_id,document_version_id,chunk_index);
ALTER TABLE app.message_citations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_citations FORCE ROW LEVEL SECURITY;
CREATE POLICY message_citation_access_select ON app.message_citations FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_citations.org_id AND m.id=message_citations.message_id));
CREATE POLICY owner_message_citation_insert ON app.message_citations FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_citations.org_id AND m.id=message_citations.message_id
        AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND c.deleted_at IS NULL));
CREATE POLICY message_citation_trigger_internal ON app.message_citations FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.message_citations TO lexon_app;
--> statement-breakpoint
CREATE TABLE app.message_search_activity (
  org_id uuid NOT NULL,
  message_id uuid NOT NULL,
  activity_seq integer NOT NULL CHECK (activity_seq > 0),
  operation_id uuid NOT NULL,
  scope_label text NOT NULL CHECK (scope_label IN ('all_accessible','matter','personal_library','firm_library','document')),
  match_count integer NOT NULL CHECK (match_count >= 0),
  coverage jsonb,
  arm_stats jsonb NOT NULL,
  error_category text CHECK (error_category IN ('invalid_input','timeout','unavailable')),
  query_text text CHECK (query_text IS NULL OR (char_length(query_text) BETWEEN 1 AND 1000)),
  interpretation jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (org_id,message_id,activity_seq),
  CONSTRAINT message_search_activity_message_fk
    FOREIGN KEY (org_id,message_id) REFERENCES app.chat_messages(org_id,id) ON DELETE CASCADE
);
ALTER TABLE app.message_search_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_search_activity FORCE ROW LEVEL SECURITY;
CREATE POLICY message_search_activity_access_select ON app.message_search_activity FOR SELECT TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_search_activity.org_id AND m.id=message_search_activity.message_id));
CREATE POLICY owner_message_search_activity_insert ON app.message_search_activity FOR INSERT TO lexon_app
  WITH CHECK (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM app.chat_messages m JOIN app.chats c
      ON c.org_id=m.org_id AND c.id=m.chat_id
      WHERE m.org_id=message_search_activity.org_id AND m.id=message_search_activity.message_id
        AND c.owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
        AND c.deleted_at IS NULL));
CREATE POLICY message_search_activity_trigger_internal ON app.message_search_activity FOR ALL TO lexon_migrator
  USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON app.message_search_activity TO lexon_app;
