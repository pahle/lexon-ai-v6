-- F14 implementation-discovered constraint: an expired lease must be
-- acquirable by any editor/owner, not only by its original holder or an
-- owner. The row remains invisible across tenant/container boundaries; the
-- expiry predicate is part of the delete policy itself.
DROP POLICY document_editor_locks_delete ON app.document_editor_locks;
CREATE POLICY document_editor_locks_delete ON app.document_editor_locks FOR DELETE TO lexon_app
  USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid
    AND (holder_user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      OR ops.lexon_document_access(org_id,document_id,
        NULLIF(current_setting('app.user_id',true),'')::uuid)='owner'
      OR ops.lexon_org_owner_admin(org_id,NULLIF(current_setting('app.user_id',true),'')::uuid)
      OR (expires_at<=clock_timestamp()
        AND ops.lexon_document_access(org_id,document_id,
          NULLIF(current_setting('app.user_id',true),'')::uuid) IN ('owner','editor'))));
