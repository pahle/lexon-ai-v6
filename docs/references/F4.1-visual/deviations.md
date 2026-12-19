# F4.1 visual deviations

Status: awaiting the owner's visual review (round 2, Task 35R8). The per-capture comparison, the exceptions, the owner-approved differences, and the F4 carry-over follow.

## bb2 matter deletion consent — intentional-change pending transition (2026-12-19)

The bb2-006/bb2-007 matter deletion fix intentionally expands the destructive-consent copy: the dialog now enumerates chats, documents, folders, and immutable document versions, and, when a hold is active, explains that deletion is blocked. This is informed destructive consent, not a visual regression. Exactly the four `matter-delete` variants are in `index.json`'s `pending` list. Existing baselines are not edited in place: CI captures the pending views for owner adjudication, after which approved captures are re-baselined through the governed pending-promotion mechanism.

## F11 web research — STOP (d) adjudicated deviations (2026-12-14)

Owner-adjudicated at the mk4 packet review (shard-1 artifact inspected at full pixels
by the owner). Accepted implementation-truth divergences from the r25 prototype:

1. **Residual decomposition — accepted as the magnified-residual class.** The red mass
   decomposes to fixture-world sidebar/topbar chrome (systemic, all eras), uniform
   sub-pixel vertical drift on text-dense mobile blocks (copy/layout/font identical
   line-by-line under direct inspection), and the systemic production-composer chrome
   delta. The 11-12% magnitudes on text-heavy mobile sheets are amplification of
   sub-pixel offsets, not design divergence — layout identity verified by direct
   inspection, which is what the sheets are for.
2. **One query per operation — ACCEPT.** Production truth (the pill reports what the
   model actually searched) is the honest behavior.
3. **Chrome identity — ACCEPT.** Fixture world "Hukum Nusantara"/Ayu vs prototype
   "Kantor Hukum Adil"/Andi — systemic across all eras, consistent with every prior
   slice's adjudication.
4. **Sources render as real outbound links — ACCEPT.** Implementation is production
   truth and spec S14 required outbound links; the prototype's plain text was the
   simplification.
5. **Error pill copy — ACCEPT as documented deviation (found in owner inspection).**
   Capture renders "Web search unavailable" while r25 renders "Web search unavailable
   — answering from existing knowledge". The failure is unambiguously honest in both:
   the word "unavailable" cannot masquerade as success, and the bold answer body names
   the degradation plus the verify instruction. No rework required.

Closed without deviation listing: read-pill title (ruled + implemented as wire
extension, `69ab6313` — fixture updates follow separately); standalone-shell vs
matter topbar (moot — the mk4 evidence shows the matter-chip binding landed and
topbars match).

Governance item — intentional nav regression (Features entry): ACCEPTED path,
pixel-narrow, causally confirmed by controlled experiment. The baseline-update lane
is scheduled AFTER the chain merges so unrelated-shell baselines do not block the
merge; the update lane run must be recorded in the ledger with before/after evidence.

## F17 settings Usage/Audit navigation — intentional-change pending transition (2026-12-12)

Adding `My activity` under Account and `Usage` plus `Audit` under the organization group is the intentional F17 usage/quota/audit surface (spec §8, approved prototype r26), not a visual regression. The insertion shifts the Settings navigation in every approved capture whose final desktop composition visibly renders that navigation. Exactly those 17 states' desktop light/dark variants (34 captures) are in `index.json`'s `pending` list; mobile variants are not moved because the approved mobile section captures hide the navigation after a section is selected. Existing baselines are not edited in place: CI captures the pending views for owner adjudication at the F17 STOP (d) visual gate, after which approved captures are re-baselined through the governed pending-promotion mechanism.

## F13 Tabular reviews navigation — intentional-change pending transition (2026-12-18)

Adding `Tabular reviews` to the main sidebar after Skills is the intentional F13 top-level review surface (brief journey “Tabular Reviews (top-level or inside a Matter)”, approved prototype r31), not a visual regression. Exact-head CI run 50213354919 empirically confirmed the cascade before this transition: unrelated desktop-light baselines differed by small pixel counts whose changed regions localized to the shifted sidebar groups. Following the F10/F21 navigation precedent, the complete affected class transitions through `index.json`'s `pending` list rather than editing baselines in place: every desktop light/dark variant of active pixel-locked states whose compositions render the main sidebar — excluding the chromeless auth/invitation/onboarding/status groups (`accept-*`, `admin-*`, `forgot-*`, `reset-*`, `sign-*`, `two-*`, `verify-*`, `onboarding-*`, `not-found`), retired views, planned views, and non-pixel indicator locks — plus the mobile variants of `mobile-sheet-open`, `recent-menu`, `recent-load-failed`, `organization-switcher-open`, and `user-menu-open`, whose mobile compositions explicitly expose the navigation sheet. That is 466 desktop cascade variants and 10 mobile navigation-sheet variants. The 32 new r31 tabular-review variants are pending independently as first-time captures, for a governed packet of 508 ids. CI captures the pending views for owner adjudication at the F13 STOP (d) visual gate, after which approved captures are re-baselined through the governed pending-promotion mechanism. No visual baseline is promoted or edited before pixel adjudication.

## F21 Skills navigation — intentional-change pending transition (2026-12-14)

Adding `Skills` to the main sidebar between Workflows and Matters is the intentional
F21 skills surface (approved prototype r28), not a visual regression. Exact-head CI
empirically confirmed the cascade: unrelated desktop-light baselines differed by
matching low pixel counts, and the diff overlay localized the change to the shifted
sidebar groups (with the composer skill-control row present on composer surfaces).
Following the F10 navigation precedent, the complete affected class transitions
through `index.json`'s `pending` list rather than editing baselines in place: every
desktop light/dark variant of states whose compositions render the main sidebar —
all indexed states except the chromeless auth/invitation/status groups
(`accept-*`, `admin-*`, `forgot-*`, `reset-*`, `sign-*`, `two-*`, `verify-*`,
`not-found`) — plus the mobile variants of `mobile-sheet-open` and `recent-menu`,
whose mobile compositions expose the navigation. The Skills composer control is
new composer chrome on the same rule as the F10 workflow-picker cascade, so the
mobile variants of the composer-bearing `chat-*`, `shell-*`, and `indicator-*`
families plus `matter-chat` and `sidebar-collapsed` convert as well. The
mobile-sheet audit also covers `recent-load-failed`, `organization-switcher-open`,
and `user-menu-open`, whose mobile compositions open the navigation sheet before
their menus or failure state. The pinned-skills card is also new matter-detail
content; because the mobile matter layout stacks the rail before chats and
documents, the mobile variants of every implemented capture whose backing page
is the matter detail (including document rows, upload/delete/legal-hold dialogs,
instructions, members, memory, owner/viewer/personal detail, and the
matter-documents family) convert on the same rule. 636 variants transition to
`pending` on that combined rule. CI captures the pending views for owner adjudication at
the F21 STOP(d) visual gate, after which approved captures are re-baselined through
the governed pending-promotion mechanism. The 44 new `*-skill*` captures remain
`planned` until their T10 capture coverage lands; nothing is promoted before pixel
adjudication.

### F21 implementation/prototype divergences for STOP(d) adjudication

These are implementation-truth differences from approved prototype r28 that the
owner must adjudicate with the Linux capture packet; none is pre-approved here:

1. **Skill identity is the lowercase canonical name.** Production treats the
   lowercase-hyphen skill name as the single visible identity everywhere
   (`lease-termination-firm`, `my-nda-pass`). r28 sometimes draws title-case
   display labels (`Lease termination — firm positions`, `My NDA fast pass`)
   while its editable detail name field is the lowercase canonical name.
2. **Sharing uses searchable organization membership.** r28 draws a static
   email input, role selector, and Add row. Production uses search-as-you-type
   organization-member lookup and per-row role controls, matching the real
   member-search API; the Organization visibility radio is disabled for a
   personal-scope skill because that combination is not meaningful.
3. **Matter pins live in the matter detail rail.** r28 frames pins on a
   separate Matter settings page. Production integrates the same card into
   the existing matter detail page's right rail. Rows say “Pinned for this
   matter” rather than “Pinned by Ayu/Dewi”: the implemented pin API does not
   expose a per-pin actor label.
4. **The composer picker is compact.** r28 draws a labeled Skills pill and
   menu rows with name, description, and scope. Production uses an icon-only
   attach control and compact popover rows with name and scope only. The
   four-skill cap and New skill escape remain explicit. In the chips state,
   r28 draws the workflow chip before the skill chips plus a “2 / 4 skills”
   hint; production renders attachment chips without that numeric hint and
   currently places skill chips before the workflow chip.
5. **Catalog row affordances use production data-view conventions.** The
   implementation's Files cell is numeric where r28 writes “1 reference” /
   “2 references”, and the open row menu leads with “Run in chat” where the
   r28 menu draws Open, Duplicate, Delete.

## F10 Workflows navigation — intentional-change pending transition (2026-12-13)

Adding `Workflows` to the main sidebar between Library and Matters is the intentional
F10 workflows surface (spec §7, approved prototype r24), not a visual regression. The
insertion shifts the Matters and Platform navigation groups downward in every approved
capture whose composition visibly renders the main sidebar navigation. Following the
F9 settings-navigation precedent, affected states transition through `index.json`'s
`pending` list rather than editing baselines in place: CI captures the pending views
for owner adjudication at the F10 STOP (d) visual gate, after which the approved
captures are re-baselined through the governed pending-promotion mechanism. The sidebar-cascade
enumeration was executed when the first compose-e2e shard empirically confirmed the
insertion diffs (12 desktop-light states in shard 1, all inside the set): every desktop
light/dark variant of the states whose compositions render the main sidebar — all
indexed states except the chromeless auth/invitation/status groups (`accept-*`,
`admin-*`, `forgot-*`, `reset-*`, `sign-*`, `two-*`, `verify-*`, `not-found`) — plus
the mobile variants of `mobile-sheet-open`, the one mobile state whose composition
opens the navigation sheet (F9 precedent: mobile captures otherwise hide the
navigation). 338 variants transition to `pending` on that rule. Two corrections landed with the
merge-e2e pending gate, which requires every pending id to be capture-covered in the
compose-e2e shards: (1) the 24 `workflows-catalog-*`, `workflow-detail-*`,
`workflow-new-*`, and `workflow-share-dialog-*` variants returned to `planned` — they
are implemented but nothing captures them until T9/T10, and the gate rejects pending
ids no shard captures; they convert when their capture coverage lands. (2) The
shell states (`mobile-sheet-open`, `sidebar-collapsed`, `user-menu-open`) initially
left pending on the same reading, but the gate's "uncaptured" verdict was
shard-failure collateral — comparison failures aborted the shards before their
capture steps ran, so no pending captures uploaded. `user-menu-open-desktop-light`
then failed comparison empirically, proving these states are both captured and
cascade-affected; all twelve variants are restored to pending. The mobile cascade covers `recent-menu`'s mobile variants because the
mobile recent menu renders inside the open navigation sheet. The remaining r24 workflow states
(`chat-slash-menu-open`, `chat-composer-workflow-chip`, `chat-workflow-applied`,
`chat-quick-actions`, `quick-actions-manage`) stay `planned` until T6/T7 implement them.

## F9 memory approval states — implementation-truth notes (2026-12-11)

The eight `chat-memory-approval-*` captures are pending as first implementations. Two wire-truth differences from the r23 drawing are flagged for owner adjudication, not defects:

1. **Matter scope label is server-stamped.** r23 draws the update state's Scope value as the bare bold matter name ("PT Sinar Abadi — wanprestasi"); the hash-bound display payload the server enriches (spec S4) reads "Matter memory: PT Sinar Abadi — wanprestasi", parallel to "Personal memory". The card renders the server label verbatim because the snapshot hash covers exactly what the user approves.
2. **Shell chrome is the real implementation's.** r23 draws the update state inside a matter-navigation sidebar; the product shell keeps the standard sidebar and expresses matter binding through the header matter chip (r18), which the capture shows. The dock, field list, struck previous memory, footer expiry, and Reject/Approve pairing are the r23 contract and match element by element.

## F9 settings Memory navigation — intentional-change pending transition (2026-12-10)

Adding `Memory` to the Settings navigation is the intentional F9 personal-memory surface, not a visual regression. The insertion shifts the organization group downward in every approved capture whose final desktop composition visibly renders the Settings dialog navigation. Exactly those 11 states' desktop light/dark variants (22 captures) are in `index.json`'s `pending` list; the mobile variants are not moved because the approved mobile section captures hide the navigation after a section is selected. The 24 new `settings-memory-*` captures are pending as first implementations. Existing baselines are not edited in place: CI captures the pending views for owner adjudication and the governed pending-promotion mechanism re-baselines them after approval.

## F8 composer document picker — intentional-change pending transition (2026-12-10)

The permanent composer document picker (the paperclip) is an intentional, owner-adjudicated prototype r22 addition, not a visual regression or a revert. Every indexed state captured on the new-chat or owner-thread composer surface is therefore in `index.json`'s `pending` list (59 states, 236 variants), including dialog and menu states captured over those screens. The existing baselines are not edited in place: CI captures the pending views for owner adjudication at the F8 STOP (d) visual gate, after which the approved captures are re-baselined through the governed pending-promotion mechanism.

## F7.1 OCR/conversion states — zoom adjudication (prototype revision 20 approval, 2026-12-06)

**Viewer zoom percentage and page width are illustrative — reviewer ruling.** The zoom percentage and the page width drawn in revision-20 viewer states (`document-pdf-viewer`, `document-pdf-low-text`, `document-pdf-ocr-running`, `document-pdf-ocr-low-confidence`, `document-image-viewer`, `document-docx-preview`) are illustrative. The app keeps its F7 zoom behavior (desktop opens at the F7 default; mobile opens at fit width per #161/#172); the capture comparison treats a zoom-percentage/page-width difference inside the column as the existing interactive-zoom category, not as a defect. The viewer column geometry itself (centered bounded column, toolbar spanning it) is not covered by this adjudication — it is the approved shape.

## F7 document states (task 15) — owner rulings ahead of the packet

**Dark-mode pdf pages — owner ruling 2026-12-04: WHITE PAPER.** Pdf pages render as the original document (pdf.js default) inside the dark viewer chrome; there is no inversion feature. The prototype r19 dark-themed pages were an idealization — the prototype correction lands as a separate docs PR by the reviewer. No code change. This ruling covers the dark-theme divergence component of `document-pdf-viewer`, `document-pdf-low-text`, and `document-versions` dark variants (d-dark, m-dark); the per-variant acceptances land with the visual packet adjudication.

## F7 document states (visual fix round 2, 2026-12-05) — reviewer rulings

**Versions as a standalone view — ACCEPTED (reviewer decision).** The versions list lives at `/matters/:id/documents/:docId/versions`, reached from the document overflow menu, matching r19's `docVersions()` framing exactly. Brief line 70's "version list" is satisfied by a list reachable from the detail page. This supersedes pre-accepted class 3 below — the implementation no longer renders the versions card on every document page.

**Upload rows stay boxed — reviewer item withdrawn.** The prototype r19 `.up-row` CSS (single definition) is `border:1px solid var(--line);border-radius:10px;padding:10px 12px`; the implementation matches it exactly. The reviewer's unboxed-memory did not match the r19 source; the citation stands.

## F7 document states (visual fix round 1, 2026-12-05) — pre-accepted deviation classes

The owner ruled the first document packet "still very far from the prototype" and ordered one fix round (two at most). For the re-captured packet the owner pre-accepted these classes — everything else must match prototype r19 element by element:

1. **Dark-mode pdf pages stay white** (owner ruling 2026-12-04, recorded above).
2. **Fixture content**: real fixture PDFs, file names, and page text differ from the prototype's placeholder content (the fixture PDF renders its real pages, not r19's drawn scan lines).
3. **DOCX document page**: shows its version list where r19 draws only the preview-unavailable placeholder, because the implementation renders the versions card on every document page and r19 has no equivalent drawing.
4. **Small mobile shell offsets in F6-owned areas** (sidebar/topbar) outside the document surface.
5. **Text anti-aliasing / font-rasterization noise.**

Additional implementation-truth notes for the packet review: uploads are sequential by design (bounded memory), so `document-upload-progress` honestly shows one bar in flight with the remaining rows queued where r19 idealizes two concurrent bars; the upload batch is committed with the footer Upload action (r19's footer implies manual start — rows sit Queued under an active Upload button in the duplicate and refusals drawings, which no auto-start renders honestly).

## Comparison deviations (round 4)

Variants over the 1.5% gate that the owner accepted (`scripts/visual-compare-prototype.mjs --gate` skips the listed rows). Variant: `d` desktop, `m` mobile, `-dark` dark.

| id                              | variant | %    | reason                                                                                          |
| ------------------------------- | ------- | ---- | ----------------------------------------------------------------------------------------------- |
| two-factor                      | m       | 1.54 | owner accepted 2026-11-19 (focus ring matches; residual is the caret and a 1px text offset)     |
| two-factor                      | m-dark  | 1.52 | owner accepted 2026-11-19 (focus ring matches; residual is the caret and a 1px text offset)     |
| chat-deep-thinking              | m       | 2.06 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chat-deep-thinking              | m-dark  | 2.08 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chat-delete                     | m-dark  | 1.55 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chat-edit                       | d       | 1.84 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| chat-edit                       | d-dark  | 1.82 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| chat-rename                     | m       | 1.95 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chat-rename                     | m-dark  | 2.08 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chats-no-results                | m       | 1.66 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chats-no-results                | m-dark  | 1.66 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chats-search                    | m       | 1.53 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chats-search                    | m-dark  | 1.55 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| mobile-sheet-open               | m       | 2.77 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| mobile-sheet-open               | m-dark  | 3.00 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| onboarding-team                 | m-dark  | 1.70 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| organization-switcher-open      | m       | 3.14 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| organization-switcher-open      | m-dark  | 3.28 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| chat-copy-failed                | m       | 2.58 | owner accepted 2026-11-20 (the thread rests about 1px off; layout identical)                    |
| chat-copy-failed                | m-dark  | 2.59 | owner accepted 2026-11-20 (the thread rests about 1px off; layout identical)                    |
| settings-profile-save-failed    | m       | 1.85 | owner accepted 2026-11-20 (sub-pixel text offset only)                                          |
| settings-profile-save-failed    | m-dark  | 1.66 | owner accepted 2026-11-20 (sub-pixel text offset only)                                          |
| platform-provisioning-detail    | m       | 2.31 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-detail    | m-dark  | 2.51 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-empty     | m       | 2.97 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-empty     | m-dark  | 3.55 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-error     | m       | 2.98 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-error     | m-dark  | 3.70 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-loading   | m       | 2.30 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-loading   | m-dark  | 2.60 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-populated | m       | 2.66 | replaced in F4.3 (owner)                                                                        |
| platform-provisioning-populated | m-dark  | 3.27 | replaced in F4.3 (owner)                                                                        |
| recent-menu                     | m       | 2.67 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| recent-menu                     | m-dark  | 2.84 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| settings-appearance             | m       | 1.53 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| settings-general                | m       | 2.02 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| settings-general                | m-dark  | 1.92 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| settings-invitations            | m       | 2.81 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| settings-invitations            | m-dark  | 2.78 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| settings-members                | m       | 2.15 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| settings-members                | m-dark  | 2.11 | owner accepted 2026-11-19 (reviewer, round 5: text-rendering residuals, layout identical)       |
| settings-security               | m       | 3.26 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| settings-security               | m-dark  | 3.01 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| sign-in-form-alert              | m       | 1.55 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| sign-in-form-alert              | m-dark  | 1.55 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| toast-success                   | m       | 1.64 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| user-menu-open                  | m       | 3.77 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |
| user-menu-open                  | m-dark  | 4.00 | owner accepted 2026-11-19 (reviewer checked sheets: text-rendering residuals, layout identical) |

### F5 pending views (Task 9), CI run [45566511311](https://github.com/pahle/lexon-ai-v6/actions/runs/45566511311)

The owner accepted the 40 variants below on 2026-11-25, grouped by cause. The 16 other pending variants and all four `chats-waiting` variants are under the gate and are not listed.

**(a) 14 rows — paused-run user-message copy/edit action bar hidden** (correct per F5 spec §6.4 item 4: while a question or approval panel is open the run is paused and the bar stays hidden; the prototype still draws it, so the bar differs and the thread below it shifts). Run: https://github.com/pahle/lexon-ai-v6/actions/runs/45566511311

| id                   | variant | %    | reason                                                                                 |
| -------------------- | ------- | ---- | -------------------------------------------------------------------------------------- |
| chat-approval        | d       | 1.55 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-approval        | d-dark  | 1.59 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-approval        | m       | 4.96 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-approval        | m-dark  | 5.22 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question        | m       | 6.61 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question        | m-dark  | 6.86 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-multi  | m       | 5.93 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-multi  | m-dark  | 6.21 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-select | d       | 1.82 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-select | d-dark  | 1.82 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-select | m       | 4.88 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-select | m-dark  | 4.88 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-text   | m       | 3.00 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |
| chat-question-text   | m-dark  | 3.14 | owner accepted 2026-11-25 (paused run hides the user-message copy/edit bar, F5 §6.4.4) |

**(b) 12 rows — thread vertical offset between the user message and the thought row** (post-decision states; both sides draw the action bar, and the dominant residual is the thread sitting a few pixels off under the user message). Run: https://github.com/pahle/lexon-ai-v6/actions/runs/45566511311

| id                      | variant | %    | reason                                                                                          |
| ----------------------- | ------- | ---- | ----------------------------------------------------------------------------------------------- |
| chat-approval-approved  | m       | 2.08 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-approval-approved  | m-dark  | 2.19 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-approval-expired   | m       | 2.68 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-approval-expired   | m-dark  | 2.80 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-approval-rejected  | m       | 1.82 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-approval-rejected  | m-dark  | 1.85 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-answered  | d       | 2.01 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-answered  | d-dark  | 2.05 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-answered  | m       | 6.79 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-answered  | m-dark  | 7.12 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-dismissed | m       | 2.51 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |
| chat-question-dismissed | m-dark  | 2.59 | owner accepted 2026-11-25 (thread vertical offset between the user message and the thought row) |

**(c) 14 rows — tool row ~3px** (the tool block is about 3px taller in the app, so the tool rows and the content below them sit ~3px lower). Run: https://github.com/pahle/lexon-ai-v6/actions/runs/45566511311

| id                 | variant | %    | reason                                                                            |
| ------------------ | ------- | ---- | --------------------------------------------------------------------------------- |
| chat-tool-activity | d       | 2.47 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-activity | d-dark  | 2.55 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-activity | m       | 8.39 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-activity | m-dark  | 9.13 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-expanded | d       | 3.21 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-expanded | d-dark  | 3.27 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-expanded | m       | 3.75 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-expanded | m-dark  | 3.75 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-failed   | d       | 1.66 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-failed   | d-dark  | 1.70 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-failed   | m       | 5.65 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-failed   | m-dark  | 6.10 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-running  | m       | 2.67 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |
| chat-tool-running  | m-dark  | 2.81 | owner accepted 2026-11-25 (tool block ~3px taller; content below sits ~3px lower) |

## Review round 2 (Linux captures at 16330c5, after Tasks 35R1–35R7)

The manager compared the 43 desktop and mobile captures that have a prototype screen again. Resolved since round 1, visible in the captures: Copied state, feedback thumb and toast, Copy and Regenerate labels with the row visible on the last and stopped answer, reasoning chevrons, indented open summary, no extra pulse dot, round scroll-to-latest button, Try again on the right, reconnecting copy with icon, centered large greeting, disclaimer under the composer, composer height (128 px against 131 px), transparent dark text area, "+" for New chat, dark dim overlays without blur, Appearance cards, email in the user menu, delete copy, centered cover statement, muted form column, ink labels on error, sign-in copy, mobile thread opening at the last user message, chat title in the mobile header, no leftover focus rings.

**Still open after round 2 (proposed for the owner)**

| State                                               | Difference                                                                                                                                                                             | Proposed                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Editing a user message (`chat-edit`)                | The paragraph text is dimmed, but bold runs and list markers in the answer stay full ink, so the dimming reads as partial; prototype 17 dims everything                                | Fix: let bold text and markers inherit the muted color while editing                      |
| Edited branch (`chat-branch`)                       | The branch picker under the user message shows only on hover or focus on desktop, so the capture keeps a focus ring on "Previous branch"; prototype 18 shows the picker always visible | Fix: show the branch picker whenever a message has more than one branch; then park focus  |
| Failure (`chat-error`)                              | The header shows "Reasoning ›" because this fixture's failed answer has a reasoning summary; prototype 20 shows only the mark                                                          | Decide: keep the label when a summary exists (current rule), or hide it on failed answers |
| Mobile thread (`chat-reasoning-collapsed-mobile-*`) | An Edit (pencil) button is always visible under the user message on mobile; prototype 50 shows none                                                                                    | Decide: hide it until the message is tapped, or keep it (touch has no hover)              |
| Settings forms                                      | Labels still turn red on error (only auth forms were changed)                                                                                                                          | Decide: apply the ink-label rule to every form                                            |
| Sign in, dark                                       | The form column uses `--muted` (`#242021`), a little lighter than prototype 03                                                                                                         | Keep (token) or Decide                                                                    |

## Review round 1 (Linux captures at 598ee66)

The manager compared every review capture that has a prototype screen (45 pairs, Linux captures at 598ee66) side by side with its screen. Fixture data differences (Personal versus a team workspace, names, chat titles, dates) are not listed. "Fix" means a proposed change before goldens are locked; "Keep" means the build differs on purpose or by an earlier decision.

**Defects (the build does not do what an approved decision says)**

| State                                | Difference                                                                                  | Reason                                                                                                                                                                                         | Proposed                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Editing a user message (`chat-edit`) | The answer below the open edit is not visibly dimmed; its text stays full ink               | The muted color is set on the message root, but the Markdown wrapper (`aui-md`) sets `text-foreground` itself, so the owner-approved `text-muted-foreground` (Task 32A) never reaches the text | Fix: apply the muted color to the Markdown wrapper while editing (unit test on the rendered text color first) |
| Answer copied (`chat-copied`)        | No visible "Copied" confirmation; prototype 16 shows a red "✓ Copied" in the action row     | The capture shows the icon-only action row                                                                                                                                                     | Fix: show a visible copied state (check and "Copied")                                                         |
| Feedback given (`chat-feedback`)     | The thumbs-up is only faintly highlighted and there is no "Thanks for your feedback." toast | Same                                                                                                                                                                                           | Fix: filled thumbs-up in the red text color and the existing feedback toast                                   |

**Differences from the prototype that need a decision**

| State                                                                                                | Difference                                                                                                                                                                                                                                                                                                                                             | Reason                                                                            | Proposed                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New chat (`chat-new`, `shell-personal`, light and dark)                                              | Greeting is smaller and left-aligned over the composer; prototype 10 and 40 have a large centered serif greeting. Disclaimer sits under the starter pills; prototype puts it directly under the composer, above the pills. The composer is taller                                                                                                      | Task 18 used `text-2xl` left-aligned; Task 20 placed the pills under the composer | Fix: centered large greeting (about `text-4xl`), disclaimer under the composer, pills below it, composer height as prototype                               |
| New chat, dark                                                                                       | The composer text area has a filled inner box                                                                                                                                                                                                                                                                                                          | shadcn `Textarea` dark background (`dark:bg-input/30`)                            | Fix: transparent text area inside the composer in both themes                                                                                              |
| Answer action row (`chat-answer-actions`, `chat-reasoning-collapsed`, `chat-stopped`, `chat-branch`) | Icons only; prototype shows "Copy" and "Regenerate" labels. The row is hidden until hover on the last answer and after a stop; the prototype shows it on the last answer                                                                                                                                                                               | Task 21 and assistant-ui defaults                                                 | Fix: labels for Copy and Regenerate, row always visible on the last answer and on a stopped answer                                                         |
| Reasoning header (`chat-streaming-scroll`, `chat-reasoning-collapsed`, `chat-answer-actions`)        | Collapsed chevron points down; prototype uses a right chevron (›) when collapsed and a down chevron when open                                                                                                                                                                                                                                          | Task 26 kept the F4 chevron                                                       | Fix: › collapsed, ⌄ open                                                                                                                                   |
| Reasoning open (`chat-reasoning-open`)                                                               | The summary has no left rule; prototype 14 shows it as an indented block with a left border                                                                                                                                                                                                                                                            | Task 26 kept the F4 summary style                                                 | Fix: left rule and indent                                                                                                                                  |
| Thinking (`chat-thinking`)                                                                           | A second pulsing dot appears under "Thinking…"                                                                                                                                                                                                                                                                                                         | assistant-ui's running-message pulse (`aui-pulse`) on the empty answer text       | Fix: hide the pulse while the indicator is shown                                                                                                           |
| Scroll to latest (`chat-streaming-scroll`)                                                           | A bare arrow; prototype 13 has a round bordered button with a chevron                                                                                                                                                                                                                                                                                  | Task 21 centered the existing button                                              | Fix: round outline button                                                                                                                                  |
| Failure (`chat-error`)                                                                               | Neutral alert with a header label "Reasoning", no cause sentence, Try again below the title; prototype 20 has a red-bordered alert, a cause sentence, Try again on the right, and only the mark in the header                                                                                                                                          | Task 22A followed the plan (neutral, no cause, red reserved)                      | Keep the neutral alert and no cause (plan and LEX-DS-001 red rule); Fix: no "Reasoning" label on a failed answer without a summary, Try again on the right |
| Reconnecting (`chat-reconnecting`)                                                                   | "Reconnecting…" without the wifi icon and "Connection lost." prefix; an extra pulsing dot after the partial text                                                                                                                                                                                                                                       | Task 22A kept the existing copy                                                   | Decide: prototype copy "Connection lost. Reconnecting…" with the icon; hide the pulse                                                                      |
| Rename (`chat-rename`)                                                                               | A dialog; prototype 24 renames inline in the sidebar row                                                                                                                                                                                                                                                                                               | Task 16 (plan): rename in a dialog everywhere                                     | Keep (plan decision)                                                                                                                                       |
| Dialog and Settings overlay (`chat-rename`, `chat-delete`, `settings-*`)                             | Light overlay with a strong blur; prototypes 25, 33, 44, 45 use a dark dim overlay without blur                                                                                                                                                                                                                                                        | shadcn base-nova overlay (`bg-black/10` with backdrop blur)                       | Fix: dark dim overlay, no blur                                                                                                                             |
| Delete confirmation                                                                                  | Copy: "will be permanently deleted. This action cannot be undone."; prototype: "and all its messages will be permanently deleted. This cannot be undone."                                                                                                                                                                                              | F4 copy kept                                                                      | Decide                                                                                                                                                     |
| Settings, Appearance (`settings-appearance`)                                                         | Small previews under a "Theme" row with radio buttons; System preview is dark only. Prototype 34: three large cards (Light, Dark, split System) with labels and no radio buttons                                                                                                                                                                       | Task 28 kept the radio group and shrank the previews                              | Fix: large cards, split System preview, selection by card                                                                                                  |
| User menu (`user-menu-open`)                                                                         | The menu header shows the job title; prototype 31 shows the email                                                                                                                                                                                                                                                                                      | Task 14 put the job title under the name everywhere                               | Decide: email in the menu header (job title stays in the sidebar row)                                                                                      |
| Sign in (all variants)                                                                               | The cover statement sits at the top under the tagline; prototype 01 centers it vertically. The left column is white; prototype uses the muted gray. Copy differs: "Enter your email and password to continue." (prototype "Enter your work email and password."), "Forgot your password?" ("Forgot password?"), "Create account" ("Create an account") | Task 17 layout; auth copy kept from F2                                            | Fix: statement vertically centered, muted left column; Decide: copy                                                                                        |
| Sign in, field errors                                                                                | The field labels turn red; prototype 02 keeps labels in ink and only the border and message are red                                                                                                                                                                                                                                                    | Field error styling (`data-invalid` on the label)                                 | Fix: labels stay ink                                                                                                                                       |
| Mobile thread (`chat-reasoning-collapsed-mobile-*`)                                                  | Opens scrolled to the answer's end, so the user message and the header are above the viewport; prototype 50 and 51 start at the top. The mobile top bar shows no chat title                                                                                                                                                                            | F4 scroll-to-answer on load (carry-over row, open)                                | Decide: start at the top on load; show the chat title in the mobile header                                                                                 |
| New chat button (`chats-*`)                                                                          | Edit icon; prototype uses "+"                                                                                                                                                                                                                                                                                                                          | Lucide icon choice                                                                | Fix: "+"                                                                                                                                                   |

**Owner-approved differences (already decided)** are in the next section and the exceptions above it.

## Exceptions to the full-page pixel lock (owner decision, 2026-11-16)

| State                                               | Lock           | Reason and evidence                                                                                                                                                                                                                          | What replaces the pixel lock                                                                                                                                                                                     |
| --------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat-thinking`, `indicator-mark` (4 variants each) | `svg-snapshot` | The animating indicator is rasterized differently by Chromium between screenshots on Linux CI (max channel diff 14/255, only inside the 20×20 indicator) while its SVG markup is identical; a discarded warm-up screenshot did not settle it | Committed SVG markup snapshot per variant (`indicator-svg-snapshots.json`), byte-identical on every platform and across runs; full-page images are still captured for review, not locked                         |
| `indicator-wander` (4 variants)                     | `engine-tests` | Even with an exact run start (clock paused before the run's tree is released), the wander dots differ across runs by about 0.003–0.02 in `cx`, `cy`, `r`; within a run the markup is stable                                                  | The sequencing engine's unit tests at 100% mutation score, the geometry tests, and the timeline fixture guard (`frontend/test/indicator-capture-times.spec.tsx`); full-page images are still captured for review |
| `indicator-finished` (4 variants)                   | pixel golden   | Static mark; also has an SVG snapshot, stable across runs                                                                                                                                                                                    | Linux full-page byte check (with warm-up), plus the SVG snapshot                                                                                                                                                 |

## Differences from the prototype (`docs/design/f4.1-prototype/`)

| State                                | Prototype                                                                                   | Build                                                                                                            | Reason                                                                                                                                                                                                                                       | Disposition                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Collapsed (icon) sidebar, screen 32  | One Assistant icon; nothing shows how to reach Chats                                        | The same single Assistant icon, which **opens a small menu to the right with New chat and Chats** when activated | Keyboard reachability: with a plain icon, Chats cannot be reached without expanding the sidebar, and an existing E2E test requires New chat and Chats to stay keyboard reachable when collapsed. The screen looks like the prototype at rest | Owner informed 2026-11-15 and asked for it to be recorded here; awaiting visual review in Task 35 |
| Sign-in and account pages, screen 01 | Cover statement "Every answer names the article it rests on, so you can check it yourself." | "Read, draft, and check Indonesian law in one quiet workspace."                                                  | Owner decision 2026-11-15: the original statement describes citations, which ship in F8                                                                                                                                                      | Owner-approved; F8 restores the original statement                                                |

## F4 carry-over (`docs/references/F4-visual/deviations.md`)

Every row of the F4 ledger was marked for F4.1 polish review. Evidence is the acceptance row in `docs/references/F4.1-acceptance.md` (its "Replaced presentation assertions" section lists the changed assertions). "Resolved" means the F4.1 task implemented the target treatment and tests; the owner still judges the look on the Linux review capture (Task 35 Step 4). F4 behavior that the ledger said to preserve (shortcut binding, Cancel then Send, solid destructive fill, safe error and retry, automatic recovery) is unchanged.

| F4 row                                                           | Disposition                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| New chat, prototype 01; navigation variants (F2.1 screens 12-14) | Sidebar spacing and the "New chat" shortcut hint: resolved in Task 9 (inset sidebar, groups, hint text; acceptance row 9). Greeting full name: resolved in Task 18 ("Good morning, Ada"; row 18). Composer width and focus ring: resolved in Task 19 (row 19). **Open, composer height and the darker dark-mode inner fill:** no task targeted them; judge on `chat-new-desktop-dark` and `chat-new-desktop-light` in Step 4.                                                                                                  |
| Deep thinking on, prototype 02                                   | **Open, no task changed this.** Pressed-state styling and tooltip placement are not in any F4.1 task's assertions. Compare `chat-deep-thinking-*` with prototype 11 in Step 4 and propose a fix only if the difference is visible.                                                                                                                                                                                                                                                                                             |
| Streaming answer, prototypes 04 and 22                           | Activity indicator: resolved in Task 26 (the native dot/spinner is replaced by the brand indicator, `[data-slot="reasoning-mark"]`, with one `role="status"` run announcer; row 26; frames in `chat-thinking`, `indicator-wander`, `indicator-mark`, `indicator-finished`). The "Thought for N seconds" label is unchanged (`chat-reasoning.tsx`); its look is judged in Step 4.                                                                                                                                               |
| Completed answer, prototypes 06 and 21; streaming 04/22          | Resolved in Task 21 (headings `font-sans`, `strong` `font-semibold`, body `text-base leading-[1.75]`; row 21).                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Edit user message, prototype 08                                  | Resolved in Task 22B (edit bubble with Cancel then "Send edit", answer below; row 22B). The dimming approach changed in Task 32A by owner decision: the answer is dimmed with `text-muted-foreground`, not `opacity-50` or `inert` (row 32A).                                                                                                                                                                                                                                                                                  |
| Edited branch, prototype 09                                      | Resolved in Task 22B (branch picker moved into the assistant action row; row 22B). Duration stays absent: the fixture supplies none.                                                                                                                                                                                                                                                                                                                                                                                           |
| Stopped answer, prototype 10                                     | Resolved in Task 22A (Stopped row with icon above the action bar; row 22A). **Open, wording:** the Stopped copy and available actions may still differ from prototype screen 19; judge on `chat-stopped-*` in Step 4.                                                                                                                                                                                                                                                                                                          |
| Safe run error, prototype 11                                     | Resolved in Task 22A (one `ResponseFailed` alert, title "The response could not be completed.", outline "Try again"; row 22A). The F4 note about an expanded error card is superseded: the prototype screen 20 treatment is the alert.                                                                                                                                                                                                                                                                                         |
| Reconnecting, prototype 12                                       | Resolved in Task 22A (status inside the thread viewport after the last message; row 22A). **Open, offset:** the `-mt-8 mb-6` offset was marked "to check in the Task 35 review"; judge on `chat-reconnecting-*`.                                                                                                                                                                                                                                                                                                               |
| Thread loading, prototype 13                                     | Resolved in Task 22B (Skeleton at the top of the thread column, disabled placeholder composer beneath; row 22B).                                                                                                                                                                                                                                                                                                                                                                                                               |
| Chat actions, rename, delete, prototypes 14-16                   | Rename: resolved in Task 16 (labelled "Rename chat" dialog with Save and Cancel; the inline input that scrolled horizontally is gone; row 16). Delete: solid destructive fill kept (Task 0 `destructive-fill`, Task 8 rule; row 8). **Open, delete dialog:** the overlay is still `bg-black/10` with `backdrop-blur-xs` (`ui/alert-dialog.tsx`, vendored) and the action still says "Delete chat"; no task changed them. Also open: menu anchor dimensions. Judge on `chat-delete-*`, `chat-floating-menu-*`, `recent-menu-*`. |
| Chats history/search, prototype 17                               | Resolved in Task 27 for the heading (serif `h1`, New chat link, `Empty` states; row 27). **Open, dates and row actions:** the real locale date formatter and the row overflow actions are retained by design; judge `chats-history-*`.                                                                                                                                                                                                                                                                                         |
| Empty Chats, prototype 20; recent empty state                    | Recent empty copy: resolved in Task 27 ("No chats yet.", no "View all chats" while empty; row 27). **Open, wrapping:** the empty-Chats guidance wrapping and `Empty` dimensions; judge `chats-empty-*`.                                                                                                                                                                                                                                                                                                                        |
| Matching-message highlight, prototype 18 and thread 06           | Resolved in Task 27 (`bg-(--lexon-tint)`; row 27). **Open, excerpt:** the fixture excerpt text differs from the prototype text by design (synthetic data); judge `chats-search-*`.                                                                                                                                                                                                                                                                                                                                             |
| Mobile completed thread, prototype 06                            | **Open, accepted normalization.** The thread still scrolls to the answer on load (`chat-view.tsx` scrolls the target message into view), so the first user bubble can sit above the viewport on mobile. No F4.1 task changed it. Judge `chat-reasoning-collapsed-mobile-*` and `chat-answer-actions-mobile-*`; propose a change only if the owner dislikes it.                                                                                                                                                                 |
| Mobile Chats history, prototype 17                               | Resolved as responsive behavior: Task 27 kept the row layout, and `chat-history.spec.ts:397` asserts no horizontal overflow at the checked widths (row 27). Judge `chats-history-mobile-*` and `chats-search-mobile-*` in Step 4.                                                                                                                                                                                                                                                                                              |
| Inherited F2.1 navigation references, screens 12-14              | Resolved in Tasks 9, 11, 14 and 15 (inset sidebar and groups, team switcher, job title, chat chrome and pill; rows 9, 11, 14, 15), captured as `shell-personal`, `shell-team`, `sidebar-collapsed`, `organization-switcher-open`, `user-menu-open`, `mobile-sheet-open`, `recent-menu` (index). The collapsed-sidebar Assistant menu is a recorded owner-informed difference above. The F2.1 screens themselves are retired by `retirements.json`.                                                                             |
| No-signal completion and measured completion without summary     | No change proposed and none made. The distinct states are captured as `chat-reasoning-collapsed` and `chat-reasoning-open` (row 32A). Closed.                                                                                                                                                                                                                                                                                                                                                                                  |
| Delete confirmation, prototypes 16 light/dark                    | Resolved: the solid destructive fill at rest and hover in both themes is kept and tokenized (`destructive-fill`, Task 0; Task 8 rule, row 8). Captured in `chat-delete-*` (row 32A).                                                                                                                                                                                                                                                                                                                                           |

### Summary

19 F4 rows: 10 resolved with nothing open (Streaming answer, Completed answer typography, Edit user message, Edited branch, Safe run error, Thread loading, Mobile Chats history, Inherited navigation, No-signal completion, Delete confirmation); 7 resolved with a named sub-item to judge on the review capture (New chat, Stopped, Reconnecting, Chat actions/rename/delete, Chats history/search, Empty Chats, Matching-message highlight); 2 open (Deep thinking, Mobile completed thread).

## Owner-accepted behavior differences (F4.2 Task 6, 2026-11-20)

| id                              | difference                                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| chat-thread-loading             | The header title shows a skeleton while the chat loads, because the title is not yet known (0.62%, under the gate). Owner-accepted behavior. |
| platform-accounts               | d                                                                                                                                            | 4.12 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts               | d-dark                                                                                                                                       | 4.22 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts               | m                                                                                                                                            | 6.13 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts               | m-dark                                                                                                                                       | 6.26 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-search        | d                                                                                                                                            | 2.65 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4; the clear-x in the search input is accepted permanently) |
| platform-accounts-search        | d-dark                                                                                                                                       | 2.74 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4; the clear-x in the search input is accepted permanently) |
| platform-accounts-search        | m                                                                                                                                            | 6.48 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4; the clear-x in the search input is accepted permanently) |
| platform-accounts-search        | m-dark                                                                                                                                       | 6.67 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4; the clear-x in the search input is accepted permanently) |
| platform-accounts-filtered      | d                                                                                                                                            | 2.41 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-filtered      | d-dark                                                                                                                                       | 2.42 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-filtered      | m                                                                                                                                            | 4.59 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-filtered      | m-dark                                                                                                                                       | 4.56 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-row-menu      | d                                                                                                                                            | 4.36 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-row-menu      | d-dark                                                                                                                                       | 4.42 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-row-menu      | m                                                                                                                                            | 6.13 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-row-menu      | m-dark                                                                                                                                       | 6.26 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-no-results    | d                                                                                                                                            | 2.06 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-no-results    | d-dark                                                                                                                                       | 2.14 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-no-results    | m                                                                                                                                            | 4.17 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-no-results    | m-dark                                                                                                                                       | 4.32 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-loading       | m                                                                                                                                            | 1.89 | owner accepted 2026-11-23 (text-rendering residuals; skeleton rows follow page size)                                                                            |
| platform-accounts-loading       | m-dark                                                                                                                                       | 1.95 | owner accepted 2026-11-23 (text-rendering residuals; skeleton rows follow page size)                                                                            |
| platform-accounts-error         | d                                                                                                                                            | 1.63 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-accounts-error         | d-dark                                                                                                                                       | 1.7  | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-accounts-error         | m                                                                                                                                            | 2.65 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-accounts-error         | m-dark                                                                                                                                       | 2.83 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-accounts-invitations   | d                                                                                                                                            | 2.11 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-invitations   | d-dark                                                                                                                                       | 2.19 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-invitations   | m                                                                                                                                            | 4.12 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-accounts-invitations   | m-dark                                                                                                                                       | 4.34 | owner accepted 2026-11-23 (text-rendering residuals; mobile adds a ~2px list-top offset moved to F4.4)                                                          |
| platform-account-invite         | d                                                                                                                                            | 4.29 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small mobile dialog offset moved to F4.4)                                               |
| platform-account-invite         | d-dark                                                                                                                                       | 3.98 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small mobile dialog offset moved to F4.4)                                               |
| platform-account-invite         | m                                                                                                                                            | 6.18 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small mobile dialog offset moved to F4.4)                                               |
| platform-account-invite         | m-dark                                                                                                                                       | 6.08 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small mobile dialog offset moved to F4.4)                                               |
| platform-account-detail         | m                                                                                                                                            | 7.49 | owner accepted 2026-11-23 (relative last-active text does not wrap like the prototype fixture; ~20px shift below the meta line (approved deviation))            |
| platform-account-detail         | m-dark                                                                                                                                       | 7.61 | owner accepted 2026-11-23 (relative last-active text does not wrap like the prototype fixture; ~20px shift below the meta line (approved deviation))            |
| platform-account-disable        | m                                                                                                                                            | 5.49 | owner accepted 2026-11-23 (the dimmed record behind the dialog shifts with the approved last-active wrap deviation; the dialog itself is identical)             |
| platform-account-disable        | m-dark                                                                                                                                       | 5.03 | owner accepted 2026-11-23 (the dimmed record behind the dialog shifts with the approved last-active wrap deviation; the dialog itself is identical)             |
| platform-account-sign-out       | m                                                                                                                                            | 5.51 | owner accepted 2026-11-23 (the dimmed record behind the dialog shifts with the approved last-active wrap deviation; the dialog itself is identical)             |
| platform-account-sign-out       | m-dark                                                                                                                                       | 5.35 | owner accepted 2026-11-23 (the dimmed record behind the dialog shifts with the approved last-active wrap deviation; the dialog itself is identical)             |
| platform-organizations          | d                                                                                                                                            | 1.98 | owner accepted 2026-11-23 (text-rendering residuals, layout identical)                                                                                          |
| platform-organizations          | d-dark                                                                                                                                       | 2.08 | owner accepted 2026-11-23 (text-rendering residuals, layout identical)                                                                                          |
| platform-organizations-empty    | d                                                                                                                                            | 1.89 | owner accepted 2026-11-23 (empty-state icon is inbox not building (moved to F4.4); text-rendering residuals)                                                    |
| platform-organizations-empty    | d-dark                                                                                                                                       | 1.97 | owner accepted 2026-11-23 (empty-state icon is inbox not building (moved to F4.4); text-rendering residuals)                                                    |
| platform-organizations-empty    | m                                                                                                                                            | 2.42 | owner accepted 2026-11-23 (empty-state icon is inbox not building (moved to F4.4); text-rendering residuals)                                                    |
| platform-organizations-empty    | m-dark                                                                                                                                       | 2.52 | owner accepted 2026-11-23 (empty-state icon is inbox not building (moved to F4.4); text-rendering residuals)                                                    |
| platform-organizations-error    | d                                                                                                                                            | 1.63 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-organizations-error    | d-dark                                                                                                                                       | 1.72 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-organizations-error    | m                                                                                                                                            | 1.59 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-organizations-error    | m-dark                                                                                                                                       | 1.74 | owner accepted 2026-11-23 (text-rendering residuals; error-state padding moved to F4.4)                                                                         |
| platform-organization-provision | d                                                                                                                                            | 2.88 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small dialog offset moved to F4.4)                                                      |
| platform-organization-provision | d-dark                                                                                                                                       | 3.01 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small dialog offset moved to F4.4)                                                      |
| platform-organization-provision | m                                                                                                                                            | 5.03 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small dialog offset moved to F4.4)                                                      |
| platform-organization-provision | m-dark                                                                                                                                       | 5.82 | owner accepted 2026-11-23 (autofocus ring on a dialog field (approved); small dialog offset moved to F4.4)                                                      |

## Round 3 — prototype correction (reviewer-ruled, reference changed)

r19 used an undefined `var(--line)` for the drop-zone border, upload row border, progress
track and pdfbar/pdfpage borders, so the rendered prototype drew NO border there. Reviewer
ruling (2026-12-05T0833Z): intent is clearly a 1px hairline — fix the PROTOTYPE, not the
app. `--line` is now defined as the LEX-DS-001 border token in `prototype.src.html` and
`prototype.html` was regenerated roundtrip-verified (the only diff is the one token
definition). App and prototype now both draw the hairline; the reference itself changed
in this round, recorded here so the owner sees it.

## C1 — line-height rhythm — ACCEPTED DEVIATION (owner-ruled 2026-12-05)

r19 uses `line-height: normal` throughout; LEX-DS-001's type scale carries explicit
line-heights and the implementation keeps them. The resulting slightly looser vertical
rhythm vs r19 (e.g. dropzone ~155px proto vs ~160.6px app, upload-dialog row spacing)
is an accepted deviation: the owner explicitly tolerates these small vertical shifts
and ruled against adopting `line-height: normal` anywhere. No line-height changes.

## C2 — duplicate-choice default — OWNER-RULED 2026-12-05

r19 frames "Keep both" as the pressed default of the unresolved duplicate segment while
tested product behavior gated Upload on an explicit click. The owner ruled for the
prototype: "Keep both" is the pressed default per file and Upload is NOT gated on the
click; the user can still switch any file to "New version". Implemented: the pressed
state follows the per-file decision (pre-seeded keep_both), choice rows count as
uploadable, and the explicit-choice gate is removed.

## C3 — pdf zoom-state composition — ACCEPTED BY DESIGN (reviewer-ruled 2026-12-05)

The app's pdf viewer opens fit-width on mobile and 100% on desktop, while r19
frames static 41–50% multi-page thumbnail zoom compositions. This divergence is
accepted by design: static HTML cannot model zoom logic, so the prototype's
framing is not implementable intent, and the white paper is owner-ruled. The
mobile captures correctly show the fit-width readout active with the page
fitting the container. Presented honestly in the owner packet; no code change.

## Accepted micro-deviations — reviewer-ruled 2026-12-05 (owner-delegated adjudication)

- Versions view hides pagination chrome when a single page exists; r19 frames
  the pager always, but hiding a useless pager is correct UX — accepted.
- The upload dialog carries a close X that r19 omits — an accessibility
  addition — accepted.

## F8 — r22 citation baselines invalidated and returned to pending (2026-12-10)

The 30 r22 citation/search/composer/viewer variants first promoted at the F8 STOP (d)
governed promotion (411dea22) were captured by a nondeterministic harness: fixture
document names embedded random run suffixes visible in the UI, and captures could fire
before the answer run reached terminal streaming state. Byte comparison against the
now-deterministic harness output (two consecutive capture runs, 36/36 byte-identical)
shows 30 of the 36 promoted variants do not match what CI will reproducibly produce;
the remaining 6 mobile variants are byte-identical and stay promoted. The 30 are
returned to `pending` here for deterministic CI recapture; re-promotion proceeds under
the same owner STOP (d) adjudication, whose design approval is unaffected — this is a
capture-mechanics correction, not a design change. Harness fix in the same branch.

## F8 — document-viewer-citation-jump: owner-ruled highlight semantics + fixture composition (STOP (d), 2026-12-09/10)

Two owner-approved intentional deviations mean the prototype comparison for all four
`document-viewer-citation-jump` variants exceeds the 1.5% reference threshold by design:

1. **Highlight rendering** — the implementation follows the STOP (d) Option (i) ruling:
   constant multiply-blended fill with the prototype's box-shadow ring keyframes and no
   opacity keyframes, so the cited passage is 100% legible at rest. The static r22 frame
   depicts one animation phase of the pulse; the implemented resting state is a
   legibility-first reinterpretation the owner explicitly approved after capture evidence
   surfaced the original opaque-overlay defect.
2. **Fixture composition** — per the same ruling the state uses a realistic multi-page
   multi-chunk agreement jumping to page ≥2 (page 3 of 4 in captures), so the visible
   page content, chrome, and jump target diverge from the prototype's static first-page
   framing by intent.

Both deviations were adjudicated at STOP (d) with the implementation then verified in
the regenerated capture (cited passage fully legible through the multiply tint). No
further action; recorded so the >1.5% prototype-compare numbers are not re-read as
regression signal.

## F10 T6 — composer workflow picker (intentional change, transition)

The T6 composer integration adds the workflow picker button to the composer
toolbar beside the document picker in both composers, exactly per the approved
prototype r24 contract. Every capture whose view renders the composer carries
the new chrome. The empirical failures are mobile-only: on mobile widths the
toolbar reflows, while desktop keeps the button inside the existing flex row
below the comparison threshold. Following the F6/F9 sidebar precedent, the
intentionally affected implemented variants — mobile variants of the `chat-*`,
`shell-*`, and `indicator-*` view families, both themes, 104 variants —
transition to `pending` for capture and owner adjudication at STOP (d); the
dark-theme variants that still pass convert along so adjudication sees the
complete unaffected comparison. Desktop variants of the same families convert
on the same rule after `chat-deep-thinking-desktop-light` proved the button
lands outside tolerance in some desktop layouts, and the family audit adds
`matter-chat` (the matter-scoped composer) and `sidebar-collapsed` (whose
capture frames the workspace content with the composer) — 212 variants in
total. Composer-free captures (`chats-*` lists, library, matters, settings,
platform, documents, menu-open overlays) are unaffected and keep their
regression protection. No baselines are edited in place; promotion
happens only after owner sign-off in the governed re-baseline step.
||||||| parent of 6c4054cc (F10 T7: retire the static starter pills — e2e and capture migration)

## F10 T7 — starter pills retired (intentional change, transition)

The static F4.1 starter pills are replaced by endpoint-backed quick actions
per the approved prototype r24. The successor states `chat-quick-actions`
(pill row at rest) and `chat-composer-workflow-chip` are registered from r24
and gain capture coverage with T9/T10, converting `planned` → `pending` then.

Correction recorded in the pill-swap entry below: the `chat-starter-pill`
state itself is NOT retired — rereading r24 shows it captures the
template-insertion mechanics (inserted prompt with bracketed placeholders),
which quick actions still produce. The first-pass retirement misread the
state as the static pill row; the index entries are restored as `planned`
and return to `pending` with the insertion-state capture.

## F10 T7 quick-actions pill swap

The T7 quick actions replace the static starter-prompt pills on the new-chat
surface with the dynamic quick-action row (spec §11, prototype r24). Every
capture whose frame includes the new-chat composer area pixels-diffs against
the pre-F10 goldens. Most pill-bearing states already transitioned to
`pending` under the T5/T6 cascades; the audit of the remaining compared
surface converts the four families whose frames still show the composer area
behind or beside their overlays — `recent-load-failed` (proven by pixel
diff), `organization-switcher-open`, `user-menu-open`, and
`mobile-sheet-open`, both viewports and themes, 16 variants — to `pending`
for capture and owner adjudication at STOP (d). Thread-surface states carry
HEAD
no pill row and stay compared. The four `chat-starter-pill-*` states
capture the template-insertion mechanics — composer carrying an inserted
prompt with bracketed placeholders — which quick actions still produce,
so the state is product-real. A first-pass retirement misread the state
as the removed static pill row; the entries are restored as `planned`
(the prototype parity spec enforces an exact index match) and return to
`pending` when the T10 capture block renders the insertion through a
quick action. The retired approval/baseline artifacts stay retired: a
fresh capture supersedes them at promotion.
||||||| parent of d3f6af61 (F10 T10: workflow-surface visual captures + planned-to-pending conversion)
no pill row and stay compared. The four retired `chat-starter-pill-*` states
are removed across all governance artifacts (index, approval images,
baseline manifest, golden files) because the static surface no longer
exists; the retirement itself is owner-adjudicated at STOP (d).
no pill row and stay compared. The four retired `chat-starter-pill-*` states
are removed across all governance artifacts (index, approval images,
baseline manifest, golden files) because the static surface no longer
exists; the retirement itself is owner-adjudicated at STOP (d).

## F10 T10 workflow-surface captures

The six approved prototype-r24 states of the workflows surface —
`workflow-new`, `workflows-catalog-empty`, `workflows-catalog-populated`,
`workflow-detail-readonly`, `workflow-detail-editor`, and
`workflow-share-dialog`, four variants each — were enumerated `planned`
before implementation and never converted when the surface landed, a
bookkeeping gap the T10 capture assembly surfaced. The capture blocks in
`brand-visual-workflows.spec.ts` render each state against the deterministic
curated built-in set plus API-seeded personal rows, and the 24 variants
transition to `pending` for capture and owner adjudication at STOP (d).

## F10 T10 composer quick-action captures

The six composer quick-action states — `chat-quick-actions` (pill row at
rest), `quick-actions-manage`, `chat-slash-menu-open`,
`chat-composer-workflow-chip`, `chat-starter-pill` (the template-insertion
mechanics, produced by clicking a template-carrying quick action), and
`chat-workflow-applied` (real-stack: the backend persists the application
transactionally when a workflow id attaches at chat create) — gain capture
blocks in `brand-visual-quickactions.spec.ts` against real identity and the
deterministic curated defaults, and their 24 variants transition `planned`
→ `pending` for owner adjudication at STOP (d). After this wave the only
remaining `planned` state is `library-upload-collision`, which is genuinely
unimplemented.

## F18 lifecycle navigation and deletion visibility — intentional-change pending transition (2026-12-13)

Adding `Personal export` under Account and `Retention` under the organization group is the intentional F18 retention/deletion/export surface (approved prototype r27), not a visual regression. The insertion shifts the Settings navigation in every approved capture whose final desktop composition visibly renders that navigation: 35 states × desktop light/dark = 70 captures. Mobile variants of navigation-only states are not moved because the approved mobile section captures hide the navigation after a section is selected.

Three existing Settings states also gain F18 deletion controls independent of viewport: `settings-security` (account deletion), `settings-matters` (the row menu's legal-hold action), and `settings-general` (organization deletion). Their mobile light/dark variants are therefore pending as well; their desktop variants are already included in the navigation cascade. `platform-organization-active` gains the operator-visible deletion-job row in every viewport/theme, so all four variants are pending. The total pending transition is 80 captures. Existing baselines are not edited in place: CI captures the pending views for owner adjudication at the F18 STOP (d) visual gate, after which approved captures are re-baselined through the governed pending-promotion mechanism.

## F18 STOP (d) accepted presentation deviations (2026-12-13)

The owner adjudicated the retention-warning and organization-deletion mobile captures conformant after pixel inspection, with three presentation-only deviations accepted because information and action parity are preserved:

1. `settings-retention-warning` formats dates in the implementation locale style (`Dec 12, 2026`) rather than the prototype's day-first style (`12 Dec 2026`).
2. The warning state renders the deletion date as inline text (`Deletes Dec 19, 2026`) rather than the prototype's pill badge; the exact date remains visible beside each affected item.
3. The organization-deletion confirmation uses the established Lexon mobile stacked full-width destructive/cancel buttons instead of the prototype's outdated side-by-side mobile buttons, matching the F10 mobile pattern.

## F18 deletion-executor architecture — accepted implementation deviation (2026-12-13)

The owner approved the STOP (c) disclosure that production lifecycle deletion converges through the shared transactional `admitLifecycleDeletion`/`appendLifecycleLedgerV2` lane plus resource-specific asynchronous cleanup workers, rather than a fully generalized TypeScript handler-registry executor. `LifecycleDeletionService` remains a narrow document-focused seam. This is an accepted implementation-shape deviation because the invariant end state is preserved: one transactional admission+ledger lane, idempotent resumable cleanup, fail-closed legal holds, and physical object/stream/cache/export cleanup without silent drops.
