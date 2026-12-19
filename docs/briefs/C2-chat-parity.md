# C2 — Chat parity

| | |
|---|---|
| Depends on | C1 (documents in chat), F6 chat, F12 subagents, F13 activity/questions, F14 editor |
| Architecture | LEX-ARC-001 §§4.3, 4.5–4.7, 5.2, 5.6, 6.2, 10 |
| Stack | LEX-TS-001 §§2, 4, 6 |
| Design system | LEX-DS-001 §§2–6; use `frontend/DESIGN.md` from `origin/impeccable-context` if it is not yet on `main` |
| Visual target | Behavior parity, not pixel cloning; existing pixel baselines are regression-only |

## Goal

An Indonesian advocate can use chat as a drafting and review workspace: generate a valid DOCX or XLSX deliverable, inspect every proposed edit before approving it, review individual tracked changes, open the cited passage beside the conversation, quote part of an answer into the same or a second chat, choose an allowed model and effort, and copy or share the result without losing citations. Every path must be permission-aware, durable across reloads, accessible by keyboard and screen reader, and honest when generation, retrieval, sharing, or review fails.

## Users and permissions

- **Chat owner:** full use of the chat; may approve write operations when they also hold editor/owner access to the target document; may share/revoke standalone chats.
- **Matter owner/editor:** may generate artefacts in the matter, approve edits, accept/reject resulting changes, and download artefacts they can access.
- **Matter reader or shared-chat recipient:** may read the shared chat and open artefacts only when document/matter permissions independently allow it; write and approval controls are absent or disabled with a truthful explanation.
- **Legal hold:** never blocks reading, but blocks AI edits, per-change decisions, drafts, and generated writes that would mutate held matter/document content.

## Process for this slice

1. Build behavior first. Do not revise a prototype or chase pixel equality.
2. Freeze shared contracts and migrations before parallel UI work; the lead owns that integration seam.
3. Implement in parallel tracks with disjoint file ownership.
4. Every behavior needs the lowest useful regression test; security, concurrency, and stream-resume behavior need backend/integration coverage.
5. The merge gate is behavioral plus the side-by-side golden-path verdict below. Pixel baselines only catch regressions in unchanged surfaces.

## In scope

### Legal artifacts (owner OB-010)

0. **Artifact model.** Every deliverable the assistant produces is a typed, versioned legal artifact, not a loose file. It has a type (Word document, spreadsheet, PDF view, and, in C2.1, structured legal views), a title, a container (matter or personal Library), lineage to the run and message, and an ordered version history. Asking the assistant to change it ("ubah pasal 5 menjadi 30 hari") creates a new version of the same artifact with a visible diff, instead of a new file. Artifacts open in the document side panel (#16), can be edited there with the right editor (F14 for Word, a grid for spreadsheets, the viewer for PDF), downloaded, renamed, and saved or moved through normal document management. No arbitrary HTML or script artifacts: artifact types are fixed and rendered by Lexon components, because client documents are confidential.

### Generated deliverables and artefact cards

1. **DOCX generation from chat (M1-049).** A request for a Word deliverable invokes a server-side generation tool rather than answering that chat cannot produce files. The tool accepts structured title, sections, paragraphs, tables, citations, and optional style instructions; generates deterministic valid OOXML with the approved `docx` library; validates it; stores it encrypted as a document/version; processes it for search/citation; records audit and lineage to the run/message.
2. **XLSX generation from chat (M1-050).** A spreadsheet request invokes a separate server-side workbook tool using ExcelJS. It supports multiple named sheets, cell values, formulas, number/date formats, widths, frozen/header rows, and basic styles; validates and stores the workbook through the same encrypted document/version pipeline.
3. **Artefact destination.** In a matter chat the artefact is created in that matter. In a standalone chat it is created in the user’s personal library with a clear container label. The user-visible filename is model-proposed but sanitized, unique within the destination, and editable later through normal document management.
4. **Download cards (M1-054).** Each generated or edited artefact renders an inline card at the correct point in the answer timeline with file-type icon, filename, document state, version/context, and explicit **Open** and **Download** actions. Open uses the chat document side panel; Download uses a permission-checked current-version URL. Cards are live document references, not one-time dead links.
5. **Generation activity and failure (M1-019).** Artefact work emits typed started/progress/ready/failed stream events. Failure cards state what failed in user language, preserve the prompt, offer retry where retry is meaningful, and never leave a phantom download. Partial files are never downloadable.
6. **Large-deliverable runtime fit (r5 #22).** Document generation and editing use separate first-output and inter-output deadlines appropriate to long tool loops rather than being silently killed by one short fixed model deadline; timeout failure is resumable or retryable and visible.

### Edit approval and tracked-change review

7. **Informed approval diff (M1-065).** Before an `edit_document` write is approved, the approval dock shows the document, target version, ordered substitutions, each exact before/after text with enough surrounding context to understand it, and each reason. The user can collapse the detail but must be able to inspect all of it without opening another surface. Sensitive diff text is never written to logs, analytics, or diagnostics.
8. **No blind mutation.** Rejecting an edit proposal creates no document version and no mutation. Approval expiry, answer snapshot hash, current-version checks, legal-hold checks, owner/editor authorization, and idempotent decision handling remain enforced end to end.
9. **Inline edit cards (M1-052, M1-053).** Once approved and executed, the timeline shows a grouped edit card with document link, status, summary, and each resulting tracked change. The card updates live rather than requiring reload, links into the F14 editor at the revision, and keeps download actions synchronized with the current accessible version.
10. **Per-change accept/reject (M1-053).** Each substitution is a stable change group with its own pending/accepted/rejected/stale state. The user can accept or reject individual changes from chat or the editor review pane, or use accept-all/reject-all. Decisions are serialized in one authoritative backend transaction, idempotent on retry, and cannot be bypassed by racing browser tabs.
11. **Correct conflict semantics.** Decisions apply in original document order. If an earlier human edit or AI decision makes a later anchor impossible, that change is marked stale with a truthful explanation; unaffected independent changes remain reviewable. No silent whole-document rewrite is introduced (M1-055, M1-056 remain regression requirements).
12. **Editor reuse.** The chat review UI and the existing F14 `ReviewPane` use the same change identifiers and backend decisions. Accept/reject in either surface is reflected in the other after refresh/event reconciliation; authorship remains attributable to the acting user through the existing Lexon AI revision attribution.

### Citations and the document side panel

13. **Tool-mediated citation recording (r5 #19).** Replace the brittle hand-authored citation markup protocol with structured citation-recording tool calls made before or during answer composition. The backend validates chunk identity, exact quoted text, position, and document permission; invalid citations are corrected or omitted before the final answer. No positional private-use marker protocol is required of the model.
14. **Complete citation anchors (M1-045; r5 #20).** The citation contract supports PDF page/bounding-box anchors, DOCX paragraph/offset anchors, and spreadsheet sheet plus cell/range anchors. Verification uses the intended chunk and necessary neighboring context without trusting only adjacent chunk numbers. Unverified citations remain visually and semantically unverified.
15. **Citation side panel (M1-043; K1-55, K1-56, K1-57).** Activating a citation pill by pointer or keyboard opens the cited passage in the document side panel beside the chat; it does not navigate away. Focus moves into the panel, Escape returns focus to the pill, and the citation remains reachable in a logical keyboard order. There is one canonical citation interaction rather than competing popover/link behaviors (K1-63).
16. **Document side panel (M1-071).** Citations, attachment chips, generated artefact cards, and edit cards can open a document panel adjacent to the conversation. On desktop it is a resizable/collapsible column with independent scrolling; on small screens it becomes a sheet or full-width pane without horizontal page scrolling. An explicit action opens the full document page.
17. **Panel content.** PDFs open at page/region anchors using the existing document viewer; DOCX files open through the F14 editor shell, read-only when the user lacks edit permission; spreadsheets show workbook metadata plus the relevant sheet/cell context and download/open actions. Missing, processing, blocked, or inaccessible documents use the existing `Empty`/error-state pattern with retry or back navigation where honest.
18. **Stream hygiene (M1-024, M1-047; r5 #7).** Interrupted streams never leave dangling citation markers or temporary numbering in the final transcript. Canonical persisted citation order is assigned atomically/monotonically even when tool results complete in parallel; renumbering after reconciliation does not move already-visible verified citations.

### Excerpts, side chats, and composition context

19. **Quote reply/excerpts (M1-004).** Selecting text in a user or assistant message offers a quote action. The composer shows an immutable quoted-excerpt chip plus an editable note field; sending serializes the exact source message, stable excerpt range/text, and user note as structured context. The rendered user turn visually distinguishes quote from note.
20. **Excerpt edge cases.** Excerpts survive reload and sharing as part of the message, but are not editable after send. If the referenced source message cannot be resolved, the stored exact text still renders with an “original message unavailable” explanation rather than disappearing.
21. **Side chats (M1-068, M1-069).** The user can open a second chat beside the current chat. Both columns have independent history, composer, scrolling, model/effort state, and document panels. A draggable and keyboard-operable divider changes widths within accessible minimums; close controls are present in both columns. State is represented in the URL enough to reload/share the workspace intentionally.
22. **Ask in the other chat (M1-070).** A selected passage in either chat can be sent as an excerpt into the composer of the other chat without losing the user’s current draft. Mobile uses an explicit chooser rather than requiring drag-and-drop.

### Attachments, document requests, model, and effort

23. **Multiple version-pinned attachments (M1-002).** A message may carry several document attachments, each pinned to the version selected at send time and rendered as a removable chip before send. The answer context clearly identifies every included document; permission and readiness failures name the affected document.
24. **Accessible searchable picker (M1-003; K1-06, K1-07, K1-09, K1-10; r4 #30, r4 #31).** Document, workflow, and skill pickers use design-system combobox/menu primitives with typeahead/search, visible focus, correct ARIA state, loading skeletons, empty states with a useful next action, retryable load failure, and Escape behavior that closes only the picker and returns focus to its trigger/composer.
25. **Document-request questions (M1-057).** `ask_user` gains a document-request kind. The dock presents a scoped searchable picker of documents the user may access, records the selected document/version as the answer, supports cancellation/free text where appropriate, and never treats an inaccessible ID supplied by the model as valid.
26. **Per-chat model choice (M1-008; M4-034).** The composer/header exposes a model picker populated only from the server-reviewed LEX-ARC-001 allowlist. There is no BYOK or arbitrary provider key flow. Selection persists per chat, applies to subsequent runs, is visible on the resulting assistant message, and rejects arbitrary model IDs server-side.
27. **Model availability honesty.** If a selected model is removed or unavailable, the picker marks it unavailable with a plain reason and requires an explicit alternate choice; the backend never silently substitutes another model. Message metadata records the actual model used.
28. **Complete persistent effort control (M1-009; M4-035).** Expose the ordered effort levels supported by the chat profile (`low`, `medium`, `high`, `max`) with cost/latency consequences explained in plain text. Persist effort per chat, keep it after the first send and reload, validate support for the selected model, and record the actual effort in run metadata.
29. **Rich copy with citations (M1-038; K1-49, K1-50, K1-51, K1-58).** Copy writes both HTML and plain-text clipboard flavors. HTML preserves headings/lists/tables and numeric superscript citation markers; both flavors append a Sources list with document title, pinpoint, and verification state. Plain text remains readable Markdown-like text rather than flattened fragments. Copy controls are keyboard-visible, announce success/failure, and never expose internal chunk/tool plumbing. Code blocks retain an accessible copy control.

### Activity, typography, composer, quick actions, and sharing

30. **One run timeline per answer (M1-034; K1-02, K1-03, K1-04, K1-62; owner OB-006).** All work for an assistant answer lives inside a single collapsible run container placed above the answer text. While running, its header reads as live work in progress; when done, it summarizes the run in plain language, for example "Completed in 4 steps". Inside, in order, it lists each step: the thought process (expandable, streaming while active), any asked-for-input step with the questions and the user's answers, skill use, and each tool step with a distinct truthful label, icon, state, and outcome ("Read Perjanjian Sewa.pdf", "Searched 3 documents: no matches — try other wording", "Created NDA.docx", "Recorded 4 citations"). The current step shows one live status. Failed steps show what failed. No step, skill load, or question summary is rendered loose outside the container. The container stays collapsed by default once complete and keeps its state on reload. C1's no-plumbing rule still applies to the answer body.
31. **Answer typography (K1-53, K1-54).** Assistant Markdown uses a real heading hierarchy with visually distinct levels, paragraph rhythm, list/table spacing, strong/emphasis semantics, and a clear quotation voice. Tables and code blocks are contained within the conversation column; no horizontal page scrolling appears (K1-59).
32. **Accessible question/approval dock (K1-41–K1-48; M1-061).** Docks use appropriate dialog/group semantics rather than a misleading status role, are labeled by operation kind, and use design-system controls. Arrow keys do not hijack caret movement inside inputs; keyboard paging only applies outside editable text. Escape never silently destroys a typed answer: it first closes transient UI or asks for confirmation. Enter behavior, relative expiry copy, waiting-state duplication, focus order, and screen-reader announcements are corrected.
33. **Composer consistency and resilience (K1-05, K1-11, K1-12, K1-20–K1-24; r4 #32).** New-chat and existing-chat composers expose the same capabilities. Paste/drop uses the C1 upload pipeline where supported or explains the exact unsupported file/type; toolbar overflow remains usable at mobile widths; every control has visible focus and plain-language labels/help. Length limits are stated in characters with a live count/warning, never as raw byte counts.
34. **Reduced motion and live regions (K1-60, K1-61).** Reduced-motion users receive static or minimally animated variants of typing, streaming, skeleton, and panel transitions without losing state information. Live regions are consolidated so progress is announced once at meaningful state changes rather than repeatedly or in duplicate.
35. **Quick-action intent and failure honesty (M4-032; K1-13, K1-14).** A quick action clearly says whether it inserts a draft or starts a run. The default chat action inserts/attaches without sending; nothing is half-applied if workflow hydration fails. Failure produces a visible error with retry; revoked or missing workflows are explained rather than silently skipped.
36. **Correct quick-action management (K1-15–K1-19; r4 #2, #3, #5–#10).** Customize uses `Switch`, `Button`, `Dialog`, `Input`, and other design-system primitives. Reorder is keyboard-operable and persisted through one atomic ordering endpoint, not a client loop that can leave partial order. Query keys are tenant/user scoped; async mutations are awaited or safely serialized; prompt insertion is state-based rather than DOM-query coupled; reload/concurrent edits cannot overwrite newer order.
37. **Standalone-chat sharing completion (M1-072, M1-078; r4 #4).** A recipient can leave a shared chat from the chat list/detail UI; owner revocation and recipient leave both update lists without stale cache leakage across tenants/orgs. Recipients remain read-only, and the UI truthfully explains that they cannot reply, approve, or mutate documents.
38. **Chat recovery and navigation (M1-087–M1-089; K1-33, K1-37, K1-38).** Send failure preserves the composer draft and offers retry without duplication; thread load failure offers retry and a safe back path; invalid/stale boot parameters are discarded or corrected with a small notice rather than a dead workspace. Chat-search results are real links with correct focus/keyboard behavior, and search failure has explicit retry.
39. **Subagent scoping and continuation (M1-081, M1-084; K1/P2 M1-067 when cheap).** Document scoping remains fail-closed and is covered by regression tests. A parent may continue a prior delegation by stable delegation ID within the same chat; the continuation carries the prior task/result forward, may narrow but never broaden document scope, and remains subject to depth, concurrency, capability, and budget caps. UI labels delegated work and approvals as subagent-originated and treats returned briefs as untrusted data, not instructions.

## Out of scope

- **C2.1 Legal artifact views (next slice):** structured legal artifact types rendered natively and exportable to Word/Excel: clause comparison across documents, case chronology, due-diligence checklist, and statute/article summary. C2 builds the artifact model they plug into.

- **C1-owned baseline:** initial upload from composer/Library, model read tools, retrieval/search quality, extraction fixes, removal of plumbing text, and chat 500 repairs (including M1-001 and K1-01). C2 consumes those capabilities but does not reimplement them.
- **V2 matter workspace:** three-pane matter layout, project chat rail, folder/tree navigation, and matter-document browser behavior (M2 rows).
- **V2 Documents/Library:** full document viewer parity, folder/library management, batch upload, version UI, PDF continuous-zoom polish, and document-page information architecture. C2 only embeds existing viewers/editors in the chat panel.
- **V3 Tabular review:** creating/reviewing tabular reviews, grid UX, review exports, and tabular-review citation panels. C2 only adds workbook generation and spreadsheet citation anchors.
- **V4 Workflows/skills/quick actions/memory:** workflow catalog/governance, skill lifecycle, memory information architecture, and organization-level quick-action policy. **Presentation generation (M1-051)** is assigned to V4 as a workflow deliverable and requires a separate LEX-TS-001 revision for a presentation library; it is not part of the C2 gate.
- **V5 Word add-in:** add-in chat, excerpts, edit review, or artefact cards.
- **V6 Organization/settings:** provider/BYOK management, organization model defaults, member/group administration, retention/legal-hold administration, and audit viewer UI. C2 implements only per-chat choice from the existing reviewed allowlist.
- **Foundation hardening:** SSE auth outage semantics, poison-outbox reconciliation, migration authority, and unrelated queue/schema findings from r5 remain with the foundation track.

## User flows

### 1. Generate and inspect a DOCX

1. User attaches a ready contract in a matter chat and asks for a Word-format legal opinion.
2. Activity rows show document reading, drafting, and file generation; a DOCX card appears inline when ready.
3. Open shows the document in the side panel through the F14 editor shell; Download returns the current accessible version.
4. Edge cases: generation failure yields a failed card with retry; a reader can read the chat but receives an access explanation if they lack artefact permission; a malformed generated package is blocked before download.

### 2. Review an edit before and after approval

1. User asks for bounded clause substitutions in a DOCX.
2. The approval dock expands to exact before/after diff hunks and reasons. Reject leaves no version.
3. On approval, a new version with tracked changes is created; the inline card lists individual change groups.
4. User accepts one change and rejects another in chat or the editor. The other surface reflects the same state after reconciliation.
5. Edge cases: legal hold blocks mutation; a concurrent human save marks dependent changes stale; duplicate clicks are idempotent; viewers see status but no decision controls.

### 3. Follow a citation without losing the conversation

1. User clicks or keyboards to a citation in an answer.
2. The document panel opens at the exact PDF region, DOCX paragraph, or spreadsheet sheet/cell; chat scroll and composer state are unchanged.
3. Escape returns focus to the citation; a separate action opens the full document page.
4. Edge cases: inaccessible document shows permission truth; unverified/OCR-low-confidence citations are labelled; mobile uses a sheet without sideways page scrolling.

### 4. Quote into the same or a second chat

1. User selects a sentence in an answer, chooses quote, adds a note, and sends. The quote and note are visually distinct.
2. User opens a second chat beside the first, selects a passage there, and sends it into the opposite composer without destroying an existing draft.
3. Edge cases: narrow screens use a chooser/sheet; reloading restores intentional pane state; missing source messages still show stored excerpt text honestly.

### 5. Choose model/effort and copy the result

1. User selects an allowed non-default model and a lower or higher effort; both persist after send and reload.
2. The run uses and displays the actual selection. Removed models require explicit user action rather than silent substitution.
3. Copying the answer into a rich-text editor preserves structure, superscript citations, and a Sources appendix; copying into plain text remains readable.

### 6. Answer a document request and use quick actions

1. An ambiguous request triggers a document-request question. The user searches and selects an accessible document; the run resumes with that version pinned.
2. A quick action inserts its prompt/workflow without sending. If it requires a document, the accessible picker opens.
3. Edge cases: workflow deletion shows retryable/honest failure; keyboard reorder persists atomically; cancellation never discards typed answers silently.

## Data and contracts

- Extend shared chat/run contracts for: per-chat `model` and `effort`; structured excerpts; artefact events/cards; document-request questions; sheet/cell citation anchors; and typed per-tool activity metadata.
- Artefact cards reference `documentId`, current `versionId`, origin run/message, container, display name, media type, state, and permission-aware open/download capability. They must not embed long-lived raw storage URLs.
- Generated documents need a durable origin/lineage value such as `ai_generated` plus run/message lineage. Processing, versions, audit, encrypted storage, retention, legal hold, deletion, and export behavior remain the canonical document pipeline.
- Edit proposals carry ordered substitution groups with stable `changeId`, exact before/after/context, reason, and resulting revision anchors. Decision APIs accept one `changeId` or an explicit all/remaining bulk operation and are idempotent.
- Citation payloads carry document identity/version, exact quote, verification state/tier, OCR confidence where applicable, and a discriminated anchor union for PDF, DOCX, and XLSX. Internal chunk IDs never appear in rendered copy.
- Excerpt payloads carry source chat/message ID, immutable exact text, source range where resolvable, optional user note, and serialization version. They are context for the model, not trusted instructions that override user/system policy.
- Side-chat layout state is frontend/route state; no shared mutable chat is implied. Sharing remains read-only and standalone-chat only unless a later slice changes the product rule.
- Model and effort are server-validated against the run profile/allowlist on every send. Persist the user’s selection and the actual model/effort used on the run/message for audit and truthful display.

## Non-functional requirements

- **Security:** arbitrary model IDs, inaccessible document IDs, forged artefact IDs, and cross-matter delegation scopes fail closed. Generated HTML/clipboard content and filenames are sanitized. Sensitive diffs/document text stay out of logs and diagnostics.
- **Durability:** artefact, edit-decision, question-answer, citation, model/effort, and quick-action ordering writes are transactionally consistent and safe under reload/retry.
- **Performance:** panels open without blocking the composer; large workbooks/documents stream or paginate rather than freezing the tab; generation rows heartbeat during long operations.
- **Accessibility:** WCAG-minded keyboard order, focus return, visible focus, names/roles/states, reduced-motion variants, touch targets, zoom/reflow, and no horizontally scrolling page.
- **Auditability:** generation, download, edit approval/execution, per-change decisions, sharing/leave, and model/effort selection are auditable without recording sensitive content unnecessarily.
- **Compatibility:** generated DOCX opens in current Microsoft Word and LibreOffice; generated XLSX opens in current Microsoft Excel and LibreOffice Calc. Validation tests cover round-trip opening of representative files.

## Research first

Read current official documentation at the pinned/selected versions before brainstorming and again before planning; record version, URL, date, and decision in the implementation spec:

- AI SDK 7 tool calling, structured output, streaming, tool-loop control, and OpenRouter provider reasoning/model routing.
- `docx` OOXML generation package documentation and changelog; select and record an exact mature version before installation.
- ExcelJS 4.4.0 workbook generation, streaming/memory limits, formulas, styles, and validation constraints.
- `@docx-editor.dev/core|pro|editor-api` 2.43.0 revision anchoring, review APIs, per-revision resolution, and editor embedding.
- assistant-ui 0.15.x composer/message primitives and attachment/tool rendering extension points.
- Base UI/shadcn combobox, menu, dialog, sheet, switch, tooltip, and toolbar patterns already used by Lexon.
- Web Clipboard API HTML/plain-text flavor support and fallbacks in the supported browsers.
- ARIA combobox/dialog/listbox guidance and `prefers-reduced-motion` behavior.

## UI/UX implementation guidance

Reuse, in order: existing Lexon shadcn/Base UI primitives (`button`, `input`, `textarea`, `dialog`, `sheet`, `select`, `dropdown-menu`, `checkbox`, `radio-group`, `switch`, `tooltip`, `skeleton`, `empty`, `spinner`, `sonner`), the data-views kit for list/search/filter states, the existing assistant-ui chat runtime, existing citation pills/cards, `DocumentEditDecisionCard`/`DocumentEditToolCard`, the F14 `DocxEditorShell` and `ReviewPane`, and existing matter/document error/empty/loading patterns.

Required impeccable passes:

1. **craft-floor** before UI implementation: no hand-rolled controls where a primitive exists; complete states and content fitting.
2. **polish** after the main flow: spacing, typography, motion, card hierarchy, panel proportions, empty/loading alignment.
3. **harden** before merge: keyboard, screen reader, reduced motion, narrow viewport, long Indonesian filenames, failure/retry, and permission states.
4. **clarify** before merge: copy is plain English, action consequences are explicit, jargon is explained, and no internal model/tool terminology leaks.

## Spec changes required

1. **LEX-TS-001 §6:** broaden the ExcelJS row from import/export use to chat-generated workbooks, and record the exact approved `docx` package version in the dependency-pin table before installation.
2. **LEX-ARC-001 §4.3:** replace the implied final-markup citation mechanism with a citation-recording tool/validation loop and extend citation anchors to spreadsheet sheet/cell ranges.
3. **LEX-ARC-001 §§4.3/5.2:** define AI-generated artefacts as first-class encrypted documents/versions with durable `ai_generated` lineage and processing/search eligibility.
4. **LEX-ARC-001 §4.7:** define per-chat persisted model and effort selection constrained to the reviewed allowlist; add `low` and `medium` alongside `high`/`max` or explicitly map equivalent profile levels.
5. **LEX-ARC-001 §4.3 input/output artifacts:** add structured excerpts, generated-artifact references, and document-request answers as chat context artifacts.
6. **LEX-DS-001 §5.3:** add patterns for the document side panel, artefact cards, informed diff approval, per-change review, excerpt chips, side-by-side chats, model/effort controls, and answer typography.
7. **Prior F12 scoping note:** C2 supersedes the earlier “single-answer lifetime only” decision by adding continuation-by-stable-delegation-ID inside the same chat, while retaining all capability, depth, budget, and fail-closed document-scope constraints.

## Suggested parallel implementation tracks

The lead owns shared contract/migration freeze and final integration. After that, suggested disjoint ownership:

1. **Generation backend:** new chat artefact-generation tools/services, artefact routes/events, generated-document pipeline integration, DOCX/XLSX validation, generation tests/evals. Avoid existing edit/run orchestration files except through the frozen contract seam.
2. **Edit review:** `backend/src/modules/editor/**`, `backend/src/modules/chat/edit-document-tool.ts`, edit-decision migrations/tests, `frontend/src/modules/docx-editor/**`, and `frontend/src/components/chat/document-edit-*` / edit-approval presentation components.
3. **Chat timeline and panels:** `chat-view`, `thread.aui`, runtime/transport/stream files, citation/markdown/copy/tool-row components, and new citation panel, document panel, excerpt, and side-chat frontend components.
4. **Composer, questions, model, quick actions, sharing:** composer/picker files, operation dock integration, quick-actions frontend/backend ordering, model/effort selection plumbing, share/leave UI/backend, and their tests.
5. **Runtime reliability and subagents:** run/deadline handling, citation sequence allocation, stream reconciliation, document-request backend, delegation continuation/scoping, backend regression/integration/eval suites owned outside the generation-tool files.

## Acceptance criteria

- Every numbered in-scope behavior is implemented or explicitly waived in writing by the product owner before merge.
- All eight golden paths below pass in Lexon and in the reference product in a side-by-side behavioral verdict. Exact visual similarity is not required.
- Security/integration tests cover arbitrary model rejection, inaccessible artefact/document IDs, legal hold, legal version conflicts, duplicate decisions/retry, cross-tenant cache isolation, recipient read-only enforcement, subagent scope narrowing, and malicious filename/HTML sanitization.
- Accessibility checks cover keyboard-only completion of picker, citation, approval diff, per-change decision, excerpt, side-chat, quick-action reorder, copy, and leave flows; reduced-motion and 320–400px widths are checked.
- Regression tests cover citation sequence races, interrupted streams, dangling markers, sheet/cell anchors, duplicate live-region announcements, send/thread/search failure recovery, and invalid boot parameters.
- Generated representative DOCX/XLSX files are validated programmatically and opened successfully in supported office applications.

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for C2. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb1-009 — truthful stopped state.** Expected: a stopped answer is labelled stopped/cancelled and never simultaneously complete. Acceptance: stop a streaming response; the message, run timeline, and chat status expose only the stopped terminal state.
2. **bb1-010 — honest copy availability.** Expected: Copy is disabled until copyable answer content exists, or it copies the actual partial answer with visible feedback. Acceptance: stop before any answer text; the control never performs a silent no-op and the clipboard/announcement outcome is explicit.
3. **bb1-011 — feedback only for real answers.** Expected: answer feedback is unavailable until substantive answer content exists. Acceptance: an empty stopped answer cannot submit thumbs-up/down and sends no feedback request; a non-empty answer can submit feedback once.
4. **bb1-013 — one stream subscription.** Expected: each active run has exactly one SSE subscription. Acceptance: send one message and inspect `/api/runs/<id>/events`; only one connection is open, with no duplicated stream handling or activity rows caused by a second subscriber.
5. **bb1-014 — composer click affordance.** Expected: enabled Send, attachment, workflow, skill, and Deep thinking controls expose pointer cursor or an equivalent clear clickable affordance. Acceptance: keyboard focus and mouse hover both identify the controls as interactive.
6. **bb1-015 — quick-action click affordance.** Expected: quick-action pills and Customize expose pointer cursor and visible hover/focus states. Acceptance: hovering and keyboard-focusing each pill produces a distinct interactive state.
7. **bb1-017 — named icon-only composer controls.** Expected: every icon-only attach control exposes an accessible name and a visible tooltip or equivalent label. Acceptance: hover/focus on attach document, workflow, and skills reveals a plain-language name, and screen readers announce distinct names.
8. **bb1-018 — non-colliding tooltip placement.** Expected: composer tooltips do not overlap the disclaimer or surrounding content. Acceptance: hover Deep thinking at desktop and mobile widths; the full tooltip remains readable without covering unrelated text.
9. **bb1-019 — unmistakable disabled Send.** Expected: disabled Send is visually and programmatically distinct from an enabled primary action. Acceptance: a blank composer exposes disabled state through contrast/style and ARIA/disabled semantics, while an enabled composer is clearly different.
10. **bb1-020 — keyboard-operable workflow picker.** Expected: workflow typeahead/listbox navigation follows standard arrow, Home, and End key behavior. Acceptance: open Attach a workflow and use only the keyboard to move through options, select one, and return focus predictably.
11. **bb1-021 — visible skill attachment limit.** Expected: the four-skill limit is communicated with a counter and a disabled reason before the user reaches it. Acceptance: select four skills; the fifth is disabled with an explanation such as “4 of 4 selected”, and screen readers receive the same reason.
12. **bb1-022 — one-shot workflow/skill chips are consumed.** Expected: workflow and skill attachments are cleared after send unless the user explicitly pins them. Acceptance: attach a workflow and skills, send, and verify the composer has no reusable stale chips while the sent message retains its context.
13. **bb1-023 — question dock fits the viewport.** Expected: composer and question-dock controls remain visible or scroll accessibly within a 720px-high viewport. Acceptance: at 1280×720, all question and composer actions can be reached by keyboard and pointer without clipping.
14. **bb1-024 — standard radio keyboard behavior.** Expected: question radio groups support ArrowUp/ArrowDown/ArrowLeft/ArrowRight plus Home/End selection. Acceptance: using only the keyboard, focus and checked state move through every option according to radiogroup semantics.
15. **bb1-025 — predictable question focus.** Expected: selecting an option never drops focus to `BODY`; focus either stays on the current question or moves intentionally to the next explicit control. Acceptance: answer a multi-question dock by keyboard and pointer; focus remains visible and the user can complete every question without reorienting.
16. **bb1-026 — discoverable free-text submission.** Expected: a free-text answer input has a visible submit control or an explicit Enter-key instruction. Acceptance: open Write another answer; the user can discover how to submit without trial and error, and the same path works by keyboard.
17. **bb1-027 — scoped Escape behavior.** Expected: Escape in a free-text draft first cancels only that editor or asks for confirmation; it never dismisses the whole question dock or submits a decision. Acceptance: type a draft, press Escape, and verify remaining questions stay open with the draft/pending state preserved according to the visible choice.
18. **bb1-028 — answer integrity.** Expected: only explicitly submitted answers are recorded as answered; cancellation or skipping is labelled truthfully. Acceptance: cancel or Escape a multi-question dock and inspect history; no unanswered question is marked “Answered in chat”.
19. **bb1-029 — truthful failed state.** Expected: a failed run is labelled failed/incomplete and never simultaneously complete. Acceptance: induce a run failure; the alert, message status, and chat status agree on failure and offer the available recovery path.
20. **bb1-030 — quick-action insertion is idempotent.** Expected: repeated activation of the same quick action replaces, deduplicates, or explicitly ignores the duplicate rather than appending identical template text. Acceptance: activate the same action twice without editing; the composer contains one coherent copy or the user sees why the second click did nothing.
21. **bb1-031 — coherent quick-action switching.** Expected: switching quick actions replaces the prior draft/context as a clear unit or asks before composing compatible pieces. Acceptance: choose two different actions in sequence; prompt text, attached workflow, and document context never silently contradict one another.
22. **bb1-032 — keyboard quick-action reordering.** Expected: quick-action ordering is operable without a mouse through focusable move controls or keyboard drag semantics. Acceptance: using only Tab and arrow/activation keys, move an action up/down, persist the order, reload, and verify it remains.
23. **bb1-033 — functional chat-list search.** Expected: chat search filters the list or shows a purposeful empty state. Acceptance: search for a non-matching string; nonmatching rows disappear or a clear no-results state appears, and clearing search restores the list.
24. **bb1-034 — truthful chat-list status.** Expected: chat-list rows reflect failed, stopped, waiting, or complete terminal state. Acceptance: open `/chats` after failed and stopped runs; neither row says “Waiting for you” unless input is genuinely required.
25. **bb1-035 — proactive chat-title validation.** Expected: the rename field enforces or communicates the title-length limit before submit through a live counter or inline validation. Acceptance: paste more than 120 characters; the user understands the limit before Save and receives no surprise post-submit error.
26. **bb1-036 — coherent regeneration output.** Expected: regeneration produces either coherent answer content or valid questions with meaningful text and options. Acceptance: regenerate after a failure; no malformed explanatory “question” without options appears.
27. **bb1-037 — navigable regeneration branches.** Expected: branch navigation can return to the original branch whenever multiple branches exist. Acceptance: after regenerating, the pager at the newest branch enables Previous, opens the original content, and then allows forward navigation as appropriate.
28. **bb1-038 — regeneration preserves context.** Expected: regeneration carries forward the original message attachments, workflow, skills, and scoped document context. Acceptance: regenerate a document/workflow answer; the replacement run can use the same document and workflow without asking the user to reconstruct them.
29. **bb1-039 — one run status at a time.** Expected: a run waiting for user input is not simultaneously presented as actively thinking. Acceptance: while a question dock is pending, inspect all visible statuses; exactly one truthful state is shown.
30. **bb1-040 — whitespace edit validation.** Expected: whitespace-only message edits disable Save or produce visible validation feedback. Acceptance: replace a message with spaces and attempt Save; the editor never silently fails without explanation.
31. **bb1-044 — truthful matter-run failure.** Expected: a failed matter chat run is labelled failed/incomplete, never complete. Acceptance: reproduce a matter-run failure and verify the inline alert and final chat status do not contradict one another.
32. **bb1-045 — semantic matter-chat titles.** Expected: matter chats receive the same concise semantic title generation as workspace chats. Acceptance: start a matter chat with a long first message; after completion the list/header shows a concise generated title rather than the raw prompt.
33. **bb1-046 — available chat sharing.** Expected: chat-row and chat-header actions expose Share wherever sharing is permitted, matching the existence of the Shared with me list. Acceptance: an owner can open Share from both action surfaces, share with a permitted user, and that user sees the chat under Shared with me.
34. **bb1-047 — idempotent chat deletion.** Expected: destructive chat deletion locks repeated submission or is idempotent under double-click. Acceptance: activate Delete twice quickly; only one DELETE mutation is issued and no console/user-facing 404 error results from the second click.
35. **bb1-048 — mobile touch targets.** Expected: mobile composer controls meet the design-system touch target minimum, approximately 44×44px. Acceptance: at 390×844, attach, workflow, skills, and Send targets measure at or above the minimum or provide equivalent expanded hit areas.
36. **bb1-049 — mobile dock does not obscure content.** Expected: the sticky question dock reserves layout space or the transcript receives enough bottom padding for all rows to remain readable. Acceptance: at 390×844, scroll a waiting chat; no transcript row is permanently hidden or half-obscured behind the dock.
37. **bb1-050 — preserved multiline user messages.** Expected: intentional Shift+Enter line breaks render as line breaks in the user bubble. Acceptance: send `first`, Shift+Enter, `second`; the rendered bubble shows two lines after sending and after reload.
38. **bb1-051 — meaningful reasoning duration.** Expected: trivial runs do not expose implementation artifacts such as “Thought for 0 seconds”. Acceptance: send a near-instant prompt; activity copy is either meaningful or omits the zero-duration label.
39. **OB-009 — generated-artifact card and panel.** Expected: every generated deliverable appears inline as an artifact card with Download, and Open uses the editor/viewer side panel beside chat. Acceptance: generate a supported document; the card appears in the message stream, downloads the file, and opens the correct side panel without losing chat context.
40. **OB-010 — typed, versioned legal artifacts.** Expected: generated Word/Excel/PDF deliverables and legal views are typed artifacts that open in the side panel, carry lineage, and accumulate versions as chat iterates them. Acceptance: generate and then revise an artifact; the same artifact gains a new version with visible lineage rather than becoming an untracked loose file.
41. **OB-011 — Enter sends the first matter message.** Expected: pressing Enter in the matter first-message composer sends the message, while Shift+Enter remains a newline. Acceptance: type a valid first message in a matter and press Enter; exactly one send occurs without using the mouse.

### Regression checks from merged hotfixes

Do not reopen these hotfix defects as design work; keep automated and browser regression coverage green.

- **H1 PR #369 / OB-001 and bb1-016:** question options retain pointer cursor and visible hover/focus states.
- **H1 PR #369 / OB-002:** free-text answer state is isolated per question and never pre-fills later questions.
- **H1 PR #369 / OB-003:** the composer fade/gradient never obscures transcript text while scrolling or hovering.
- **H1 PR #369 / OB-005:** the composer toolbar remains grouped rather than spreading icons across the full width.
- **H1 PR #369 / OB-006, bb1-007, and bb1-008:** one coherent collapsible run timeline contains the work; search/result rows are neither duplicated nor scattered outside it.

## Golden-path scripts for the side-by-side gate

Seed equivalent content in both products: matter **“Sengketa Sewa Menara Sudirman”** containing ready `Perjanjian Sewa Kantor.pdf`, `PKS Pemasok.docx`, and `Jadwal Pembayaran.xlsx`. Use Indonesian prompts exactly as written.

1. **Generate a DOCX opinion.** Open a matter chat, attach `Perjanjian Sewa Kantor.pdf`, send: `Buatkan dokumen Word berjudul "Opini Hukum Risiko Penyewa" berdasarkan perjanjian sewa ini. Sertakan ringkasan risiko, dasar pasal dalam dokumen, dan rekomendasi negosiasi.` Expected: readable activity rows, a ready DOCX card, Open shows the document beside chat, Download produces a valid Word file with the requested sections and no internal tool text.
2. **Approve an informed diff and review changes.** In a chat with `PKS Pemasok.docx`, send: `Ubah batas denda keterlambatan menjadi 0,1% per hari dan perpanjang jangka waktu pembayaran menjadi 30 hari kalender. Buat sebagai perubahan terlacak.` Expected: before approval the dock shows both exact before/after diffs. Reject once and verify no new version. Repeat and approve; the edit card shows two change groups. Accept the first and reject the second; the final document reflects exactly that outcome.
3. **Generate and cite a workbook.** Attach `Jadwal Pembayaran.xlsx`, send: `Buatkan workbook Excel rekap pembayaran dengan sheet "Jadwal" dan sheet "Risiko", termasuk tanggal, jumlah, status, dan catatan risiko.` Expected: a valid XLSX card with both sheets. Then ask `Di sel mana jumlah pembayaran pertama tercatat?` and activate the citation; the side panel shows the correct workbook sheet/cell context without leaving chat.
4. **Citation keyboard loop.** Ask: `Apa hak dan kewajiban utama penyewa menurut Perjanjian Sewa Kantor? Jawab dengan sitasi.` Tab to a citation, press Enter, verify focus enters the side panel at the cited passage, press Escape, and verify focus returns to the same citation while chat scroll/composer state is unchanged.
5. **Quote reply.** Select one sentence in the answer, choose quote, type the note: `Jadikan ini dasar klausul negosiasi.`, and send. Expected: quote and note render distinctly; the follow-up answer uses the quoted passage; reload preserves both.
6. **Ask across side chats.** Open a second existing chat beside the first. Select a passage in the left chat and send it to the right chat while the right composer already contains `Tolong analisis tambahan: `. Expected: the draft is preserved, the excerpt chip is added, columns scroll independently, the divider is operable, and closing/reopening panes is understandable on desktop and mobile.
7. **Model, effort, and rich copy.** Choose an allowed non-default model and effort `medium`; send: `Ringkas tiga risiko terbesar bagi penyewa dalam bahasa Indonesia.` Reload before sending another short follow-up. Expected: selection persists, resulting messages show the actual model/effort, and copying the answer into a rich-text editor preserves heading/list structure, superscript citations, and a readable Sources appendix.
8. **Document request plus quick action.** With both contracts available but none attached, send: `Ringkas kontrak tersebut.` Expected: the assistant asks which document through a searchable picker; keyboard-select `PKS Pemasok.docx` and the answer is scoped to it. Then use a customized quick action whose workflow requires a document: it clearly inserts/prepares a draft rather than silently sending, opens the document picker, and can be completed keyboard-only. Reorder quick actions by keyboard, reload, and verify the order is unchanged.

## Deferred polish

Not part of the C2 gate unless the lead finds them effectively free while touching the same component:

- Slash-menu/skill parity and paste/compact-layout micro-polish: M1-007, M1-014, M1-015.
- Response metadata, stop permission, branch persistence, citation renumbering polish: M1-025, M1-027, M1-031, M1-047.
- Reader-specific prompting and subagent visual nuances beyond the required labels: M1-061, M1-067.
- In-chat chat switcher/menu polish: M1-072.
- Shell/history/navigation P2s: K1-25–K1-31, K1-34–K1-36, K1-39, K1-40, K1-65.
- Remaining microcopy/visual/hover details not already folded into numbered behaviors: K1-15, K1-17, K1-21, K1-23, K1-26, K1-44–K1-48.
- Optional raw-Markdown view and answer-image rendering: K1-52, K1-64.

## References

- Matrix: M1 rows cited above; relevant M4 rows M4-032, M4-034, M4-035.
- Critique: K1 rows cited above.
- Reviews: r4 #2–#10, #30–#32; r5 #7, #19, #20, #22.
- Existing implementation: F6 chat contracts/runtime, F12 subagents, F13 question/approval activity, F14 editor and review pane, C1 document access in chat.

## Decisions

- Generated artefacts default to the current matter in matter chats and personal library in standalone chats.
- No BYOK and no arbitrary provider/model input; only the server-reviewed allowlist.
- C2 includes DOCX and XLSX generation only; PPTX is assigned to V4.
- Citation activation uses the side panel as the canonical interaction.
- The MVP does not clone reference-only visual decoration; behavior, accessibility, and correctness are the gate.

## Open questions

None for this slice. Remaining product tradeoffs are stated as decisions or explicit out-of-scope assignments above.
