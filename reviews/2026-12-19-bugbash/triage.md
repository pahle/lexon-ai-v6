Berikut triase read-only; saya tidak mengubah repository atau menulis file. Ringkasan tetap dalam English agar siap dipakai di brief/ledger.

**Interpretasi yang dipakai**

- Untuk bug yang sudah diperbaiki di **H1**, kolom owner berisi slice yang harus mempertahankan regression coverage jangka panjang; H1 tetap immediate fix-nya.
- `C1-Fn` di kolom duplicate berarti defect yang sama sudah tercatat sebagai finding/fix-in-flight pada review C1.
- **H2 sengaja sempit**: hanya P0/P1 di area chat yang sedang menjadi core-repair, tidak tercakup C1/F/C2 saat ini, dan bukan bagian eksplisit redesign V2–V6. Bug P1 di memory/tabular/settings tetap dimiliki V3/V4/V6 atau `NEW→slice` karena surface-nya memang masuk redesign besar.
- `NEW→slice` berarti semantics produknya belum ada di brief. Typo, polish, dan implementasi UX kecil yang sudah berada dalam gate slice tidak otomatis saya masukkan sebagai NEW.

## 1. Triage table

| Bug ID | Severity | One-line summary | Duplicate of | Owner | Brief ref |
|---|---:|---|---|---|---|
| bb1-001 | P1 | Matter creation returns 201 but the UI reports failure. | bb2-001; OB-008 (H1) | V2 | V2 #4, #6 |
| bb1-002 | P1 | Retry/double-submit creates duplicate matters. | bb2-002; OB-008 (H1) | V2 | V2 #6 |
| bb1-003 | P0 | Composer document chip is not serialized into the send payload. | C1 in-flight upload path | C1 | C1 #12 |
| bb1-004 | P1 | Sent/edit message state loses the attached document. | C1-F1 in flight | C1 | C1 #1, #12 |
| bb1-005 | P0 | Assistant cannot see or cite the attached lease. | C1-F1 in flight | C1 | C1 #1, #6 |
| bb1-006 | P1 | Ready/indexed document returns no search matches. | bb1-042; C1-F7 in flight | C1 | C1 #4–#6 |
| bb1-007 | P1 | Search result rows are duplicated in the activity timeline. | OB-006 | C2 | C2 #30 |
| bb1-008 | P2 | Search statuses are scattered across the activity timeline. | OB-006 | C2 | C2 #30 |
| bb1-009 | P2 | Stopped response is simultaneously labelled “Answer complete”. | — | C2 | C2 #30 |
| bb1-010 | P2 | Copy is enabled for an empty stopped answer but silently no-ops. | — | C2 | C2 #29 |
| bb1-011 | P2 | Thumbs-up feedback is accepted for an empty stopped answer. | — | NEW→C2 | — |
| bb1-012 | P2 | Chat GETs and identity requests repeat redundantly in bursts. | Canonical for bb2-043/bb3-004 identity polling | NEW→F | — |
| bb1-013 | P1 | Two concurrent SSE subscriptions open for one run. | — | H2 | — |
| bb1-014 | P2 | Composer controls lack pointer cursor affordance. | — | C2 | C2 #33 |
| bb1-015 | P2 | Quick-action pills lack pointer cursor affordance. | — | C2 | C2 #35 |
| bb1-016 | P2 | Question options lack pointer/hover affordance. | OB-001 (H1) | C2 | C2 #32 |
| bb1-017 | P2 | Icon-only attach buttons expose no tooltips/names. | — | C2 | C2 #33 |
| bb1-018 | P2 | Deep-thinking tooltip collides with the disclaimer area. | — | C2 | C2 #33 |
| bb1-019 | P2 | Disabled Send still looks like an enabled primary action. | — | C2 | C2 #33 |
| bb1-020 | P1 | Workflow picker arrow keys cannot move selection. | — | C2 | C2 #24 |
| bb1-021 | P2 | Fifth skill is silently disabled without limit explanation. | — | NEW→C2 | — |
| bb1-022 | P1 | Workflow/skill chips persist after send and may be reused unintentionally. | — | H2 | — |
| bb1-023 | P1 | Question dock pushes composer controls below a 720px viewport. | — | C2 | C2 #32 |
| bb1-024 | P1 | Question radio options ignore arrow/Home/End keys. | — | C2 | C2 #32 |
| bb1-025 | P1 | Option selection auto-advances and drops focus to `BODY`. | — | C2 | C2 #32 |
| bb1-026 | P2 | Free-text answer input has no submit control or Enter hint. | — | C2 | C2 #32 |
| bb1-027 | P0 | Escape in a free-text draft dismisses the whole question dock. | — | C2 | C2 #32 |
| bb1-028 | P0 | Unanswered questions are falsely recorded as answered. | bb1-027 | C2 | C2 #32 |
| bb1-029 | P1 | Failed run shows both failure alert and “Answer complete”. | Canonical for bb1-044 | C2 | C2 #30 |
| bb1-030 | P2 | Repeated quick-action click appends the same template twice. | — | C2 | C2 #35, #36 |
| bb1-031 | P2 | Switching quick actions mixes prompt text and silently swaps context. | — | C2 | C2 #35 |
| bb1-032 | P1 | Quick-action reordering is mouse-only. | — | C2 | C2 #36 |
| bb1-033 | P1 | Chat-list search neither filters nor shows an empty state. | — | C2 | C2 #38 |
| bb1-034 | P1 | Chat-list row still says “Waiting for you” after failure/stop. | — | H2 | — |
| bb1-035 | P2 | Rename title limit is revealed only after submit. | — | NEW→C2 | — |
| bb1-036 | P1 | Regenerate creates a malformed non-question with no options. | — | H2 | — |
| bb1-037 | P1 | Branch pager cannot return to the original branch. | — | H2 | — |
| bb1-038 | P0 | Regeneration drops original document/workflow context. | — | H2 | — |
| bb1-039 | P2 | Run simultaneously says “Thinking” and “Waiting for you”. | — | C2 | C2 #32 |
| bb1-040 | P2 | Whitespace-only edit Save silently does nothing. | — | NEW→C2 | — |
| bb1-041 | P1 | Matter chat asks the user for an internal matter UUID. | C1-F7 in flight | C1 | C1 #1 |
| bb1-042 | P1 | Ready matter document is not found by matter-document search. | bb1-006 | C1 | C1 #4–#6 |
| bb1-043 | P1 | Correct manually entered matter UUID is accepted, then the run fails. | C1-F7 in flight | C1 | C1 #1, #5 |
| bb1-044 | P1 | Failed matter run also says “Answer complete”. | bb1-029 | C2 | C2 #30 |
| bb1-045 | P2 | Matter-chat title remains the raw first message. | — | NEW→C2 | — |
| bb1-046 | P1 | No Share action exists despite the “Shared with me” tab. | — | C2 | C2 #37 |
| bb1-047 | P2 | Double-clicking delete sends a second DELETE and console 404. | — | NEW→C2 | — |
| bb1-048 | P2 | Mobile composer icon targets are below touch-size guidance. | — | C2 | C2 #33 |
| bb1-049 | P1 | Sticky mobile question dock obscures transcript rows. | — | C2 | C2 #32 |
| bb1-050 | P1 | Intentional Shift+Enter line break collapses in the user bubble. | — | H2 | — |
| bb1-051 | P2 | Trivial run exposes “Thought for 0 seconds”. | — | C2 | C2 #30 |
| bb2-001 | P0 | Matter creation returns 201 but UI reports failure. | bb1-001; OB-008 (H1) | V2 | V2 #4, #6 |
| bb2-002 | P0 | Retry/double-click creates duplicate matters. | bb1-002; OB-008 (H1) | V2 | V2 #6 |
| bb2-003 | P1 | Verification link returns raw `AUTH_UNAVAILABLE` JSON/503. | — | V6 | V6 #2 |
| bb2-004 | P1 | Matters Load more/pagination/page-size state is inconsistent. | — | V2 | V2 #2, #36 |
| bb2-005 | P0 | Matter rename PATCH succeeds but UI reports failure and stays stale. | — | V2 | V2 #16 |
| bb2-006 | P0 | Delete-matter warning omits documents/folders/versions. | — | V2 | V2 #3; bugfix #1 |
| bb2-007 | P0 | Empty matter deletion fails with server-side 400 `chatCount`. | — | V2 | V2 #3; bugfix #1 |
| bb2-008 | P1 | Delete-matter 400 produces no dialog feedback. | — | V2 | V2 #3; bugfix #1 |
| bb2-009 | P2 | Matter member add accepts arbitrary text with no search/validation feedback. | — | NEW→V2 | — |
| bb2-010 | P1 | Inherited matter legal hold is not reflected until reload. | — | NEW→V2 | — |
| bb2-011 | P2 | Matter documents lack a direct New folder control. | — | V2 | V2 #11 |
| bb2-012 | P1 | Matter folders cannot be renamed. | — | V2 | V2 #11 |
| bb2-013 | P2 | Hidden file input creates an extra nearly invisible focus/screen-reader stop. | — | V2 | V2 #19 |
| bb2-014 | P2 | Disabled upload button still looks enabled. | — | V2 | V2 #19 |
| bb2-015 | P1 | Upload batch has no per-file remove control. | — | V2 | V2 #19 |
| bb2-016 | P0 | Upload started inside a folder lands at matter root. | — | V2 | V2 #18, #19 |
| bb2-017 | P1 | “Keep both” duplicate files have indistinguishable identical names. | — | V2 | V2 #19 |
| bb2-018 | P1 | Document row/name does not open the document. | — | V2 | V2 #13 |
| bb2-019 | P1 | Current user is shown as “Former member” immediately after upload. | C1-F20 in flight | C1 | C1 #14 |
| bb2-020 | P2 | Mobile folder card says “1 direct documents”. | — | V2 | V2 #11 |
| bb2-021 | P2 | “Show more” appears under an untruncated short instruction. | — | V2 | — |
| bb2-022 | P1 | Save version with no edits causes a false 409 conflict. | — | V2 | V2 #25 |
| bb2-023 | P1 | Reload latest does not clear the conflict banner. | — | V2 | V2 #25 |
| bb2-024 | P1 | Saving a version replaces the editor with plain processing text. | — | V2 | V2 #22, #25 |
| bb2-025 | P2 | Processing completion returns the user to read-only mode. | — | V2 | V2 #25 |
| bb2-026 | P0 | DOCX/PDF export URL omits `/api` and navigates to a 404. | — | V2 | V2 #25 |
| bb2-027 | P1 | Versions page does not poll processing state through to Ready. | — | V2 | V2 #22, #28 |
| bb2-028 | P2 | Same-day versions show only the date, not time. | — | V2 | V2 #28 |
| bb2-029 | P1 | Version rename consistently fails with 409. | — | V2 | V2 #28; bugfix #13 |
| bb2-030 | P1 | Move dialog starts with unavailable current location and no destination. | — | V2 | V2 #15; bugfix #6 |
| bb2-031 | P1 | Move dialog’s advertised keyboard selection does not work. | — | V2 | V2 #15; bugfix #6 |
| bb2-032 | P2 | Moving to the current location is allowed as a successful no-op. | — | V2 | V2 bugfix #6 |
| bb2-033 | P2 | Empty new-folder creation silently does nothing. | — | V2 | V2 bugfix #6 |
| bb2-034 | P2 | Move root has contradictory “Matter documents”/“Library root” labels. | — | V2 | V2 bugfix #6 |
| bb2-035 | P1 | Legal-hold delete warning appears only after destructive confirmation. | — | V2 | V2 #3 |
| bb2-036 | P1 | Library empty state offers no upload path. | bb3-010; C1 in-flight | C1 | C1 #13 |
| bb2-037 | P2 | Unsaved Library folder draft is counted as persisted. | — | V2 | V2 #36 |
| bb2-038 | P1 | Template scan status appears stuck until manual reload. | — | V2 | V2 #22 |
| bb2-039 | P1 | Template preview exposes metadata but no template content. | — | V2 | V2 #35 |
| bb2-040 | P1 | Copy-to-matter success gives no confirmation or destination feedback. | — | V2 | V2 #34 |
| bb2-041 | P2 | Copy-to-matter rows lack pointer/hover affordance. | — | V2 | V2 #34 |
| bb2-042 | P2 | Same-named matters are indistinguishable in the copy picker. | — | V2 | V2 #34 |
| bb2-043 | P2 | `/api/identity` is fetched 8+ times around one simple action. | bb1-012 identity half; bb3-004 | NEW→F | — |
| bb3-001 | P1 | Password placeholder bullets make an empty sign-up field look pre-filled. | — | V6 | V6 #1 |
| bb3-002 | P2 | Create-team slug validation exposes raw Zod copy. | — | V6 | V6 #18; F error #1/#4 |
| bb3-003 | P2 | Onboarding pending-invitations area renders blank with no empty state. | — | V6 | V6 #18 |
| bb3-004 | P2 | Onboarding repeatedly fetches `/api/identity` in bursts. | bb1-012 identity half; bb2-043 | NEW→F | — |
| bb3-005 | P1 | Transient identity failure resets onboarding to step 1. | — | V6 | V6 #18 |
| bb3-006 | P2 | Clicking the current organization neither closes the menu nor explains state. | — | V6 | V6 #39 |
| bb3-007 | P2 | Team slug is not suggested from the team name. | — | NEW→V6 | — |
| bb3-008 | P2 | Workspace Create-team form lacks onboarding slug guidance/placeholders. | — | NEW→V6 | — |
| bb3-009 | P1 | Team sidebar Library links remain hard-coded to personal-library routes. | — | V2 | V2 #31 |
| bb3-010 | P2 | Firm-library empty copy promises document upload but only offers New folder. | bb2-036 | C1 | C1 #13 |
| bb3-011 | P2 | Profile Save is enabled and sends a no-op PATCH when clean. | — | NEW→V6 | — |
| bb3-012 | P2 | Sidebar user button accessible name duplicates the user’s name. | — | V6 | — |
| bb3-013 | P2 | Change-password step-up shows 2FA inputs even when 2FA is off. | — | V6 | V6 #10 |
| bb3-014 | P1 | Features settings panel is completely empty when no optional feature is available. | OB-004 (H1) | V6 | V6 #19 |
| bb3-015 | P1 | Double-clicking Add memory creates duplicate memories. | — | NEW→V4 | — |
| bb3-016 | P2 | Memory row icon buttons lack pointer cursor and tooltips. | — | V4 | V4 #29 |
| bb3-017 | P1 | Memory row deletion happens immediately with no confirmation/undo/feedback. | — | NEW→V4 | — |
| bb3-018 | P2 | Clear-all copy says “all 1 personal memory”. | — | V4 | V4 #29 |
| bb3-019 | P1 | Double-clicking export causes a false error while archive is building. | — | V6 | V6 #36 |
| bb3-020 | P1 | Invalid invitation email gets red styling but no validation text. | — | V6 | V6 #17 |
| bb3-021 | P1 | Invitation expiry copy says 7 days but displays 14 days. | — | NEW→V6 | — |
| bb3-022 | P2 | Settings → Matters with zero matters renders only blank table chrome. | — | V6 | V6 #13; F states #2 |
| bb3-023 | P2 | Empty reviews list repeats the same title and description. | — | V3 | V3 #2; F states #2 |
| bb3-024 | P1 | Empty review allows a meaningless 0×0 run. | Canonical for bb3-025 | NEW→V3 | — |
| bb3-025 | P1 | Empty run POSTs, returns 422, and shows only a vague error. | bb3-024 | NEW→V3 | — |
| bb3-026 | P2 | Add-column output types expose raw lowercase enum-like labels. | — | V3 | V3 #14 |
| bb3-027 | P2 | Old run error persists after later unrelated success/dialogs. | — | V3 | V3 #26 |
| bb3-028 | P1 | No-indexed-documents picker gives no upload/indexing path forward. | — | V3 | V3 edge #2 |
| bb3-029 | P2 | Empty review can export an empty XLSX without warning. | — | NEW→V3 | — |
| bb3-030 | P1 | XLSX export toast uses a hard-coded/example filename. | — | V3 | V3 #37 |
| bb3-031 | P1 | Add-documents dialog leaks background interaction and ignores Escape. | — | V3 | V3 #10, #16 |
| bb3-032 | P2 | Invalid share email is treated as a membership problem. | — | F | F share #2, #4 |
| bb3-033 | P2 | Empty Share submit silently does nothing. | — | F | F share #2, #3 |
| bb3-034 | P2 | Share dialog renders a blank People section even for the owner. | — | F | F share #2 |
| bb3-035 | P2 | Built-in workflow copy says “a Indonesian PT/PT PMA”. | — | V4 | V4 #13 |
| bb3-036 | P2 | Skills list uses machine slugs as primary display names. | — | V4 | V4 #16 |
| bb3-037 | P2 | Workflow/skill tables over-truncate names/descriptions on desktop. | — | V4 | V4 #17 |
| bb3-038 | P1 | New-skill required fields show invalid styling but no validation text. | — | V4 | V4 #18; F error #1/#4 |
| bb3-039 | P2 | Mobile review status truncates away the pending-count message. | — | V3 | V3 edge #8 |
| bb3-040 | P2 | Mobile review grid is clipped without a clear horizontal-scroll affordance. | — | V3 | V3 edge #8 |

## 2. H2 list, grouped by area

### Chat runtime and composer

1. **bb1-013 — duplicate SSE subscriptions**
   > Send one message and inspect network requests to `/api/runs/<id>/events`.

   Expected: exactly one SSE subscription per active run. Actual: two concurrent subscriptions.

2. **bb1-022 — one-shot workflow/skill attachments remain after send**
   > Attach a workflow and several skills, send the message, then inspect the composer.

   Expected: one-shot attachments are consumed/cleared. Actual: chips remain and can be reused unintentionally.

3. **bb1-050 — multiline user messages render as one line**
   > Type `first`, press Shift+Enter, type `second`, send.

   Expected: user bubble preserves the intentional line break. Actual: rendered bubble visually collapses it to `first second`.

### Chat status and regeneration

4. **bb1-034 — chat-list status is stale after terminal failure/stop**
   > Put a workflow chat into failed/stopped state, then open `/chats`.

   Expected: list status reflects failed/stopped/complete state. Actual: row still says “Waiting for you”.

5. **bb1-036 — regeneration creates malformed questions**
   > In the workflow chat, click **Regenerate answer** after a failed answer.

   Expected: coherent questions or replacement answer. Actual: “Question 1 of 2” is an explanatory statement with no options.

6. **bb1-037 — regenerated branch cannot navigate back**
   > After regenerate, inspect the `2 / 2` branch pager.

   Expected: Previous branch is enabled. Actual: Previous and Next are both disabled.

7. **bb1-038 — regeneration loses document/workflow context**
   > Regenerate a workflow answer that originally had document/workflow context.

   Expected: regeneration preserves original attachments/workflow context. Actual: the new run cannot see the lease and searches unrelated libraries/workflows.

## 3. NEW items to add to briefs

### Add to C2 — chat parity

- **bb1-011:** define when answer feedback is enabled; empty/stopped answers must not accept feedback.
- **bb1-021:** communicate the four-skill attachment limit with a visible counter and disabled reason.
- **bb1-035:** enforce/communicate chat-title length before submit with a live counter or inline validation.
- **bb1-040:** define whitespace-only edit validation with disabled Save or visible error feedback.
- **bb1-045:** matter chats need the same concise semantic title generation as workspace chats.
- **bb1-047:** destructive chat delete must lock repeated submission/idempotently handle double-click.

### Add to F — foundation

- **bb1-012 / bb2-043 / bb3-004:** define shared identity/session fetch caching, polling budgets, and redundant-request deduplication; include chat-list polling as a consumer of the shared rule.

### Add to V2 — matters, documents and Library

- **bb2-009:** matter member picker needs search loading/no-match states and validation before Add.
- **bb2-010:** inherited legal-hold state must invalidate/update open document rows without a full reload.

### Add to V3 — tabular review

- **bb3-024 / bb3-025:** running a review must be blocked client- and server-side until at least one document and one column exist; errors must name the missing prerequisite.
- **bb3-029:** define empty-review export behavior: disable export or require explicit warning/confirmation that the workbook has no results.

### Add to V4 — workflows, skills, quick actions and memory

- **bb3-015:** memory creation must lock submit and/or be idempotent under double-click.
- **bb3-017:** memory deletion needs destructive confirmation, undo, or equivalent explicit feedback semantics.

### Add to V6 — platform and governance

- **bb3-007:** team creation should suggest an editable slug from the team name.
- **bb3-008:** workspace Create team and onboarding team forms must share the same slug helper text and placeholders.
- **bb3-011:** settings forms need dirty-state semantics: clean forms should disable Save or explain that nothing changed.
- **bb3-021:** invitation lifetime configuration, copy, and displayed expiry date must agree.

No bug mapped uniquely to **V5**; the reports did not exercise the Word add-in surface.
