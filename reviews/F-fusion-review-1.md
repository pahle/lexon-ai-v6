I'll start by fetching and surveying the branch.

The fetch was rejected, but local `origin/f-foundation` is already at `f7dd0919`, the merge the integration report pushed, so I'll review that. Next I'll read the brief.

Now the design spec and plan, which likely define the CI-/SH-/ST-/TK-/ER- IDs.

`origin/sweep-batch-1` has moved past the merge point (`7e72a2ea`), so I'll diff from the sweep merge commit `dcdac06d` instead.

I'll extract the branch tree to a scratch dir so I can grep it without touching git state.

Starting with CI (any retry/skip is P0).

No new test-level retries or skips. Next I'll check the retrieval-citations and edit-document eval changes for weakened assertions.

The ledger leaves 4 classes open, including chat retry/cancel and edit-document. Next I'll check file overlap with C1.

Both branches resolve member display names in migrations (C1's 0211, F's 0212). I'll compare them.

Next, the backend sharing changes: workflows service, repository, controller, and skills.

The workflow and skill adapters flatten any non-`editor` role to `viewer`, so an existing `owner`-role share would be shown as a Viewer. Next I'll check how callers supply `owner`.

Now tenant cache clearing and query keys.

The workspace failure path still clears only `['tenant']` plus the global families, not the unscoped families design A10(b) requires. Next, the states kit.

Next, the deleted and duplicated systems.

`DataStates` never passes the error to `ErrorState`. I'll check how the list callers compute status, then the documents card.

`DataStates` drops the error, so every list failure is presented and reported as `unexpected`, including offline and 403. Next I'll check direct `EmptyState` callers for failure-as-empty.

Only about 4 of 29 `ErrorState` callers pass `error`. Next I'll check where the support/reference escalation (ER-5) is actually rendered.

Support/reference is computed by the presenter but rendered nowhere, and no caller passes `attempt`. Next, the org page-state presenter usage.

Now the design-drift gates.

That regex looks wrong. I'll test it directly.

Confirmed: the breakpoint gate regex matches neither `sm:` nor `max-sm:`. Next, the primitive geometry diffs and `DESIGN.md` radius rules.

`frontend/DESIGN.md` is only on `origin/impeccable-context`, so I'll read it from there.

The old dialog showed `owner`-role rows as "Owner" with no controls, so this is a regression. Next, the conditional-response backend.

Both C1 and F edit the same 304 hunk in both document controllers, so that will conflict textually. Next I'll check whether F's scan-stage commits duplicate C1's.

The scan-stage files are byte-identical to C1's, so no conflict there. Next, `thread.aui.tsx` and `chat-floating-actions.tsx`.

The C2 plan targets `chat-share-dialog.tsx`, which F deleted, and puts a migration in `0212`, which F already uses. Next I'll check spec versions and migration reservations.

F and C2 both claim migration `0212` and both bump LEX-DS-001 to 3.8 and LEX-ARC-001 to 1.12, with different content. Next I'll check how migrations run, because journal `when` ordering may matter.

F's `0212` watermark (`1793850000212`) jumps far past C1's `…0102xx` range, so merge order matters. Next I'll check whether the drift-gate exceptions are stale.

Most of the line-number exceptions now point at non-`h1` lines, so they're stale. I'll list the hand-written serif `h1`s that remain.

These are hand-built not-found/no-access pages that bypass `StatusPage`/`NoAccessState`. Next, the kit-boundary guard.

The "justified loading lines" test at line 80 compares an empty literal array to `[]`, so it can never fail. Next, test coverage of owner-row demotion and cross-org sharing.

The `[404, 409]` assertion is loose but new, not a weakening. Next I'll check modified existing tests for removed assertions.

Those test changes are formatting-only, so nothing was weakened. Next, whether all share callers feed the shared `member-search` cache key from the same endpoint.

Next, overlapping hunks between F and C1 in the shared frontend files.

After F lands, C1 will trip F's palette gate (`composer-upload.tsx:507`) and the tenant-key ratchet (`chat-view.tsx:193`). Next, whether the brand-visual specs still drive the old share dialogs.

Next, hard-coded colors the palette gate can't see.

`IdentityClientError` changed its fallback codes. I'll check the rest of that diff and who depends on the old codes.

The `accept-invitation` 503 check now mis-copies offline failures. Next I'll check CLI-flag retries, which the no-retry gate doesn't scan.

I have enough evidence. One last count of which `ErrorState` callers pass `error`, so the number I report is exact.

I'll remove the scratch files I created under `/private/tmp`.

# Review: slice F (Foundation), `origin/f-foundation` @ `f7dd0919`

**Verdict: merge after fixes.** I found no P0: F adds no CI retries, skips, or weakened assertions. But there are 9 P1s. Some are product regressions, some make gates or the error presenter less effective than claimed, and three are cross-slice collisions that need deciding before anyone merges. F's own acceptance criteria B (CI truth) and F (conditional responses) are also not met yet.

- **Fetch:** `git fetch origin` was blocked by the sandbox and the scope request was declined. I reviewed the local refs instead; `origin/f-foundation` is `f7dd0919`, the head the integration report says it pushed.
- **Diff base:** `origin/sweep-batch-1` has moved on (`870aa68c`), so I diffed F's own changes from the sweep merge `dcdac06d` to `origin/f-foundation`.
- **`frontend/DESIGN.md`:** it exists only on `origin/impeccable-context`, so I read it from there.
- **Scratch files:** I extracted the tree to `/private/tmp/frev` and removed it afterwards; nothing in the repo or git state was touched.

## Brief behaviors

| ID | Status | Evidence / gap |
|---|---|---|
| CI-1 flake ledger | Partial | `docs/references/F-flake-ledger.md:15-21`: chat retry/cancel and edit-document are still `open`. Three more classes have cause, fix and proof all "pending", which is "unknown" in practice. |
| CI-2 chat retry/cancel | **Missing** | Blocked on hotfix `f5c7b993`, which is not on this head. No worker-hold-state capture. |
| CI-3 retrieval readiness | Implemented, proof partial | Scan-stream fix (byte-identical to C1) and `testInfo.attach` diagnostics are in. The whole-spec lane is blocked by a "deterministic sweep-base matter-route denial regression" (ledger:16). |
| CI-4 edit-document | Partial | Transport vs assertion classification (`backend/src/evaluation/evaluation-outcome.ts`) and a fixture hash lock are in. Live repetition is deferred and the ledger row is open. |
| CI-5 no retry masking | Implemented | `scripts/test/ci-no-retries.spec.mjs`; repetition lives only in manual `flake-round.yml` with `set -e`/`pipefail`. Gate has false negatives (F20). |
| SH-1 one dialog / SH-6 duplicates gone | Implemented | 5 dialogs and 3 badges deleted; the tabular overlay is gone. |
| SH-2 grammar | Partial | Owner row is wrong (F1, F14), restricted rows can't be removed (F13), copy drift (F15). |
| SH-3 truthful mutations | Partial | F1, F12. |
| SH-4 tenant-safe search | Implemented / partial | `tenantKey`, debounce, abort, exclusion, max 6 all present. The workspace failure path still clears only `['tenant']` (F10). |
| SH-5 one scope badge | Implemented | `frontend/src/components/sharing/scope-badge.tsx`. |
| ST-1 / ST-6 one kit + guard | Implemented / partial | `page-states` is deleted, but `list-failure.tsx` is left as dead code (F18) and the guards are weak (F19). |
| ST-2 failure ≠ empty | Partial | The documents list is correct. Elsewhere no-access vs error is lost because the error isn't passed (F2). |
| ST-3 / ST-4 loading and retry | Implemented | Retry keeps the search query (`documents-card.tsx`). The loading-lines "catalogue" test is vacuous (F19). |
| ST-5 no-access | Partial | Hand-built not-found pages remain at `document-page.tsx:206-225` and `library-page.tsx:808`. |
| TK-1 status map, TK-2 colors, TK-7 comment | Implemented | — |
| TK-3 token gate | Partial | F16, F17. |
| TK-4 radius | Implemented / partial | Named primitives are 12px; `rounded-lg` (10px) remains (F16). |
| TK-5 breakpoint | Implemented, gate is a no-op | F4. |
| TK-6 page title | Partial | `PageTitle` has 12 call sites; two hand-written `h1`s remain. |
| ER-1 categories, ER-2 registry, ER-7 toast vs inline | Implemented | — |
| ER-3 / ER-4 one mapper, actionable copy | Partial | F2, F5. |
| ER-5 support escalation | **Missing in UI** | F3. |
| ER-6 correlation without noise | Partial | Offline and 4xx failures are reported as unexpected (F2). |
| Conditional responses | Implemented | `replyConditional` is the single owner. The F.3 15-minute browse was not run as specified (F9). |

## Findings

| ID | Sev | file:line | Problem | Fix |
|---|---|---|---|---|
| F1 | P1 | `frontend/src/components/sharing/adapters/workflow.ts:30`, `adapters/skill.ts:41`; `backend/src/modules/workflows/workflows.service.ts:446-489`, `workflows.repository.ts:296` | Any non-`editor` role is shown as **Viewer**, including existing `owner`-role grants (the DB allows them; the old dialog showed "Owner" with no controls). The UI then offers a role select and remove on co-owners. The backend upsert overwrites any role and delete removes owner rows. The old sole-owner/creator guard from `putShares` was dropped. Silent demotion is possible. | Render `owner` grants as owner rows with no controls. Have the backend reject upsert/delete of an existing `owner` row with 409. Add an integration test. |
| F2 | P1 | `frontend/src/components/data-views/data-states.tsx:66`, `states/index.tsx:306`, `lib/errors/present-error.ts:289` | 25 of 29 `<ErrorState>` callers (including `DataStates`, used by 13 lists) never pass `error`. So every load failure is classed as `unexpected`: offline, 403 and quota guidance is lost (ER-4, ST-2). `reportUnexpectedFailure` also fires for offline and 4xx, against A16. It runs during render. | Make `error` required on `ErrorState` and `DataStates`. Don't report when `error` is undefined. Move reporting out of render. |
| F3 | P1 | `present-error.ts:261-280`, `states/index.tsx:306-311` | Support/reference is computed but rendered nowhere. No caller passes `attempt`, so repeat escalation never triggers. `ErrorState` hard-codes `area: 'workspace'`. ER-5 is not delivered. | Render `presented.support` in `ErrorState` and inline errors; thread `area` and `attempt` through. |
| F4 | P1 | `frontend/test/data-views/responsive.spec.tsx:89` | The breakpoint gate regex `/(^\|[\s"'])max?sm:/` matches neither `sm:` nor `max-sm:` (I checked with node). It also scans only `data-views`, not `states` or `sharing` as designed. | Use `/(^\|[\s"'\`])(max-)?sm:/`, widen the directories, and add a planted-offender self-test. |
| F5 | P1 | `frontend/src/lib/identity-client.ts:104`; `components/auth/accept-invitation.tsx:72` | Transport failures now become `NETWORK_OFFLINE` with status `null`. `accept-invitation` checks `status === 503`, so being offline now reads "This invitation is unavailable for this account…", a permanent refusal. | Route through `presentError`; audit the other `IdentityClientError` status checks. |
| F6 | P1 | `backend/drizzle/meta/_journal.json:1108`, `backend/drizzle/0212_share_profile_summaries.sql` | Migration `0212` collides with C2's reserved `0212_c2_artifacts` (C2 plan:107,120). F's watermark `1793850000212` is far above C1's `0208`–`0211` (`17938080102xx`). If F applies first on any database, drizzle skips C1's lower-watermark migrations; `migration-journal.spec` only checks file order. | Fix the merge order (C1 before F) or renumber, and assign a new number to C2 now. |
| F7 | P1 | `docs/specs/LEXON-03-DESIGN-SYSTEM.md`, `LEXON-02-SYSTEM-ARCHITECTURE.md` | F and C2 both publish LEX-DS-001 **3.8** and LEX-ARC-001 **1.12** with different content, in the source-of-truth docs. | The later merge bumps to 3.9 / 1.13 and merges the change-history rows. |
| F8 | P1 | `origin/c2-chat-parity:docs/superpowers/plans/2026-12-19-c2.md:275,292` | C2 Track E plans to edit `chat-share-dialog.tsx`, which F deleted (modify/delete conflict), and `tenant-queries.ts`. Its "Leave chat" work must target `sharing/adapters/chat.ts` and `ShareDialog`. | Update the C2 plan before Track E starts. |
| F9 | P1 | `docs/references/F-flake-ledger.md:15-21`, `docs/references/F-browse-2026-12-19.md:9` | Acceptance B and F are not met: open ledger rows, CI-2 not done, whole retrieval spec blocked, browse was 28 passed / 1 failed / 3 not run rather than 15 minutes. Integration ran only the 7 F e2e tests, not the full matrix. 984 baseline PNGs are unapproved, so the brand-visual shard will be red. | Full matrix green on the exact head plus owner sign-off on baselines and open rows before merge. |
| F10 | P2 | `frontend/src/components/shell/workspace-provider.tsx:395` | The failure path clears only `['tenant']` and the global families, not the ~70 unscoped families (design A10b). | Reuse the `transitionTenant` purge. |
| F11 | P2 | `frontend/src/lib/tenant-queries.ts:7-23` | Families are snapshotted before the awaited cancels, so queries started meanwhile survive; non-string key heads are skipped. | Remove via a predicate after cancelling. |
| F12 | P2 | `share-dialog.tsx:38-41,98`; `workflows.service.ts:455` | Every 404/409 shows "This sharing state changed". Adding a non-member returns 409, so a refusal is presented as concurrency. | Branch on `code`, not status. |
| F13 | P2 | `share-people.tsx:88-91` | Departed-member ("restricted") grants have no remove control, so stale grants can't be revoked. | Allow remove on those rows. |
| F14 | P2 | `workflow-detail-page.tsx:377`, `skill-detail-page.tsx:703`, `tabular-review-page.tsx:786` | The Owner row is always the signed-in user, so an org admin is labelled "Owner"; this contradicts A4. | Derive the owner from the resource. |
| F15 | P2 | `member-search.tsx:153-156,168`; `share-people.tsx:97-107` | Copy says "No members found for" where the spec says "No members match". "Searching members…" is visible text instead of a spinner in the field slot. Busy remove buttons show no spinner. | Align with LEX-DS-001 §5.8. |
| F16 | P2 | `share-people.tsx:120`, `share-dialog.tsx:265`, `member-search.tsx:172`, `floating-action-bar.tsx:52-70`, `facet-filter.tsx:43` | `rounded-lg` (10px) where controls should be 8px; the gate checks only `rounded-xl`. | Use explicit radii and extend the gate. |
| F17 | P2 | `frontend/test/design-drift-guard.spec.ts:15-19,99-184` | Gate misses `rgb()`/`rgba()`/`oklch()` (e.g. `citation-markdown.tsx:371` `rgba(179,32,42)`) and `from-`/`via-`/`shadow-` palette classes. Most exceptions are keyed to line numbers that are now stale (they point at non-`h1` lines). The "belongs to Track B/C" exceptions remain after integration. | Match on content, not line; prune exceptions. |
| F18 | P2 | `frontend/src/components/states/list-failure.tsx`; `states/index.tsx:312-318` | `ListFailure` and `InlineListFailure` have no importers but are a duplicate error row. A stale "Track 0 stub" string-compare workaround remains. | Delete both. |
| F19 | P2 | `frontend/test/states/kit-boundary.spec.ts:56-83` | The loading-lines catalogue test compares `[]` to `[]`. The "could not load" guard misses `<Alert>`, "unable to", "couldn't" and "failed to". | Make both real. |
| F20 | P2 | `scripts/test/ci-no-retries.spec.mjs:410-456` | Doesn't scan test files (per-test `retry`, `describe.configure({retries})`), CLI flags (`--retries`, `--retry`), or `while` / `for x in a b` loops. | Extend the gate. |
| F21 | P2 | `frontend/test/errors/no-raw-messages.spec.tsx:49-57`; `matter-memory-card.tsx:64` | Raw-message guard only catches `error`/`err`/`cause` inside JSX. `ChatClientError.message` bypasses the presenter (safe today). | Broaden the guard; use the presenter. |
| F22 | P2 | `backend/test/e2e/retrieval-citations.spec.ts:739,747` | Timeout raised to 30s. It is justified by ledger measurement, but the brief forbids merely raising timeouts. | Keep, with the measurement cited. |
| F23 | P2 | `frontend/src/components/data-views/data-table.tsx:94-152` | Viewport now overrides container width, duplicating `hooks/use-mobile.ts`. Narrow containers on desktop no longer collapse, so tables can overflow horizontally. | Reuse `useIsMobile`. |
| F24 | P2 | `backend/test/integration/workflows.spec.ts` (`expect([404,409])`); `0212` vs C1 `0211` | One assertion accepts two outcomes. Two parallel display-name definers now exist. | Pin one status; consolidate later. |
| F25 | P2 | `documents.controller.ts:119`, `library-documents.controller.ts:41`, `backend/src/evaluation/index.ts:43` | Textual conflicts with C1 (same 304 hunk; take F's `replyConditional`). After merge C1 will trip F's gates: `composer-upload.tsx:507` `text-emerald-700` and `chat-view.tsx:193` unscoped `['matters']` key. | Resolve on merge. |

## Merge-conflict notes beyond the table

- **No conflict:** `scan-stage.ts` and its two tests are byte-identical to C1. `thread.aui.tsx` is a single class change at :787 that doesn't overlap C1's hunks, and it sits in C2 Track C's `ResponseFailed` region.
- **Low risk:** `chat-floating-actions.tsx` is untouched by C1 and C2 so far.
- **Highest risk:** F6, F7 and F8 need a decision before any of these branches merges.
