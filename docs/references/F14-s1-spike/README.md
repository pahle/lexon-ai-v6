# F14 Spike S1 — EigenPal DOCX Editor validation

Date: 2026-12-15. Package version under test: `2.43.0` for
`@docx-editor.dev/core`, `@docx-editor.dev/react`, `@docx-editor.dev/pro`,
and `@docx-editor.dev/editor-api`. npm publication date verified as
2026-12-03, satisfying the ≥7-day rule on 2026-12-15. `@docx-editor.dev/telemetry`
is not installed.

## Verdict

PASS for the STOP (a) development spike, with the production license gate still
open. The server-side execution boundary is settled: all `editor-api` OOXML
parse/mutate/save work must run behind Lexon's backend `EditorPort` in a
dedicated bounded Node worker-thread pool, never inline in the Backend API SSE
process. The browser adapter owns interactive rendering only; server automation
owns AI redline mutations. This is a design constraint even though the measured
2.43.0 workload yielded cooperatively on this fixture: the vendor API makes no
event-loop scheduling guarantee, document size/complexity is user-controlled,
and the worker-thread proof below shows the same attributed mutation completes
off the parent event loop without a new runtime or dependency.

## Evidence

- OOXML feature round-trip: `node-results.json` proves a fixture containing a
  styled heading, numbering, a table, header, and footer survives open → save
  with those parts and references intact.
- Attributed tracked changes: the saved `word/document.xml` contains native
  `w:ins` and `w:del` nodes with author
  `Lexon AI (on behalf of Spike User)` and ISO-8601 UTC `w:date` values.
  Reopening through `editor-api` lists the Delete and Insert revisions with the
  same author and dates.
- Comments: saved `word/comments.xml` contains the comment and reply with the
  same author/date; `word/commentsExtended.xml` records the parent/child thread
  link and `w15:done="1"`. Reopening reports one resolved thread with one reply.
- Existing Lexon preset templates: all 3 committed DOCX
  presets opened and saved without losing package parts
  (`nda-template.docx` 1047→1068 bytes; `perjanjian-jasa-template.docx` 1055→1077 bytes; `surat-kuasa-template.docx` 1042→1079 bytes).
  Their source XML carried no `w14:paraId` attributes; saving through the exact
  runtime wrote canonical identities for every paragraph
  (`nda-template.docx` 0→6; `perjanjian-jasa-template.docx` 0→6; `surat-kuasa-template.docx` 0→7),
  proving legacy inputs gain the stable public identity used by decision anchors
  before AI mutations are saved.
- Browser review identity: 2 revision cards are
  deep-equal across an in-browser save/reload, including their public OOXML
  revision addresses and ranges. Their keys recur on this unchanged fixture, but
  EigenPal scopes review-decision keys to the open document, so that recurrence
  is compatibility evidence rather than permission to persist keys.
- Browser review actions: `useReview` in edit mode listed
  2 revisions, accepted the insertion with a live boolean
  result and exactly one revision remaining, rejected the remaining deletion with
  zero revisions remaining, and saved 2878 valid DOCX bytes.
- Browser comment actions: `useReview` in edit mode created a comment on a found
  range with a live boolean result and exactly one top-level comment, added one reply,
  resolved and reopened the thread with the expected resolved-state transitions, removed
  the thread with zero comment items remaining, and serialized only counts/booleans.
- Mutation capture difference: with a same-author pre-existing replacement already present,
  exact before/after address sets grew from 2 to
  4; the exact difference contained only the
  2 new revision wrappers and zero pre-existing
  entries. EigenPal also fail-closed an overlapping edit into the author's own
  pending change with `edit.tracked-own-pending-change`.
- Single-half revision selection: passing only the insertion handle to `resolveRevisionBatch`
  resolved exactly that one revision with no skip and left one deletion behind,
  proving replacement halves are not implicitly paired. Lexon must pass the complete
  exact mutation difference; it cannot rely on EigenPal to infer the other half.
- Headless review decisions: `core/automation` listed
  2 revisions, read type/author/date/range plus stable
  `w14:paraId` endpoint identities, extracted matching public
  (partName,w:id,author,date) addresses through canonical `core/store`, and
  proved the complete structural fingerprints unchanged across save/reload.
  `resolveRevisionBatch` accepted 2 selected
  revision handles as one decision with 0 remaining;
  the host saved 2908 valid DOCX bytes. In a fresh
  host opened from the same mutated bytes, it rejected both selected handles as one
  decision with 0 remaining, removed all revision
  markup, restored the original replacement state, and saved
  2907 valid DOCX bytes.
- Evidence hygiene: comment content is verified in memory but machine artifacts
  serialize only `contentVerified` metadata; the static guard scans both JSON artifacts
  for fixture document, comment, and find/replace strings.
- Worker-thread egress: the production-shaped worker lane patched fetch, HTTP(S),
  TCP/TLS, and DNS before dynamically importing `editor-api`; import plus open/edit/save
  completed with 0 recorded attempts.
- Worker automation lane: the same worker thread opened the mutated bytes through
  `core/automation`, listed 2 revisions, accepted them as one batch
  with 0 remaining and 0 skipped, and saved
  98838 valid DOCX bytes.
- Node egress: fetch, HTTP(S), TCP/TLS, and DNS were hard-failed during open,
  edit, and save. Recorded attempts: 0 (empty array in
  `node-results.json`). Browser egress: the bundled React + Pro review runtime
  mounted successfully in Chromium; all network requests were same-origin Vite
  bundle assets. Outbound requests: 0; failed outbound
  requests: 0; page errors: 0.
- Isolation measurement (8000 generated paragraphs):
  direct server API completed in 168.19 ms inside
  the calling process; worker-thread execution completed in
  515.21 ms including thread startup and
  returned 98993 saved bytes. The measured
  single-task event-loop probes stayed below the 10 ms timer resolution for both
  paths on this run, so the measurement does not prove starvation; it proves the
  worker boundary is technically viable and cheap enough to mandate as the
  isolation seam.

## Commercial license gate

`@docx-editor.dev/pro` and `@docx-editor.dev/editor-api` are used here under
the EigenPal Pro Evaluation License only for non-production development/CI.
LEX-TS-001 §9 P1 remains open: production use, customer pilots, or paid POCs
require the commercial subscription and confirmation that one product covers
frontend, backend, and future Word add-in use.

## Reproduce

```bash
node scripts/f14-s1-spike/run.mjs
```

The command writes `node-results.json` and `browser-results.json` beside this
report. The OOXML fixture is generated by
`backend/test/spikes/f14-s1/fixture.mjs`; no third-party legal-product code or
content is used.
