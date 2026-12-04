-- F7 task 6: the document queue is a first-class outbox routing target. The
-- 0015 check predates F7 and admits only the AI queues; the TypeScript
-- JobQueue union has carried 'document' since task 2, so the constraint is
-- widened to match — the upload-completion transaction cannot enqueue
-- document.process.v1 otherwise (SQLSTATE 23514).
ALTER TABLE ops.outbox DROP CONSTRAINT IF EXISTS outbox_queue_name_check;
--> statement-breakpoint
ALTER TABLE ops.outbox ADD CONSTRAINT outbox_queue_name_check
  CHECK (queue_name IS NULL OR queue_name IN ('ai-interactive','ai-batch','document'));
