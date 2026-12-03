-- PR #141 review: the chat tree poll (a hot path) joins
-- app.chat_mutation_requests on (org_id,chat_id,assistant_message_id) to
-- expose the mutation requestId, but the table's PK is
-- (org_id,owner_user_id,mutation_kind,request_id) — no index and no
-- uniqueness on the join columns. Any duplicate row would duplicate tree
-- rows, so the migration proves none exist before enforcing uniqueness; a
-- duplicate means corrupt data the index cannot represent and must stop the
-- migration loudly.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM app.chat_mutation_requests
    GROUP BY org_id,chat_id,assistant_message_id
    HAVING count(*) > 1 LIMIT 1
  ) THEN
    RAISE EXCEPTION 'chat_mutation_requests holds duplicate assistant_message_id rows; resolve the duplication before the unique index can be created';
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX chat_mutation_requests_assistant_unique
  ON app.chat_mutation_requests (org_id,chat_id,assistant_message_id);
