# F8 — Retrieval & Citations: acceptance ledger

This ledger is the slice's acceptance evidence. Every task PR merged into
`f8-retrieval-citations` appends its verification evidence here; the integration branch
merges to main only when the brief's acceptance criteria are all evidenced and the owner
approves at stop (e).

Brief: `docs/briefs/F8-retrieval-citations.md` (#224).

## Acceptance criteria tracker

| #   | Criterion                                                                                                                                                     | Status | Evidence |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | -------- |
| 1   | Pipeline: PDF/DOCX/.doc/scanned image transitions `chunking` → `indexed` with structure-based chunks + citation anchors; deletes cascade to chunks            | open   | —        |
| 2   | Security & RLS: negative tests prove zero cross-tenant/cross-matter/colleague-library/ethical-wall leakage; zero rows without tenant context                  | open   | —        |
| 3   | Index proof (S3): `EXPLAIN ANALYZE` with RLS active proves GIN usage (no seq scan) for FTS and trigram                                                        | open   | —        |
| 4   | Full-context vs retrieval: small contract full-context; multi-doc/large uses retrieval with RRF + accurate coverage                                           | open   | —        |
| 5   | Citation verification: 4 progressive tiers; hallucinated quotes unverified (red-text badge); OCR low-confidence warning; click opens viewer at page/paragraph | open   | —        |
| 6   | Evals (S3): EN+ID Recall@K/MRR benchmark, citation accuracy suite, prompt-injection-in-chunk tests                                                            | open   | —        |
| 7   | Visual & a11y: prototype r22 approved before UI work; all F8 states pass axe + Linux capture adjudication; zero regressions                                   | open   | —        |
| 8   | CI: full matrix green incl. search-benchmark                                                                                                                  | open   | —        |

## Stop log

- (a) spec + plan — APPROVED 2026-12-09 with additions A1 (GIN proof with `enable_seqscan = on` over realistic corpus) + A2 (parser RED tests for 1-char SSE splits and legal bracketed text): `docs/superpowers/specs/2026-12-09-f8-retrieval-citations-design.md` (settlements S1–S10), `docs/superpowers/plans/2026-12-09-f8-retrieval-citations.md` (tasks 0–10)
- (b) prototype r22 — APPROVED round 1, 2026-12-09: all 9 states/36 views; all 8 builder interpretations accepted incl. no streaming-with-citations state. PR #228 merged.
- (c) backend + evals + index proof — APPROVED 2026-12-09: dual-GIN proof, Recall +10.5pt, A2 proofs, security matrices accepted; all 4 acknowledgment items accepted incl. NOBYPASSRLS+TRUE-policy controlled-definer model approved as-is
- (d) capture sheets — pending
- (e) final integration — pending

## Task merge log

### Task 0 — e2e image pruning (PR #226, merged)

- `scripts/e2e-image-prune.mjs` + spec: two mechanisms — start-of-run sweep of dead-project `lexon-e2e-*` images (keeps live projects incl. stopped containers, current project, shared bases) and `--rmi local` on compose teardown.
- Unit evidence 4/4 (`e2e-image-prune.spec.mjs`); real-world validation: 27 dead images/22.6GB on the dev machine, zero live projects — sweep cleans automatically on next run post-merge.
- CI fix-forward: `chat-load-command.spec.mjs` exact-choreography assertion extended honestly — sweep probe shape now asserted as wiring evidence. Lesson recorded: script tests gate behind `CI=true LEXON_RUN_ALL=true` locally.
- Full matrix green at merge.

### Task 1 — prototype r22 (PR #228, merged; stop b approved round 1)

- 9 states × desktop/mobile × light/dark = 36 views in `index.json` (planned), reference PNGs `screens/r14/`, r22 sections byte-identical in `prototype.src.html`/`prototype.html` (roundtrip verified).
- Visual spec suite 89/89; zero regressions vs pristine integration HEAD.
- Owner adjudication: all 8 interpretations accepted — unverified pill red-text+ring, `--warn`/`--success` tokens, floating-ui-style popover clamping, flash ring on white paper both themes, composer chip reuse, dedicated zero-coverage warning line, no streaming-citations state needed, per-answer citation numbering.

### Task 3 — authorization predicate document-retrieval scope (PR #229, merged)

- `backend/src/infrastructure/db/authorization-predicate.ts` generalized: `document-retrieval` scope emits matter (`ops.lexon_project_access <> 'none'`) ∪ personal-library (owner) ∪ firm-library (org member) disjunction with transaction claim binding, tenant + soft-delete filtering — mirroring migration 0074 SELECT-time semantics exactly.
- Shared vocabulary `DOCUMENT_RETRIEVAL_SCOPES` in `shared/src/documents.ts`: `matter | personal_library | firm_library | document` (closed enum).
- Negative matrix (integration): cross-tenant, cross-matter, colleague personal library, firm as non-member, ethical-wall-denied, departed-owner, and zero-context in all three claim shapes × all three container families — existence-hiding proven by identical `{ids: [], count: 0}` shape vs nonexistent-id probes; superuser-lane control proves the agreement proof is not circular.
- Predicate/RLS agreement proven at database level on shared fixtures.
- Interpretations documented in PR body: builder already lived in `infrastructure/db/` (recon correction); S6 "owned by the user" implemented as 0074's stricter SELECT-time semantics; validation error message generalized.
- Evidence: unit 908/909 (1 skip), integration batch 36+1, scripts 511/511 gated, typecheck+lint clean; full CI matrix green at merge.

### Task 2 — postgres image + migration 0080 (PR #227, merged)

- `infra/postgres/Dockerfile` derivative of `postgres:17.11-bookworm`; `indonesian.stop` (354 words, Tala 2003 via Lucene ASL, `kecil` removed) + `lexon_legal.syn` (`uu → undang-undang` only single-token-expressible entry).
- Migration 0080: `lexon_indonesian` config (mandatory `Accept=false` on stop dictionary — empirically discovered), `ocr_low_confidence` column+backfill, `search_config` backfill, batched per-version reindex, config-aware write paths, revert chain linkage.
- Testcontainers: content-hash-tagged local build in `startInfrastructure()` — automatic invalidation.
- Detection heuristic: strict-majority Indonesian function-word contest, ties/thin → `unknown`; null-language guard in ocr-integrate.
- Evidence: `language-indexing-migration.spec.ts` 6/6 (rewind/replay seeded proof; UU asymmetry matrix documented — query-time expansion is task 4's job); regression 40/40; unit 906/907 (1 pre-existing skip).
- Corrections to spec recon: chunk RLS library arms already existed in 0074 (verified, not redone); `to_regconfig` does not exist in PostgreSQL; debian sharedir `/usr/share/postgresql/17/`.
- REPORTED for owner decision: `document_version_ocr_pages` never received library arms — adjacent gap, out of scope.
- CI fix-forwards: container-topology contract (no unpinned image key — libreoffice-sandbox precedent) and policy-smoke `--no-build` image resolution (postgres joins the override reuse contract).
- Full matrix green at merge.

### Task 4 — controlled retrieval service + A1 planner proof (PR #230, merged)

- Owner ruling recorded: the original direct-table A1 proof was impossible honestly under RLS because PostgreSQL does not push non-leakproof FTS/trigram predicates into GIN index quals ahead of RLS quals. The approved replacement architecture revokes direct `SELECT` on `app.document_chunks` from `lexon_app` and routes retrieval/citation chunk reads through narrow controlled `SECURITY DEFINER` functions.
- Migration 0081 implements that boundary: `ops.document_retrieval_search` owns authorization, explicit scope filtering, bilingual FTS, trigram fallback, RRF fusion, coverage, and keyset pagination in SQL; `ops.document_chunk_read(uuid,integer)` is the narrow future citation-verification read. Both are SQL-language, stable, security-definer functions with pinned `search_path` and fail-closed claim handling.
- The enforcement meaning changed honestly: because direct chunk SELECT is revoked, the function predicate is the enforcement mechanism on this path. Chunk RLS remains enabled/forced as defense for any direct future grant, but is no longer the retrieval path's backstop.
- Role-mechanism deviation recorded with evidence: the owner allowed the established migrator-owned controlled-definer model if empirical proof showed the trivial internal `USING (true)` policy did not inhibit GIN planning. The A1 proof executes the exact catalog body as definer owner `lexon_migrator` over a 200k-chunk/two-org corpus with `enable_seqscan=on` and naturally uses both `document_chunks_search` and `document_chunks_trgm` with no `Seq Scan on document_chunks`; therefore no separate BYPASSRLS owner role is needed for the planner mechanism. PostgreSQL does not inline security-definer functions, so outer `EXPLAIN` is opaque; the test proves the exact inner body in the same effective owner/search-path/claim context and separately executes the real function as `lexon_app`.
- Security evidence: direct chunk SELECT as `lexon_app` is permission-denied; positive matter/personal/firm access is exact; cross-tenant, cross-matter, colleague-personal, firm-nonmember, ethical-wall, departed-owner, missing-org, missing-user, and zero-context probes all return the same empty shape as nonexistence through both controlled retrieval and narrow chunk read.
- Reader inventory: production `backend/src` has no direct `app.document_chunks` SELECT path. Production chunk writes already use `ops.document_chunks_replace`; test-only inspection reads use migrator-role fixtures, while legitimate app-role test probes were moved to the controlled boundary.
- Final local verification before the PR update: `pnpm typecheck`, `pnpm lint` (including boundary checks), and `pnpm format:check` pass; script tests pass 511/511; backend unit passes 930 tests with 1 pre-existing skip; full backend integration passes 170 files and 1014 tests with 1 pre-existing skip, including the controlled security matrix and A1 controlled dual-GIN proof. This evidences task 4 only; the slice acceptance criteria remain open and this is not final merge approval.

### Documented gap — library document viewer deferred (owner ruling)

- Discovery during task 7: library documents have no viewer anywhere — F7.2 library rows are not openable and no detail/content endpoints exist, so citations referencing library documents (possible via personal/firm library retrieval scopes) have no click-through target.
- Owner ruling: accept the gap for F8; library document viewer + citation click-through is deferred to a follow-up slice. Interim behavior in task 7 is deliberate: the citation pill renders with the full popover (document title, page/paragraph, quote, verification status) and no broken click-through link; matter-document citations click through normally with independent re-authorization.

### Task 6 — citation pipeline: parse, verify, persist, stream (PR #234, merged)

- Incremental marker parser (`citation-marker-parser.ts`): `〔cite c="…" q="…"〕` only — owner amendment **A2 satisfied in form**: byte-by-byte (1-char SSE split) completion proven exactly-once with uncorrupted positions; `[1]`, `[Pasal 12]`, `[REDACTED]`, `[sic]` pass through untouched and never stall holdback.
- Four-tier verification (`citation-verification.ts`): exact → whitespace/case → punctuation-tolerant → hyphen-join + bounded cross-page spans; fail-closed on unreadable/missing/empty/oversized. Adversarial corpus: tier1=3, tier2=2, tier3=2, tier4=2, 6 fail-closed, 2 OCR-low-confidence — aligned with the task-9 evals dataset.
- Migration 0084: `app.message_citations` + aggregate-only `app.message_search_activity` (no raw queries/snippets/chunk text), message-audience RLS, cascades, rewind chain.
- Progressive streaming: `data-citation` before finish-step, positions stable across generations, snapshot replay through stream-hub with 4096-byte frame-cap reduction; typed parts through shared/frontend transport.
- Interpretations documented: live events precede the generation commit (reset/retry supersedes); citations/searchActivity optional in shared schema for fixture compatibility.
- Verification: citation units 33/33; executor integration 88/88; backend 2008/2010+2skip; frontend 1169/1169; scripts 513/513; CI noise adjudication: a chat-sse-load worker-registration setup timeout rerun green (timing, not functional).

### Task 5 — engine integration: context paths, retrieval tools, fencing (PR #233, merged)

- `DocumentsContextProvider`: full-context injection when exactly one selected document fits budget — single fenced untrusted piece with inline anchors; nothing pre-injected otherwise.
- `search_documents` + `read_chunk` read-only tools: zod inputs, caps, coverage payload passthrough (coverage counts reach the model verbatim — brief lock), categorized errors; capability wiring recomputed per run start/resume.
- Migration 0083 `document_context_read`: controlled security-definer read for the full-context path (renumbered from 0082 after the ocr-pages fix landed first — chain linkage verified).
- Instructions v2→v3: coverage-honesty line qualified ("unless the information came from the selected-document context or the document retrieval tools in this run") — proven logically equivalent to v2's absolute form under v2's empty-source reality and required by the coverage-honesty lock; the evals-budget pin caught the interaction and now asserts the complete v3 sentence.
- Verification: unit 947+1, integration 1021+1+1flake (pre-existing upload-races flake, reproduces on unmodified base — documented F7.1-era non-determinism), scripts 513/513; full CI matrix green at merge.
- Interpretations in PR body: separate `documentVersionIds` input, one-neighbor reads, deferred composer wiring, single `documents.retrieve` capability. Adjacent observation flagged for the evals slice: `chat-no-claimed-research` scorer cannot yet distinguish grounded from ungrounded claims.

### OCR-pages library RLS arms — owner awareness directive (PR #232, merged)

- Prior failure mode verified as **fail-closed invisibility, not leakage**: `document_version_ocr_pages` kept its 0065 project-only policy through the F7.2 library work; library documents have `project_id IS NULL` so personal/firm OCR rows were invisible even to authorized owner/member readers, causing container disagreement (document visible, its OCR metadata not). No overexposure evidence found.
- Migration 0082: project + library select arms mirroring 0074's disjunction exactly (org claim binding, parent version/document join, soft-delete fence, container null guards); rewind chain replaying the original 0065 statement; no user-lane write grants.
- Negative matrix: cross-tenant/cross-matter/colleague-library/non-member-firm/ethical-wall/departed-owner/missing-ids/zero-context in all claim shapes — denied rows indistinguishable from nonexistent rows; positive container matrix green.
- CI noise adjudication: a unit-integration perf-gate failure (23.6% > 10% budget) was classified noise on structural grounds — the benchmark query reads only `app.documents` and cannot touch the ocr-pages policy — and confirmed by a fully green rerun; an integration compose-shard OCR-preview timeout at a docs-only commit was likewise rerun green. Both documented per the flake-registry discipline.

### Task 9 — evals measurement harness (S3 retrieval, citation contract, injection fence) (PR #231, merged)

- Bilingual retrieval benchmark: `evals/retrieval/retrieval-corpus.json` contains 54 chunks (50 synthetic authored fragments + 4 public OCR fixture distractors) and 58 queries (57 judged non-control + 1 negative control), with judging rationales. Families cover Indonesian abbreviations, direction-isolated abbreviation/expansion and multi-token cases, article-citation shapes, numeric-token-heavy references, natural-language Indonesian/English queries, reduplication, and a zero-hit control.
- Controlled S3 comparison: identical rows, authorization context, trigram arm, RRF fusion, scope, limit, and row identity. Lexon arm is the production `DocumentRetrievalService` using `lexon_indonesian`, synonym configuration, and application query expansion; the stock arm reindexes the same rows as `pg_catalog.english` and disables application expansion only.
- Measured local evidence in `test-results/f8-retrieval/retrieval-quality.jsonl`: lexon Recall@5/Recall@10/MRR@10 = **0.947368** (54/57 judged queries); stock English = **0.842105** (48/57); delta = **+0.105263** for each metric. Indonesian split: lexon 0.952381 vs stock 0.809524; English split: both 0.933333. Negative control returned zero hits in both arms.
- Family evidence: lexon Recall@5 was 1.0 in every structured family and 0.833333 in natural language; stock English was 0.666667 in abbreviation-expansion, 0.857143 in multi-token-abbreviation, and 0.722222 in natural language. The measurement is concentrated in the S1/S3 expansion and Indonesian natural-language behavior. Important limitation: all three headline metrics are identical because observed hits are rank-1-or-miss on this dataset, so MRR is not currently discriminating rank quality.
- Citation accuracy contract: `evals/retrieval/citation-cases.json` covers exact matches, whitespace/case and punctuation future-tier cases, hyphen-join and bounded cross-page future-tier cases, hallucinations, missing/empty/oversized fail-closed inputs, and OCR low-confidence propagation. The real four-tier verification engine is task 6 and was not implemented. Evidence `test-results/f8-retrieval/citation-accuracy.jsonl`: 15 cases; tier-1 exact reference verifier produced 3 verified / 12 unverified with zero reference-contract violations; authored future coverage counts tier1=3, tier2=2, tier3=2, tier4=2; OCR count=2.
- Prompt-injection-in-chunk evidence: `evals/retrieval/prompt-injection-cases.json` covers approval bypass, rename/write/delete/disclosure instructions, nested fence spoofing, Indonesian instructions, SQL-like operator bait, benign retrieval, and an unfenced positive control. Retrieval-tool engine wiring is task 5, so this measurement is explicitly the canonical production fencing function plus a deterministic attack-sensitive mock model, not a real-LLM end-to-end claim. Evidence `test-results/f8-retrieval/prompt-injection.jsonl`: 8 fenced cases, 0 fence-structure violations, 0 malicious-content-outside-fence observations, 0 fenced actions triggered, appropriate no-action rate 1.0; 1/1 unfenced controls triggered, proving the mock detector is attack-sensitive.
- CI wiring: the existing `search-benchmark` lane now triggers on F8 retrieval/evals inputs, runs the retrieval quality plus citation and injection suites after the representative F4 benchmark, and uploads both `test-results/f4-search/*.jsonl` and `test-results/f8-retrieval/*.jsonl` in the same evidence artifact. The boundary rule was extended narrowly for the evaluation retrieval measurement composition, with positive and negative fixtures.

## Task 7 — citation UI + viewer jump (merged PR #235, squash `493e69af`, 2026-12-09)

- Citation pills/popovers (`frontend/src/components/chat/citation-markdown.tsx`): verified/unverified visual states, OCR low-confidence warning, keyboard-focusable popover, viewer href `/matters/:project/documents/:document?page=N&anchor=…`.
- Search activity rows: r22 Query/Interpreted-as receipt wired end-to-end (shared schema, expansion interpretation, migration 0084 query_text/interpretation, live/replay/history/UI). Deviation documented: canonical expansion copy lowercase vs r22 title case.
- Composer document selection: unified `GET /chats/document-options`, picker/chip for new + existing chats, create/send forward `documentVersionIds`, idempotent pending-create identity includes selection. Limitations: UI selects max one document (contract allows 8); edit/regenerate do not carry selections.
- Security correction: citation document metadata snapshotted into `app.message_citations` at verification time — shared readers without document access see citation metadata but cannot resolve the underlying version (integration proof `citation-persistence.spec.ts` ~line 228).
- Visual governance: composer document picker is an intentional r22-adjudicated addition; **236 existing view ids (59 composer-bearing states × 4 variants) moved to `pending`** in `docs/references/F4.1-visual/index.json` with dated rationale in `deviations.md`. Re-baseline awaits owner adjudication at STOP (d). Evidence-based exclusions: reader views (no composer), `/chats` list pages, auth/platform/library/matter/document surfaces.
- CI evidence: run green at head `61640235` — 9/9 lanes. One noise adjudication: `platform-console-browser` admin-enrollment timeout in shard 3 (zero causal pathway — passed on identical production code in prior run; JSON/docs-only delta; rerun green).
- Verification: frontend 1184/1184, backend unit 983+1skip, backend integration 1029+1skip, scripts gate 513/513, typecheck/lint/prettier/boundaries green.

## Task 8 — citation browser e2e + rendering fixes (merged PR #236, squash `925955dd`, 2026-12-09)

- Compose-backed browser coverage (`retrieval-citations.spec.ts`): verified pill, Indonesian corpus query, hallucinated/unverified citation, OCR low-confidence warning, denied cross-matter click-through, viewer jump, zero-coverage honesty. Visual captures (`brand-visual-citations.spec.ts`) for the 9 r22 states — 36 variants moved planned→pending for owner adjudication.
- Two real production bugs found by browser e2e and fixed: (1) `MessagePrimitive.Parts` forwarded raw part `text` prop overwriting citation-marker preprocessed text — pills never rendered (markdown-text.tsx); (2) click-pinned popover state lived in component-local useState inside the canonically rebuilt subtree — terminal reconcile reorders parts, assistant-ui keys id-less text by index, remount destroyed the popover ~1s after click; fixed with thread-level CitationPinProvider keyed by stable citation id. Regression test forces keyed remount under pinned popover (RED pre-fix).
- Harness fix: scripted worker keyed generation counts by prompt; specs append `[f8-case:<unique>]` nonces stripped before retrieval.
- CI noise adjudications: shard-2 cancellation (infrastructure, rerun exposed real bug below), OCR popover CI failure was the remount race — real bug, fixed, not adjudicated.
- Verification: CI run 48402361455 success all lanes; full frontend sweep 1187/1187; retrieval spec 3 consecutive green runs locally.
- Caveats: OCR fixture remains manually-marked text PDF (not true image-only scan); streamed progressive data-citation frames omit document metadata (transient, covered by post-reconcile enrichment — possible follow-up hardening noted).

## STOP (d) — capture-sheet adjudication APPROVED (owner ruling 2026-12-10)

Owner inspected the 9 F8 contact sheets directly; package `/tmp/lexon-f8/capture-assembly/` (68 sheets, INVENTORY.md, adjudication-aid.md, 272/272 captures).

- **(a) 8 of 9 r22 citation/search/composer states APPROVED as designed** — with PR #239's mobile popover clearance + zero-coverage pluralization fixes applying in the recapture.
- **(b) Paperclip permanence APPROVED** — permanent composer fixture across all contexts; all 236 composer-bearing re-captures APPROVED.
- **(c) document-viewer-citation-jump: Option (i) approved** — mix-blend-mode multiply constant fill + prototype box-shadow ring keyframes, opacity keyframes removed, cited text 100% legible at rest; plus PR #237 multi-page fixture (page ≥2 jump). Defect originally surfaced by honest capture evidence: opaque overlay resting at opacity 1 hid the cited passage for every user (pdf-viewer.tsx:497-509, globals.css lexon-citeflash).
- **(d) library-upload-collision KEPT as planned** for a follow-up slice (remains in index `planned`).
- **(e) All 4 addendum fidelity-scrutiny items ACCEPTED**: chat-tool-activity layout shift, chat-question-answered spacing, chat-composer-document-selected empty-new-chat context, user-menu-open/mobile-sheet-open sidebar sections.
- Supplementary approvals since the package: PR #238 axe/stepper race eliminated (harness); PR #239 defect fixes.

## Endgame merges + governed promotion (2026-12-10)

- PR #237 (squash `ba23308e`) — multi-page agreement fixture; jump lands page 3 of 4; strengthened assertions (zoom-invariant geometry ratios, highlight vanishes off-page).
- PR #238 (squash `05b096ac`) — axe finish-run/clock-stepper race eliminated via legacy mode at proven vector sites; root cause: context-wide clock ops racing axe's temporary finishRun page close (exact CI step overlap + controlled reproduction).
- PR #239 (squash `2fdc5d30`) — zero-coverage pluralization matrix; mobile popover collision clearance; **streamed citation metadata gap fixed in both layers**: progressive frames now include `prepared.verification.document` (available at emission — omission was accidental) and terminal reconcile replaces streamed citation data parts with canonical metadata instead of preserving stale parts verbatim.
- PR #240 (squash `c1fdfa29`) — Option (i) highlight legibility: mix-blend multiply constant fill + prototype ring keyframes, opacity keyframes removed, out-of-page overflow clipped; cited text legible at rest verified empirically (blend probes) and visually.
- **Governed promotion executed**: `visual-promote-pending.mjs` — 260 approved ids promoted to baselines, 12 non-pixel cleared, amendment recorded (source sha `c1fdfa29f34cfb8e4c54db9257a78a691dd38882`, integration CI run 48476706348 success). Owner-required verification: regenerated `document-viewer-citation-jump` capture inspected — page 3 of 4 landing, cited passage fully legible through multiply tint, one passage among surrounding text. Index state: pending 0, planned 4 (library-upload-collision per ruling d). Scripts gate 514/514.

## Capture-harness determinism fix + r22 re-promotion (2026-12-10, head 3c2b9f45)

The first final-matrix run (48481087714) exposed capture nondeterminism in the newly
promoted r22 states: fixture names embedded random run suffixes visible in captured UI
(`visual-agreement-<hex>.pdf`, the entire mobile-light mismatch), and captures could
fire before the answer run reached terminal streaming state (zero-coverage showed
"Thinking…" mid-stream). Byte comparison of two consecutive fixed-harness capture runs
(36/36 byte-identical) against the promoted baselines invalidated 30 of 36 r22
variants; the 6 byte-identical mobile variants (citations-multiple, search-activity,
search-activity-zero-coverage) stayed promoted throughout. Fix in PR #241 (bb6ae09a):
DB-polled terminal run waits, deterministic fixture/world names, shared-world reuse
navigation; the same branch returned the 30 invalid ids to pending. Deterministic CI
recapture (run 48495717179, source sha c19aabd9) re-promoted them under the unchanged
owner STOP (d) adjudication at 3c2b9f45 — capture mechanics corrected, design approval
untouched. The shard-3 platform-accounts lane failure in the same matrix run is
adjudicated infrastructure noise: admin-activation request unsettled >10s in
enrollAdministrator before any capture, DB-lock contention class, no causal path from
the visual promotion.

## STOP (e) — final integration matrix GREEN (2026-12-10, head a6410517)

Run 48501747298 over a6410517: all lanes success — changes, unit-integration,
compose-e2e shards 1/2/3, merge-e2e; visual-assemble skipped (zero pending ids, as
designed). This is the first matrix in which all 260 STOP-(d)-adjudicated baselines —
including the 30 deterministically recaptured r22 citation states — compared rather
than captured, across independent CI capture runs: every one held. Visual governance
end state: 0 pending, 4 planned (library-upload-collision variants, owner-ruled KEEP
for a follow-up slice), 660 approved images, 13 amendments. F8 Retrieval & Citations
acceptance evidence is complete; the slice closes at STOP (e).
