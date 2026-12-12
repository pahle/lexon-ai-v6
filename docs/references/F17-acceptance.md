# F17 — Usage, quotas & audit acceptance ledger

| Gate                    | State    | Evidence                                                                                    |
| ----------------------- | -------- | ------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved | PR #288 merged as `4774a656`; spec/plan adjudicated without changes                         |
| STOP (b) prototype r26  | approved | PR #290 merged as `ac58baca`; owner adjudication approved without changes                   |
| STOP (c) backend+tests  | complete | PR #291 merged as `dc340a94`; exact head `db8531a8` fully green                             |
| STOP (d) Linux captures | approved | owner re-check passed; 114/114 baselines promoted in `382730a9`                             |
| STOP (e) final matrix   | complete | exact head `a0889110` fully green in runs `48995909024`/`48995908951`; merged as `7c92ea62` |

## Evidence log

### Integration branch opened — 2026-12-12

Branch `f17-usage-quotas-audit` opened from `origin/main` `5b96e9a95af7ab932bd1c920127454f2124a656e`.

### STOP (b) prototype r26 approved — 2026-12-12

PR #290 added prototype revision 26 with 20 F17 states and 80 planned visual
views. Local verification before review: prototype state/index governance
10/10, visual index/planned/pending/freshness tests 47/47, browser-render
smoke checks for all 20 new states without page errors, prettier clean, and
`prototype.src.html` → embedded `prototype.html` roundtrip byte-for-byte. The
owner adjudicated the load-bearing desktop-light states and approved the
revision without changes; PR #290 is now merged into the integration branch.

### STOP (c) implementation evidence — in progress, 2026-12-12

Current task branch: `f17-backend-usage-audit`; PR #291 targets `f17-usage-quotas-audit`. Evidence collected before merge:

- Backend type build and frontend typecheck pass on the implementation branch.
- Focused F17 unit evidence passes: 3 files / 12 tests covering exact quota boundaries 79/80/100/101, CSV formula and CRLF escaping, audit taxonomy application validation, exact serialized OpenRouter decimal costs, exponent/malformed-cost rejection, and generation-id mismatch rejection.
- Real migrated PostgreSQL reconciliation proof passes **3/3** in `backend/test/integration/f17-usage-reconciliation.spec.ts`: concurrent service-lane sweeps remain single-flight under a session advisory lock and atomically claim disjoint generations with bounded leases, exact decimal `0.0000000000000100` survives into `app.usage_events`, repeat sweeps are idempotent, metadata-fetch failure is delay-backed-off, cross-org sweep counts are audited tenant-by-tenant, and reconciliation audit rows are system-lane (`actor_user_id IS NULL`) rather than falsely attributed to end users.
- Real migrated PostgreSQL proof passes for trusted audit insertion, actor-only personal audit visibility, application-role audit immutability, quota tenant write/read access, and audit-export service-lane claiming.
- Real migrated PostgreSQL taxonomy proof accepts all six metadata-only F17 event types and rejects a forbidden content-like metadata key (`prompt`) with SQLSTATE `23514`.
- Integration coverage in `backend/test/integration/f17-audit-quota-security.spec.ts` passes **14/14 locally** for actor cross-org personal visibility, owner/admin-only organization visibility, audit immutability, quota tenant isolation, F17 taxonomy acceptance/rejection, exact real-database quota admission at 79/80/100/101 percent, unlimited admission, immediate quota-raise effectiveness, reconciliation candidates, export claiming, fail-closed actor search for ordinary members, exact 15-minute expiry measured from completion rather than claiming, membership revocation before export completion, cursor-batch export pagination beyond 100 rows, typed malformed-cursor validation, and completed-export expiry convergence.
- Corrective findings incorporated before STOP (c): trusted audit security-definer insertion requires a forced-RLS migration-owner insert policy; reconciliation/export security-definer lanes require non-runtime owner service-lane policies; OpenRouter generation metadata is `data`-wrapped; UTC quota accounting uses a true UTC month boundary; blocked quota audit persistence is awaited fail-closed; audit cursors use an opaque bounded schema rather than the UUID-only generic pagination shape; canonical API routes are `/api/audit/me` and `/api/audit/exports`; reconciliation backfills missing token columns as well as missing cost and failure/audit persistence errors propagate loudly instead of being swallowed; the audit read/export implementations are composed directly so the audit public barrel no longer creates an identity module initialization cycle; exact decimal metering cannot round-trip through JavaScript floats (`0.0000000000000100` must remain lexically exact and exponent notation is rejected); and transaction-level advisory locking alone does not prevent two workers from selecting the same reconciliation candidate before either applies it.
- Additional corrective findings incorporated before STOP (c): organization actor search fails closed with typed `ORG_FORBIDDEN` rather than silently returning an empty page to ordinary members; export expiry is anchored to actual completion time; asynchronous export execution recomputes active-org membership for both personal and organization exports; malformed audit cursors map to typed `VALIDATION_ERROR` 400 responses; and export pagination is proven across the bounded 100-row cursor batch boundary. Product audit surfaces were re-audited for functional parity with r26: category/exact-type/outcome/date filters, owner/admin actor search and clearing, cursor load-more pagination, loading/error/empty states, queued-to-completed export refresh, 15-minute expiry disclosure, and authenticated download links are present. Pixel-level visual adjudication remains the STOP (d) Linux-capture gate.
- STOP (c) exact-head evidence: PR #291 head `db8531a81a8fe310820919d911c94afc5e8c8d86` was fully green in Lexon run `48958551993` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e` success; visual assembly skipped because no baseline approval was ready) and Supply chain run `48958552000` (`osv-scanner`, `sbom` success). PR #291 merged into `f17-usage-quotas-audit` as `dc340a9463bc3acedb2ef10e9c7adff72fbf3b65`.

### STOP (d) Linux captures delivered — 2026-12-12

PR #297 implemented the approved r26 product surfaces and browser/visual proof. Exact head `eed185db77590e119e834797e143a2ffcd39af86` was fully green in Lexon run `48975461400` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e` success) and Supply chain run `48975461342` (`osv-scanner`, `sbom` success). PR #297 merged into `f17-usage-quotas-audit` as `81e6964e5f3b256f504e11a15685e7f21da15cbe`.

Linux capture package: `/private/tmp/lexon-f17/capture-assembly`. It contains exactly the 114 governed pending variants from the exact-head matrix — 80 F17 variants across the 20 approved r26 states plus 34 desktop variants across 17 existing states intentionally affected by the new Settings navigation — with one raw Linux capture and one prototype comparison sheet per variant, plus filtered comparison results, inventory, adjudication aid, and SHA-256 integrity manifest. The mobile variants of the 17 navigation-cascade states remain out of pending because their approved compositions hide the section navigation, as recorded in `docs/references/F4.1-visual/deviations.md`.

Product/browser corrective evidence incorporated before delivery: quota visual admission waits for the usage-probe response; filtered export proof excludes the export event; the actor filter accessible name includes the visible selection after axe exposed a real violation; personal activity resolves the signed-in actor through the identity contract; exact-head `ai-streams` harness timing uses the repository's established two-second deadline/lease margins without changing assertions (whole file 28/28 locally); and the organization fallback browser harness no longer assumes which parallel workspace endpoint performs lazy repair. The fallback investigation also exposed and fixed a genuine F17 client defect: the usage client now publishes verified identity fallback hints and rejects as `AI_ACCESS_REVOKED`, proven RED then GREEN and by two consecutive real-Compose organization browser runs.

STOP (d) is delivered for owner visual adjudication; it is not yet approved and no pending captures have been promoted.

### STOP (d) adjudication fix round delivered — 2026-12-12

The owner adjudicated the original 114-variant package as approved conditional on one small fix round: restore the visible `Monthly credit limit` label, restore the approved `Unlimited` consequences copy (`Clear the limit to disable quota blocking for this organization.`), and recapture the two completed-export mobile states anchored to the export card. PR #298 implemented that round and merged into `f17-usage-quotas-audit` as `7ea353f20b2a870df8454a7c91b91c0050b1c77f`.

Exact tested PR head `92b6417d9b6b584d445b0cc0f8991d876eaaa9bc` was fully green in Lexon run `48980833177` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e` success; `visual-assemble` skipped because baseline approval remains pending) and Supply chain run `48980833132` (`osv-scanner`, `sbom` success). The one earlier exact-head CI failure was only the repository format gate: the pre-existing acceptance-ledger table added at STOP (d) delivery was not Prettier-formatted; the ledger was formatted and the corrected exact head passed.

Fix evidence:

- The usage-editor label/copy restoration was test-driven RED then GREEN in `frontend/test/settings-usage-audit.spec.tsx`; the focused file passes 11/11 and the final integration-branch frontend suite passes 140/140 files and 1320/1320 tests.
- The completed-export mobile capture assertion first failed RED with the request action clipped outside the 390px viewport (`401.515625 > 390`). The export card now wraps only in the completed state on narrow viewports; the corrected activity/audit visual spec passed 1/1 and asserts both `Download CSV` and `Request CSV export` are inside the mobile viewport. This was a genuine narrow-viewport defect exposed by the requested evidence recapture, not a cosmetic expansion of scope.
- The exact-decimal input uses the approved wider input at mobile width so `1000.000000` is not visually clipped.
- The usage visual spec passed 1/1. Representative Linux captures were inspected after assembly: `settings-usage-admin-mobile-light` shows the visible label, full exact decimal input, Unlimited row, and consequences copy; `settings-my-activity-export-mobile-light` shows the export title, row count, expiry disclosure, download link, and unclipped request action.

Re-check package: `/private/tmp/lexon-f17/capture-fix-assembly`. It contains exactly 20 raw Linux captures and 20 prototype comparison sheets, with filtered comparison results (20 rows), inventory, and SHA-256 manifest; no zero-byte files. The set is 16 usage variants (`settings-usage-admin`, `settings-usage-warning`, `settings-usage-exceeded`, and `settings-usage-unlimited` across desktop/mobile × light/dark) because the restored editor is shared by every manageable usage state, plus 4 mobile export variants (`settings-my-activity-export` and `settings-audit-export-ready` × light/dark). Empty/loading/error audit variants were deliberately left visually unchanged by scoping the export-card wrapping to completed exports. No pending captures have been promoted; owner re-check is still required before baseline promotion.

### STOP (d) approved and baselines promoted — 2026-12-12

The owner re-checked the 20-variant fix package and passed all three required items in pixels: the visible `Monthly credit limit` label, the approved `Unlimited` consequences copy and row structure, and the completed-export mobile evidence anchored to the export card with unclipped actions and expiry/download disclosure. The owner explicitly authorized promotion of the F17 and Settings-navigation cascade baselines.

All 114 pending variants were promoted through `scripts/visual-promote-pending.mjs` from the fully green exact-head Linux run `48980833177` (source head `92b6417d9b6b584d445b0cc0f8991d876eaaa9bc`). Promotion evidence: exactly 114/114 pending captures verified before promotion; governed visual tests 72/72 passed after promotion; `index.pending` is empty; the approval amendment records the owner authorization and exact source SHA; and promotion commit `382730a90711f135ee2bd9f4c5c4f71c76794dbd` contains exactly the visual governance delta (80 new F17 baseline+review pairs, 34 re-baselined cascade pairs, and the index/approval records). No capture scratch artifacts were committed. Independent approval hash verification found 832/832 approved image entries present with zero SHA-256 mismatches.

### STOP (e) final integration matrix delivered — 2026-12-12

`origin/main` remained the integration branch merge-base (`5b96e9a95af7ab932bd1c920127454f2124a656e`), so no post-main merge commit was required. Track A's integration branch had no `backend/drizzle` diff at the final coordination check; F17 migrations remain exactly `0101`-`0105` with no collision.

The first post-promotion matrix run (`48984731052`) exposed one real deterministic-capture race: the quota-warning visual spec could dispatch its synthetic admission event after the composer was visible but before a quota listener effect hydrated. Blob-report triage confirmed it was the only failed test and not a visual pixel mismatch or product admission failure. PR #299 fixed the root cause by marking the document while at least one quota listener is hydrated and waiting for that readiness signal before dispatching. The fix was test-driven RED then GREEN in `frontend/test/quota-events.spec.tsx`; targeted Prettier, eslint, and frontend typecheck passed. PR #299 exact head `8068557fc52ebe7faca5df52e17cc7d05b6b048a` became fully green in run `48987367076` after one isolated unrelated document-validation flake in shard 1 was rerun; shard 2, containing the F17 browser and visual specs, passed. PR #299 merged into `f17-usage-quotas-audit` as `99bf28069a22f5e76e901b8e88ba92834a1eacbc`.

Final exact-head matrix: integration head `99bf28069a22f5e76e901b8e88ba92834a1eacbc` is fully green in Lexon run `48992898095` (`changes`, `unit-integration`, `compose-e2e (1/3)`, `compose-e2e (2/3)`, `compose-e2e (3/3)`, and `merge-e2e` all success) and Supply chain run `48992898105` (`osv-scanner`, `sbom` success). `visual-assemble` is skipped on pull-request events by workflow design; the approved baselines are compared inside the compose visual lane, and shard 2 passed. Local final verification additionally passed real-PostgreSQL migration/F17 security/reconciliation integration 18/18, visual governance tests, focused usage/audit/quota frontend tests, approval-manifest hash verification, and backend/frontend/evals typecheck.

STOP (e) is delivered for merge authorization. PR #284 remains draft/open and must not be merged until the owner explicitly authorizes the merge.

### Endgame closure — 2026-12-12

The owner authorized merge after verifying PR #284 exact head `a0889110a2d9d1d69daa2658b55dd5df199efdf2`, zero non-success/non-skipped checks, an empty F17 visual-pending set, and conflict-free migrations `0101`-`0105`. The exact-head matrix evidence for that verified head is Lexon run `48995909024` (`changes`, `unit-integration`, all three `compose-e2e` shards, and `merge-e2e` success) and Supply chain run `48995908951` (`osv-scanner`, `sbom` success). The earlier `99bf2806`/`48992898095`/`48992898105` chain was superseded only by the acceptance-evidence commit `a0889110`; this entry reconciles that chain explicitly.

PR #284 was marked ready for review. The repository workflow does not emit a separate `ready_for_review` run because its `pull_request` trigger uses default activity types; the exact head remained fully green after the transition and the PR became `CLEAN`/mergeable. PR #284 was then squash-merged to `main` as `7c92ea62a147d60ec9dec8f35fd07080cb2edb3d`.

Post-merge push evidence is green: Supply chain run `48998626342`, Chat SSE load run `48998626405`, F6 list gate run `48998626425`, F4 search benchmark run `48998626480`, and Lexon run `48998626430` all finished successfully. In the first Lexon attempt, `compose-e2e (2/3)` exposed one isolated failure in the pre-existing `workflows.spec.ts` applied-workflow indicator browser test. Artifact triage showed the chat-create API returned 201, the deterministic answer completed, no quota/audit assertion failed, and the indicator alone did not appear within its 30-second polling window. The squash merge tree is byte-identical to the exact pre-merge head (`git diff --quiet a0889110 7c92ea62` passes), and the same tree had passed that shard immediately before merge, so the failure is recorded as a non-deterministic candidate in the F10 workflow-indicator hydration/reconciliation path, not as an F17 regression or a claimed fix. Additional exact-tree local evidence ran the full `workflows.spec.ts` file three consecutive times (`--repeat-each=3`): 24/24 tests passed, including the failed indicator test each time. The failed CI shard was rerun as evidence and passed; run `48998626430` now has overall conclusion `success` on merge SHA `7c92ea62`.

Cleanup evidence: all F17 integration/task worktrees and implementation branches were removed; no F17 compose containers, networks, or project volumes remained. The unrelated pre-existing `t6-merge.log` in the main checkout was left untouched.

F17 is closed on main at merge SHA `7c92ea62a147d60ec9dec8f35fd07080cb2edb3d` with the accepted facts preserved: exact decimal accounting and display, UTC calendar-month accounting, warning exactly at 80%, blocking exactly at 100%, in-flight runs finishing, content-free append-only audit/export data, exports expiring 15 minutes after completion, and typed `org_quota_exceeded` admission failures surfaced as HTTP 429 / `QuotaExceededClientError`.
