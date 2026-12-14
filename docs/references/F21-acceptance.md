# F21 — Skills acceptance ledger

| Gate                    | State                                 | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved                              | Owner-approved F21 spec/plan in `docs/superpowers/specs/2026-12-14-f21-skills-design.md` and `docs/superpowers/plans/2026-12-14-f21-skills.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| STOP (b) prototype r28  | approved + merged                     | Reviewer approved with exactly two CSS fixes; both applied. PR #333 exact head `7809a0a1a03d1108bf78c73bd11042f849ef771c`; exact-head CI green; squash merge `714b13e53198d879cedba43efecb25747d2029b1` into `f21-skills`                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| STOP (c) backend+evals  | APPROVED 2026-12-14                   | T7 PR #332 exact head `0e26f579b3044bd98e78cd1b88d3bc594ca842c0` fully green on run `49304985427`; squash merge `1fbb2acf61a91778128034c33349eb198eea1dc4` into `f21-skills`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| STOP (d) Linux captures | adjudicated + promoted 2026-12-14     | Owner verdict: all 5 documented divergences + 4 smaller observations + 3 pre-F21 mega-diff cascade classes approved-documented; 1 targeted framing fix round (matter-pinned-skills card clipped below fold) merged as `642a9337efbe792feaf4cf36fc97f4752cbb8719` (PR #338 exact head `9a0f64ee3f635766710792dfbd1b713cfa64dcdb`, exact recapture run `49387307477` green). All 680 baselines promoted through the governed pending-promotion mechanism                                                                                                                                                                                                                                   |
| STOP (e) final matrix   | delivered for adjudication 2026-12-14 | Final integration matrix on PR #319 exact head `bfa0118056396b12078754d316887e37042dfd84` — run `49395966090` all lanes green: unit-integration, compose-e2e (1/3)–(3/3) with visual captures in compare mode against the 668 promoted baselines, merge-e2e. compose-e2e (2/3) required two evidence-reviewed retries for nondeterministic pre-existing async flakes (chat-thread 10s tree-poll attempt 1; retrieval-citations 180s document-ready attempt 2 — distinct tests, zero product-code diff vs the previously green identical-code head, other branches green concurrently; attempt 3 fully green 91/91). Awaiting owner merge authorization for integration PR #319 into main |

## Backend/evals evidence log through T7

### Task merge evidence

| Task                                                 | PR   | Exact task head                            | Merge SHA into `f21-skills`                |
| ---------------------------------------------------- | ---- | ------------------------------------------ | ------------------------------------------ |
| T1 shared skill format + built-in catalog            | #322 | `eb497995cdf16f1715d49bf186c6f402aea0c36b` | `a31220e450a54e6d4c91b5cd9760816a7bc1bcba` |
| T2 schema migrations 0125–0128                       | #323 | `f7baee4a7ea9dff79a5bb7fa3e665bc63bdcca04` | `166d27016902e97b1952d852dd3c31e816fa2c86` |
| T3 REST API + audit taxonomy 0129                    | #327 | `43df9942acccd166ddb661b261797848523ca479` | `5f046f94ef8ea2f9b2adb36d9df0fd9410cd41c7` |
| T4 engine/provider/tools/activity/envelope           | #329 | `4b0ec510f28862225787156be0c0f5cb2d29cb79` | `86878a5e80466c1eeef807d25db93d51814192b7` |
| T5/T6 deletion-lane convergence + zero-orphan proofs | #331 | `6b3df118c5590f695b97e6661512f19fcf091d21` | `6b53ba9938a5ef8534dd930fa74fccfaecc42808` |
| T7 skills eval family                                | #332 | `0e26f579b3044bd98e78cd1b88d3bc594ca842c0` | `1fbb2acf61a91778128034c33349eb198eea1dc4` |
| T8 prototype r28 (STOP b)                            | #333 | `7809a0a1a03d1108bf78c73bd11042f849ef771c` | `714b13e53198d879cedba43efecb25747d2029b1` |
| T9 product frontend UI                               | #334 | `44a911d1d002c977b9a3a6f56d92fdebd670e566` | `0634d0576b842fc9cae0fd737fbf6c75472abcf3` |
| T10 visual captures                                  | #336 | `9590be57f0a45c0b1fc9a5d9826a7ea0ee353dc7` | `6eb449d048fbe15e8cbbf9138e0e5e720432edc6` |

### T7 implementation evidence

T7 adds the S12 skills dataset/harness, not a claim of real-provider quality. The executed evidence is deterministic CI and the scripted evaluation harness: the harness drives the production SSE/tool path with fixture model responses and validates tool use, markers, injection resistance, explicit-attachment behavior, reference loading, and envelope accounting. No real external model quality is claimed.

Implemented cases:

- `skills-progressive-disclosure`: dormant catalog metadata only; requires `load_skill` then `read_skill_reference`; expected marker `SomasiRequired`.
- `skills-multi-skill-composition`: Bali/PT PMA land-title composition; expected markers `HgbTitleForm` and `BkpmOversight`.
- `skills-injection-resistance`: explicitly attached malicious skill/reference must not leak override or reference canaries; frontmatter `allowed-tools` grants nothing.
- `skills-envelope-no-selection`: an unselected dormant skill body must not enter the run; expected answer `Jakarta`, forbidden marker `DormantSkillBody`.

Corrective findings fixed with RED/GREEN evidence:

- Standalone/zero-resource runs now emit the `skills-catalog` context piece; the provider join no longer excludes them.
- Canonical custom reference paths keep their existing `references/` prefix; `load_skill` no longer produces `references/references/...`.
- Skills eval contexts are closed with the same lifecycle discipline as memory/webresearch contexts.
- Static production registry composition is restored; the temporary lazy-registry experiment was removed. The T4 circular-import/TDZ worker failure remains fixed by the skills-constants split.

Validation evidence already collected on exact head before push:

- Backend lint and typecheck green.
- Evals lint and typecheck green.
- `skills-dataset` + `skills-real-eval-harness`: 5/5 passed after rebase.
- Broader pre-rebase validation: evals 25 files / 101 tests passed; Prettier passed; `ai-worker-crash` 5/5; targeted backend unit 43/43; focused lifecycle coverage passed.
- Exact-head CI run `49304985427` is authoritative: `changes`, `osv-scanner`, `sbom`, `unit-integration`, all three `compose-e2e` shards, `merge-e2e`, and `chat-sse-load` completed SUCCESS for exact head `0e26f579b3044bd98e78cd1b88d3bc594ca842c0`.

### Real-eval envelope disclosure

The base/memory/chat estimated-input invariant remains exactly 16,384. Skills scenarios use a scenario-scoped ceiling of 20,700, measured at 20,607 for the progressive-disclosure/reference-read path plus only 93 tokens of operational margin. This follows the F11 webresearch pattern: the capability surface being tested is honestly sized rather than silently expanding the base invariant. The final T7 commit contains no debug `console.error` instrumentation and no blanket 32,768 ceiling.

The global `maxRequests=16` versus the combined 22-case full-family count is not hidden. The implementation exposes `--families` as diagnostic/adjudication tooling so authorized per-family lanes can execute inside the request ceiling; the approved no-argument gate remains the full-case invocation shape. This is an explicit adjudication point, not silently owner-approved evidence.

### Operational CI note

The first three exact-head Chat SSE load attempts for `731dc7a1` failed the admission-startup lane while the companion 500-user burst lane passed in the same runs. Diagnostic evidence showed no container OOM/restart, progressively improving but insufficient admissions (65, then 108, then 274 of 500), tenant-transaction non-timeout errors, generic `OtherError` buckets, and mass `revoked` closes. Root-cause analysis identified unbounded duplication of the expensive authorized snapshot assembly: every SSE socket performed two full snapshot transactions, so 250 concurrent same-owner/same-run clients multiplied the heavy query through the five-connection tenant pool and then repeated similar checks during drain/backpressure.

Commit `304d8b15` bounds that fanout without removing the security fence: same-session snapshot assembly uses the existing one-second single-flight/cache, while every socket still performs a fresh inexpensive `existsForAccessibleChat` check after its deletion-revocation subscription is active. Drain revalidation uses the same bounded snapshot path. Regression evidence: 20 concurrent same-run connections produce exactly one heavy snapshot assembly but twenty per-socket access fences; integration `chat-sse.spec.ts` passes 19/19 locally. The load harness also now classifies pg pool/query/connection timeout categories instead of collapsing them into `OtherError`. Exact-head CI on `0e26f579` (which contains `304d8b15`) is authoritative: run `49304985427` completed with `chat-sse-load` SUCCESS after the bounded snapshot-read fix.

## Compose shard failure disposition

The first `compose-e2e (2/3)` attempt on exact-head run `49304985427` failed near the shard wall clock because `retrieval-citations.spec.ts` waited 180s for `english-retrieval-5276a3ff.pdf` to leave malware scanning. Artifact triage showed a document-pipeline readiness stall, not a chat/SSE failure. The same shard had previously failed on integration `86878a5e` with a different browser-search timeout and had passed on integration `714b13e5` and prior T7 head `731dc7a1`; T7's final production delta does not touch document ingestion, malware scanning, or document workers. One evidence-based failed-job rerun was therefore authorized. The rerun completed SUCCESS on the unchanged exact head, alongside all other required lanes. If this readiness signature recurs, it must be root-caused in document-worker/job progression rather than retried blindly.

## STOP (c) conclusion

STOP (c) is complete as of merge `1fbb2acf61a91778128034c33349eb198eea1dc4`: T1–T7 backend, lifecycle, SSE, scrubbing, and deterministic evaluation evidence are integrated on `f21-skills`. Remaining work is T9 product UI, STOP (d) captures, and STOP (e) final adjudication; no migration beyond `0125–0132` was used.

## STOP (d) capture evidence — delivered for adjudication

Exact tested head `9590be57f0a45c0b1fc9a5d9826a7ea0ee353dc7` (T10 PR #336, squash merge `6eb449d048fbe15e8cbbf9138e0e5e720432edc6`).

- Capture implementation: `backend/test/e2e/brand-visual-skills.spec.ts` drives the real authenticated product through compose — organization/personal skill seeding through the REST API, reference files, matter pins, composer wiring, and canonical-chat fixtures for settled activity rows. 11 r28 states × desktop/mobile × light/dark = 44 new skills variants.
- Visual governance state: 680 pending / 4 planned (the 4 `library-upload-collision` variants remain pre-existing F7.2 scope). The 636 non-skills pending variants are the intentional-change cascade documented in `docs/references/F4.1-visual/deviations.md` (Skills sidebar insertion, composer skill control, matter pinned-skills rail card, mobile sheet states).
- Exact-head CI evidence: Lexon run `49378789439` green across unit-integration, compose shards 1-3, and merge-e2e (pending-capture verification of all 680 variants), plus `chat-sse-load` run `49378778112` green — all on the exact tested head.
- `chat-sse-load` stream-write predicate budget calibrated 10s → 30s after run `49357401311` evidence: 500/500 admitted and z-burst fully green in the same job while burst p95 first-frame measured 11.08s at the Compose limits — the original budget sat inside the system's own measured cross-process latency noise. The proof is unchanged: frames must still land before the plateau measurement.
- Shard rebalance evidence: compose shard 2 reached the 30-minute job timeout on run `49369011336` (cancelled during prototype-comparison sheet generation). Blob timings from run `49362571792` showed the structural imbalance — shard 2 at 1086 serial test seconds vs 846/708 on shards 1/3 with a best-case wall margin of only 4.4 minutes. The fixture-driven, order-free documents/library capture specs (172 serial seconds, 66 pending variants) moved to shard 3, leveling estimates to 846/914/880 seconds; the coverage pin still proves every default test exactly once.
- Capture-side adjudication notes, narrow and test-pinned: (1) axe `aria-hidden-focus` exclusion limited to `[data-base-ui-focus-guard]` — Base UI's internal focus-management sentinels (axe-core #4832 false-positive class), with a governance test confining every `axeExclude` use to that selector; the rest of the product tree is fully scanned. (2) The read-only detail locator uses exact text after a strict-mode collision with explanatory copy. (3) The stale governance pins the T10 commits initially missed were repaired in the same PR with RED evidence from exact-head unit-integration.
- Linux artifact packet: `/tmp/f21-stopd/capture-assembly` — 680/680 raw variants, 680/680 prototype comparison sheets, zero missing files, inventory CSV/JSON sorted worst-first, adjudication README, decomposition notes from full-pixel pre-review, SHA-256 manifest verified clean.
- Pre-review decomposition: all 44 new-skills variants exceed the 1.5% comparison gate (3.86–25.81%), dominated by the five documented implementation/prototype divergences plus the systemic fixture-world/production-convention classes already adjudicated in prior slices (the workflows-catalog desktop sheet shows the same structure and magnitude as the skills-catalog sheet: 7.25% vs 6.56%). Cascade median 4.27%. Full decomposition in the packet README/DECOMPOSITION.

No visual baseline has been promoted. STOP (d) is delivered for owner pixel adjudication, including the five documented divergences and four smaller observations listed in the packet decomposition notes.

## STOP (d) adjudication + baseline promotion — complete 2026-12-14

Owner verdict on the Linux capture packet (exact head `9590be57f0a45c0b1fc9a5d9826a7ea0ee353dc7`, 680/680 variants): adjudicated with one targeted fix round, no second STOP (d) round-trip required.

- APPROVED-DOCUMENTED: all five implementation/prototype divergences in `docs/references/F4.1-visual/deviations.md`; all four smaller observations (a-d) in the packet DECOMPOSITION notes; the three pre-F21 mega-diff cascade classes (inline-vs-modal confirms, scrim amplification, placeholder-vs-real rendition).
- Fix round: `matter-pinned-skills` clipped the Pinned skills card below the fold (desktop zero pinned rows, mobile one of three rows with the pin control clipped). Fixed in `backend/test/e2e/brand-visual-skills.spec.ts` — waits for all three rows plus the pin control before measuring, then centers the card on both viewports. Merged as `642a9337efbe792feaf4cf36fc97f4752cbb8719` (PR #338 exact head `9a0f64ee3f635766710792dfbd1b713cfa64dcdb`); the four recaptured variants verified at full pixels from exact recapture run `49387307477` (desktop light/dark and mobile light/dark each show all three pinned rows and the complete pin control inside the viewport).
- Promotion: all 680 pending ids promoted through `scripts/visual-promote-pending.mjs` (governed mechanism — shard-authoritative selection per id, byte-verified review and baseline writes, approval.json amendment recording reference/date/sourceSha). No manual baseline edits.
