-- F13 STOP (d): review-bound chats are readable through the same central
-- tabular review access oracle as the grid/SSE/export surfaces. This widens
-- read only. Mutation ownership remains unchanged, so a reader can never
-- send/edit/delete inside another actor's run-owned chat.
DROP POLICY chats_access_select ON app.chats;
--> statement-breakpoint
CREATE POLICY chats_access_select ON app.chats FOR SELECT TO lexon_app
USING (
  org_id = NULLIF(current_setting('app.org_id',true),'')::uuid
  AND deleted_at IS NULL
  AND ops.lexon_org_member(org_id, NULLIF(current_setting('app.user_id',true),'')::uuid)
  AND ( (project_id IS NULL AND (
           owner_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
           OR EXISTS (SELECT 1 FROM app.chat_shares s
                WHERE s.org_id=chats.org_id AND s.chat_id=chats.id
                  AND s.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
           OR EXISTS (SELECT 1 FROM app.tabular_review_chats review_chat
                WHERE review_chat.org_id=chats.org_id AND review_chat.chat_id=chats.id
                  AND ops.lexon_tabular_review_access(review_chat.org_id,review_chat.review_id,
                    NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')))
     OR (project_id IS NOT NULL
          AND ops.lexon_project_access(org_id, project_id,
               NULLIF(current_setting('app.user_id',true),'')::uuid) <> 'none')
     OR EXISTS (SELECT 1 FROM app.tabular_review_chats review_chat
          WHERE review_chat.org_id=chats.org_id AND review_chat.chat_id=chats.id
            AND ops.lexon_tabular_review_access(review_chat.org_id,review_chat.review_id,
              NULLIF(current_setting('app.user_id',true),'')::uuid)<>'none')));
--> statement-breakpoint
