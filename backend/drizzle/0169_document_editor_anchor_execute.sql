-- F14 task 8: the revision-anchor validator is a pure CHECK-constraint helper.
-- It must be executable by the application role or every legitimate insert
-- into document_edits is rejected before the constraint can evaluate it.
GRANT EXECUTE ON FUNCTION ops.document_editor_revision_anchor_valid(jsonb) TO lexon_app;
