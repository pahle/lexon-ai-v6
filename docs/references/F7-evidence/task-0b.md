# Task 0b evidence — regenerate orphan cancellation via requestId

PR #141 (branch f7-t0b-regenerate-orphan). Reviewer-accepted.

## Contract addition

Tree assistant messages expose the mutation idempotency key as `requestId`
(shared/src/chat.ts assistantMessageSchema, optional key). Server keys are
already uniform: send/edit use the user message id as their idempotency key,
regenerate stores the client-generated requestId in chat_mutation_requests —
so no data migration was needed for correctness.

## Layers

- shared contract: requestId optional on assistant messages
- tree SQL: LEFT JOIN app.chat_mutation_requests on
  (org_id, chat_id, assistant_message_id)
- service mapping: requestId onto tree payloads
- transport: regenerate abort reports the client requestId as orphan key
- runtime: parentId-or-requestId matching at all three adoption/cancel sites

## Reviewer change: unique index on the join column (migration 0052)

- backend/drizzle/0052_chat_mutation_assistant_unique.sql: DO-block duplicate
  proof (raises with offender count before index creation), then UNIQUE INDEX
  chat_mutation_requests_assistant_unique on
  (org_id, chat_id, assistant_message_id).
- backend/test/integration/chat-tree-request-id.spec.ts:
  - duplicate insert refused with 23505 (RED pre-migration)
  - EXPLAIN (ANALYZE, FORMAT JSON) of the tree query joins through the index,
    no seq scan on chat_mutation_requests (RED pre-migration)
  - project member reading the tree sees requestId null while the owner sees
    it — owner-only mutation RLS is correct because only the owner cancels
    orphans (characterization, passed pre-migration)

## RED/GREEN

- RED: regenerate abort-after-commit integration test failed pre-fix (no
  cancel issued); duplicate-refusal and EXPLAIN tests failed pre-migration.
- GREEN: full chat-runtime/chat-transport/tree-polling suites green;
  migration spec green. Gates exit 0. CI green at 9c7448b6.
