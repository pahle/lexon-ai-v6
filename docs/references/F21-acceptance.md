# F21 — Skills acceptance ledger

| Gate                    | State               | Evidence                                                                                                                                                                                                                  |
| ----------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved            | Owner-approved F21 spec/plan in `docs/superpowers/specs/2026-12-14-f21-skills-design.md` and `docs/superpowers/plans/2026-12-14-f21-skills.md`                                                                            |
| STOP (b) prototype r28  | approved + merged   | Reviewer approved with exactly two CSS fixes; both applied. PR #333 exact head `7809a0a1a03d1108bf78c73bd11042f849ef771c`; exact-head CI green; squash merge `714b13e53198d879cedba43efecb25747d2029b1` into `f21-skills` |
| STOP (c) backend+evals  | APPROVED 2026-12-14 | T7 PR #332 exact head `0e26f579b3044bd98e78cd1b88d3bc594ca842c0` fully green on run `49304985427`; squash merge `1fbb2acf61a91778128034c33349eb198eea1dc4` into `f21-skills`                                              |
| STOP (d) Linux captures | not started         | blocked on STOP (b), T9 UI, and capture implementation                                                                                                                                                                    |
| STOP (e) final matrix   | not started         | —                                                                                                                                                                                                                         |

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

STOP (c) is complete as of merge `1fbb2acf61a91778128034c33349eb198eea1dc4`: T1–T7 backend, lifecycle, SSE, scrubbing, and deterministic evaluation evidence are integrated on `f21-skills`. Remaining work is T9 product UI, STOP (d) captures, and STOP (e) final adjudication; no migration beyond `0125–0129` was used.
