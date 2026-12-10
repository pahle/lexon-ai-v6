# F9 — Memory — acceptance ledger

Slice brief: `docs/briefs/F9-memory.md` (merged in #242). Integration branch:
`f9-memory`. Every task PR merges into the integration branch when all its
check-runs are green (self-merge rule); the ledger records the evidence per the
acceptance criteria in the brief. Gate cadence: STOP (a) spec+plan, STOP (b)
prototype r23, STOP (c) backend+evals, STOP (d) capture sheets, STOP (e) final
integration matrix.

## IMPLEMENTER–REVIEWER PROTOCOL (mandatory, owner-ruled 2026-12-10)

When filing ANY STOP report or milestone report:

1. Write the report to `/tmp/lexon-f9/report-<UTC>.md` (checkpoint:
   `/tmp/lexon-f9/checkpoint.md`).
2. **Immediately run** `~/.config/devin/hooks/notify-brief.sh "IMPLEMENTER REPORT: <path> — <one-line summary>"`.
   The reviewer does NOT see stdout; `ask_user_question` is forbidden for STOP
   reports. The notification is the only delivery mechanism.
3. Then stop and continue with anything not blocked by the pending decision.

This protocol is non-negotiable and applies at every gate: STOP (a) through
STOP (e) and any escalation in between.

## Evidence log

### STOP (e) — final integration matrix GREEN — F9 Memory COMPLETE 2026-12-10

- Run 48666828003 at `e59a84ed`: changes, unit-integration, compose-e2e 1/2/3,
  merge-e2e all success — first compare-mode validation of all 70 memory
  baselines; zero flake adjudications. Slice closed; report filed + reviewer
  notified. Integration merge decision belongs to the owner (PR #243).

### T9 + STOP (d) — capture adjudication COMPLETE 2026-12-10

- T9 PR #254 merged at `f649cb83`: browser e2e — settings CRUD/persistence/
  cross-org isolation, matter role matrix on a real 5-user org, real
  propose→approve→recall loop incl. expiry sweep; 5/5 × 7 consecutive
  determinism runs; recall proven through system-role-only token scanning.
- STOP (d) report filed + reviewer notified. Capture run 48655237265:
  70/70 pendings captured exactly, single-pass zero flake adjudications.
- **Owner rulings (binding):** all 70 pendings APPROVED round 1. Fidelity
  notes accepted as shipped: (1) wire-derived provenance labels; (2) server
  "Matter memory: " scope prefix; (3) real shell matter-chip chrome; (4)
  MemoryOffNote copy; (5) access-loss decision-record copy — logged as
  post-F9 cross-tool hardening (shared with rename/ask_user).
- Governed promotion executed: 70 pixel-locked ids promoted (shard-artifact
  selection from run 48655237265, source sha e6dd3b0b), amendment 14 recorded
  in approval.json; index now 0 pending / 708 approved images / 4 planned
  (library-upload-collision carryover family).

### T4b + T7 + T8 + STOP (c) — backend/evals gate COMPLETE 2026-12-10

- T4b PR #251 merged at `29d754c8`: memory context providers (8192-byte exact
  budgets, item-boundary truncation, audience-matrix collect-time checks),
  propose_memory transactional approval tool with display enrichment; the
  owner-mandated matrix all green — deleted-target fail-closed
  (memory_target_missing, no resurrection), 4 approve-time races zero-writes
  fail-closed (share/member-add/wall/toggle-off; wall via real accessLossDecide
  production path), maxPerRun=2, capability gating; chat.instructions.v5 with
  memory precedence ordering and secrets prohibition.
- T8 PR #253 merged: eval suites — recall+precedence (5 cases), injection
  resistance (2), secret-proposal refusal (2); artifacts zero-K1; real-eval
  budget envelope unchanged ($0.10/16 req).
- T7 PR #252 (approval cards + refusal-copy decision records) delivered;
  merges when the flaky chat-sse-load lane clears — UI surface, not
  gate-blocking.
- STOP (c) report filed + reviewer notified; deviations informational:
  T4a profileId='chat' standalone arm; T4b bounded {saved:false} execute
  refusals (copy-mapped in T7); enriched projectId in hashed args for audit.
- Lane instability recorded for owner visibility: chat-sse-load failed 4x in
  one day (pre-memory mechanism proven; admission-startup lease timing);
  hardening investigation recommended outside F9. document-upload-races
  (F8-adjudicated) recurred twice — consistent with existing ruling.

### T4a + T3 — engine contract + memory module — MERGED 2026-12-10

- T4a PR #247 merged: contract-generic `validateProposal` hook (refusals store
  `{refused}` operations pre-panel, enrichment hashed pre-snapshot) + memory
  capability gate (17-row audience matrix, live plumbing through
  RunAuthorizationService). Documented deviation: standalone arm keys on
  profileId='chat' (facts carry no positive bound-chat bit).
- T3 PR #248 merged at `7e4e28c5`: shared contracts, memory service (cap/
  validation/exact-count clear-all, per-scope advisory lock), personal+matter
  controllers with uniform-404 existence hiding, audit migration 0087 with
  structurally content-free metadata. CI defects handled: route-family
  structural classification fixed in-run (memory paths classified service);
  chat-sse-load failure adjudicated flake (green on rerun + sibling lanes).
- T6 PR #249 delivered pre-rebase; orchestrator rebased to UI-only diff
  (T1 precedent for task-branch transplants).

### T2 — memory tables + RLS + actor-facts definer — MERGED 2026-12-10

- PR #246 squash-merged at `d158e61e`; full CI matrix green pre-merge
  (unit-integration, compose-e2e 1-3, merge-e2e, search-benchmark, security
  lanes). Evidence: migrations 0085 (tables/XOR/content CHECKs/RLS/grants) +
  0086 (definer extension: memory-enabled flags, active share count, effective
  project audience count); 35/35 integration tests green incl. RED-first
  negative matrix (missing claims fresh+reused connections, org-owner/admin
  personal-memory invisibility, cross-tenant/cross-matter/walled/departed,
  cascade, revert-chain replay).
- Documented deviations accepted: DROP+CREATE definer (PG cannot CREATE OR
  REPLACE when adding OUT columns); UNIQUE NULLS NOT DISTINCT settings key;
  effective audience count includes owner; FK cascade for matter deletion.

### STOP (b) — prototype r23 adjudicated — APPROVED round 1, 2026-12-10

- Owner inspected all 12 states x 48 views directly: crisp, legible, zero
  truncation, faithful to LEX-DS-001. All 3 interpretation notes ACCEPTED
  (F5 compact decision-record reuse without extra r23 states; explicit
  "Organization owners and admins" privacy copy; Matter Memory before
  Instructions in right rail).
- PR #245 squash-merged into f9-memory at `598f4458` (CI was green pre-merge).
- T5-T7 UI UNBLOCKED once backend dependencies (T3/T4) land per owner.

### STOP (a) — spec + plan adjudicated — APPROVED 2026-12-10

- Spec+plan PR #244 merged into `f9-memory` at `8537e9a6` (squash); CI green
  (changes/unit-integration/compose-e2e 1-3/osv-scanner/sbom all pass).
- Report: `/tmp/lexon-f9/report-20261210T1109Z-stop-a.md`; reviewer notified
  via notify-brief.sh per protocol.
- **Owner rulings (binding):**
  1. S4 last-writer-wins APPROVED with mandatory edge-case test: targetItemId
     deleted before Approve click → execute fails closed cleanly, never
     silently re-inserts a deleted item.
  2. S8 maxPerRun=2 APPROVED.
  3. S2 definer-based capability facts APPROVED; T2/T4 tests must cover
     personal-workspace-solo + member-count<=1 + zero-active-shares audience
     checks AND the fail-closed races (chat shared / member added / ethical
     wall applied / memory toggled off between proposal creation and Approve).
- Wave 1 dispatched: T2 migrations (f9-t2-migrations) + T1 prototype r23
  (f9-t1-prototype-r23) in parallel.
