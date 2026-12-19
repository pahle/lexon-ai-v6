# V7 — Playbooks

| | |
|---|---|
| **Depends on** | C1 extraction/citation substrate; C2 artefacts, accessible pickers, editor-review UX, document side panel, run timeline; V2 documents/library/viewers; V3 tabular review; V4 Know-how IA and sharing patterns; V5 only for future Word-surface reuse; F13 tabular contracts; F14 DOCX editor contracts |
| **Architecture** | LEX-ARC-001 §§3.1, 3.2, 3.4, 4.2–4.7, 5.3, 6, 7.2–7.3 |
| **Stack** | LEX-TS-001; no new technology expected |
| **Design system** | LEX-DS-001 §§4–7, especially §§5.1, 5.3, 5.5, 5.7, 5.9, 6; `frontend/DESIGN.md` from `origin/impeccable-context` until merged |
| **Visual target** | A quiet legal workbench: dense rules and findings remain readable, every state is explicit in words, and seal red is reserved for primary actions and legal attention |

## Goal

A lawyer can turn a firm negotiation guide into a living playbook, keep its positions and sample clauses auditable, run it against one or more contracts without waiting on a spinner, inspect findings beside the reviewed document, and resolve supported suggestions as tracked changes in the reviewed Word document. The same playbook can be attached to assistant and tabular-review conversations as the firm's review lens.

Indonesian practice is a first-class input shape: bilingual contracts, Indonesian governing law and KUHPerdata boilerplate, OJK or sector-specific checkpoints, regulated-party asymmetry, and scanned PDF negotiation guides.

## Users and permissions

| Actor | Can | Must never |
|---|---|---|
| Viewer | Open visible playbooks, inspect rules and references, run reviews, inspect and delete only their own runs | Edit rules/metadata/references, share, delete the playbook, or see another user's private run history |
| Editor | Everything a viewer can do; edit rules/details/references; import or replace content | Share, change visibility, delete the playbook, or bypass document/matter permissions |
| Owner | Everything an editor can do; share, change visibility, transfer ownership, delete | Override ethical walls, legal holds, or document permissions |
| Organization member | Use organization-visible playbooks according to explicit grant/deny state | Infer edit rights merely because a playbook is organization-visible |
| Organization owner/admin | Administer organization-visible playbooks and audit/retention policy | Read private content they are not granted, except through a documented succession/administration flow |
| System | Snapshot content, execute durable jobs, emit audit and usage events, enforce tenancy | Put contract text, playbook text, findings, prompts, or keys in logs/audit rows |

## Process for this slice

1. **Behavior first.** No prototype revision and no visual redesign round. Pixel baselines are regression-only. The merge gate is behavior plus the side-by-side golden paths below.
2. **Track 0 lands first.** The lead finalizes shared contracts, migrations, the route shell, API client scaffolding, and integration seams before parallel implementation.
3. **TDD throughout.** Write the smallest failing test first: contract/unit for rule validation and tenancy, integration for imports/runs/editor decisions, browser tests only for golden-path-critical interactions.
4. **Use realistic fixtures.** Include Indonesian, English, and bilingual agreements; DOCX tables; a text PDF; a scanned PDF; long contracts; contracts with nested numbering and inconsistent clause headings.
5. **Live-model gate.** Before merge, compile at least two real negotiation guides and run at least three real contracts through the real provider path. Record cost, duration, failures, and eval outcomes.
6. **Impeccable passes are mandatory:** craft-floor, polish, harden, clarify. Run them on catalogue, editor, import, run setup/results, document inspection, and picker surfaces.
7. **Bug-bash before merge.** Every dialog, menu, empty/error state, keyboard path, permission boundary, cancellation path, and cross-organization switch is exercised.

## Baseline to reuse

Do not fork these patterns:

- shadcn/Base UI primitives in `frontend/src/components/ui`: Dialog, AlertDialog, Sheet, Button, Input, Textarea, Select, RadioGroup, Checkbox, Switch, Field, DropdownMenu, Tooltip, Badge, Skeleton, Spinner, Empty, Collapsible, Sonner.
- The data-views kit: `DataListPage`, `DataToolbar`, `DataTable`, `DataTableCard`, `DataStates`, `FacetFilter`, `PagedFooter`, `RowMenu`, `RowSelection`, `ConfirmDialog`, `FloatingActionBar`, `RecordPage`, `DetailsCard`, `RelatedTable`, `StatusBadge` where available, and `useDataViewParams`.
- State primitives from `components/states`, the F-series share-dialog/scope-badge/error-taxonomy patterns, and honest loading/error/empty copy from LEX-DS-001 §5.5.
- C2's repaired accessible composer pickers, model allowlist picker, run timeline/activity cards, artefact cards, and document side panel. If those repairs are not merged, V7 fixes the shared seam rather than copying a fourth picker.
- V3's tabular chat panel, review access service, extraction/run status patterns, and cost/usage presentation.
- F14's `DocxEditorShell`, review pane, editor decision API, revision anchors, immutable-version lineage, locks, legal-hold checks, and EigenPal Pro `EditorPort`.
- Existing upload sessions, document pickers, OCR/conversion pipeline, PDF/DOCX viewers, citation anchors, audit service, usage metering, outbox/BullMQ durable-job patterns, and AI-SDK model invocation utilities.

## In scope — numbered behaviors

### A. Home, catalogue, metadata, and access

1. **Playbook home exists** in `Know-how → Playbooks`, with direct `/playbooks` and `/playbooks/:id` permalinks. The destination is first-class in navigation, search, recent items, and workspace switching rather than hidden inside workflows or skills. **[M3-063]**
2. **Catalogue list.** Playbooks appear one per row with name, access/visibility, creator, represented party, document types, jurisdictions, rule count, update time, and run activity. Search, filters, sorting, pagination, row menus, selection, and URL state use the data-views kit. **[M3-073]**
3. **Catalogue state honesty.** Loading, first empty, filtered-empty, error/retry, compiling-import, and no-permission states are distinct. Bulk deletion uses explicit confirmation, reports per-item refusal, never offers deletion for a running import/run-owned dependency it cannot remove, and preserves rows that could not be deleted. **[M3-073]**
4. **Roles and visibility.** Viewer/editor/owner capabilities match the table above. Personal playbooks can be shared with existing accounts; organization playbooks are private, organization-visible, or explicitly shared. Organization visibility grants view/run by default, not edit. Named grants and deny entries override visibility according to the centralized access decision. Owners receive clear succession behavior when a creator departs. **[M3-072]**
5. **Details.** A playbook has name, description, represented party, applicable document types, jurisdictions, languages, visibility, and optional practice/sector tags. Details are editable in a dialog or details panel with explicit save/cancel, not silent partial autosave. Indonesian presets include Indonesia jurisdiction, Indonesian/English/bilingual language shape, common contract families, and regulated-sector labels without claiming legal advice. **[M3-074]**

### B. Rule model and editor

6. **Structured rules.** Each rule captures: concept; clause-level or agreement-level scope; required/optional status; standard, fallback, and unacceptable positions; typed sample clauses; applicability conditions; reviewer guidance; escalation action/owner; and source references. Rules may be grouped into topics. **[M3-064]**
7. **Positions and sample clauses.** The editor distinguishes preferred/illustrative/verbatim/acceptable/unacceptable examples, preserves ordering, detects contradictory or duplicate position definitions, and shows conflicts as actionable validation. Deleting a rule, topic, position, or sample clause offers a time-limited undo restoring content, provenance, and order. **[M3-065]**
8. **Topics and ordering.** Rules can be added, duplicated, grouped/ungrouped, reordered, and moved between topics by drag/drop, row menu, keyboard context menu, and explicit move-up/move-out actions. Dragging is never the only path. **[M3-066]**
9. **Autosave.** Rule edits autosave with visible Saving/Saved/Could-not-save states. `Saved` is transient; failure retains edits and offers retry. Navigating away, replacing from file, or starting a run first flushes pending edits or honestly reports failure. **[M3-070]**
10. **Incomplete rules.** Incomplete content may be saved as a draft, but validation marks exactly what is missing. A review run cannot start while rules required for evaluation are incomplete; the preflight lists the blocking rules and links directly to them. **[M3-070]**
11. **Immutable run snapshots.** Every run stores the complete playbook content snapshot and relevant metadata as of run start. Later edits, replacement imports, deletion of topics, or supplementary-document changes never alter in-progress or historical results. Snapshots are immutable evidence, not a user-editable versioning workflow. **[M3-071]**

### C. References, import, and replacement

12. **Create from scratch.** A user can create an empty playbook with initial metadata and one clearly marked starter rule, then build topics and rules manually. Hand-authored rules are valid without source references.
13. **Import negotiation guides.** DOCX and PDF negotiation guides can be imported asynchronously using a user-selectable allowlisted model. The dialog explains that compilation may take minutes, can be closed safely, and reopening the page restores progress. Completion opens the compiled playbook; failure preserves stage-specific reason and retry options. **[M3-067]**
14. **Import fidelity.** DOCX headings, paragraphs, numbering, and tables retain structural provenance. Text PDFs retain page/paragraph provenance. A scanned or no-text PDF is routed through Lexon's OCR pipeline when possible; if OCR confidence or extraction quality is insufficient, the import fails explicitly rather than hallucinating rules. Oversized or unsupported input is rejected before silent truncation. **[M3-068]**
15. **Auditable provenance.** Every imported rule must resolve to at least one real source paragraph, table cell, or page anchor; otherwise compilation fails safely. Selecting a reference scrolls/highlights the source. Hand-authored edits may add further manual references. **[M3-069]**
16. **Replace from a newer guide.** An editor can replace playbook content from a newer file. The playbook becomes read-only while replacement compiles. The result applies only over the base revision it started from; a concurrent edit is preserved and the replacement fails with a clear conflict explanation. Existing runs keep their snapshots. **[M3-067, M3-070, M3-071]**
17. **Supplementary documents.** Editors can attach bounded supplementary DOCX/PDF references such as clause templates or internal policies. They are playbook-owned immutable copies, inherit playbook access, can be previewed read-only, and are removable. Later edits to the source document never mutate the playbook copy. **[M3-075]**
18. **Supplementary retrieval.** Review execution does not ingest every reference blindly. The model receives a bounded catalogue and can read only the supplementary documents belonging to that playbook, in bounded pieces, when a rule or instruction requires them. **[M3-075]**

### D. Running a playbook

19. **Run setup.** A viewer can select one or more existing matter/library documents or upload files, then choose model, full-review or issues-only scope, strict or permissive posture, and optional additional instructions. Unsupported files, missing access, incomplete rules, quota/cost problems, and oversized contracts are reported before queueing. Each accepted file gets its own run. **[M3-076]**
20. **Scope and posture semantics.** Full review records passing and non-applicable outcomes as well as issues. Issues-only review reports only unacceptable/missing/needs-review outcomes and never claims the unreported rules passed. Strict posture flags clauses satisfying only a fallback position for review; permissive posture may accept them while naming the fallback applied. **[M3-076, M3-078]**
21. **Durable asynchronous execution.** Starting a run returns immediately with a durable queued/running state. Leaving or reloading does not cancel it. Run rows poll or stream truthful status, heartbeat/progress, terminal failure, and completion; backend restart or retry cannot duplicate results or tracked changes. **[M3-077]**
22. **Run history.** The playbook detail shows the current user's newest-first runs for that playbook, and the catalogue-level history shows their runs across visible playbooks. Rows identify document, playbook, status, scope, posture, started/finished time, and outcome counts. Running rows cannot be deleted. Finished runs can be deleted without deleting tracked changes already present in the document. **[M3-077]**
23. **Finding taxonomy.** Every finding is exactly one of: unacceptable or missing-required; needs review; acceptable; or not applicable/out of scope. Results show counts and support filtering by status, topic, rule, severity, and text search. Empty filter results and zero-issue outcomes use distinct honest copy. **[M3-078]**
24. **Finding substance.** A finding includes rule/topic, status, exact contract quote, stable page/paragraph/section anchor, concise analysis, reviewer guidance, escalation hint when configured, and suggested language when the playbook supplies it. No unsupported severity colors or unexplained icons. **[M3-078]**
25. **Run provenance and summary.** Run details name the actor-visible document/version, playbook snapshot timestamp, model, scope, posture, additional instructions, start/finish times, duration, cost/usage where available, and a natural-language summary of the main risks and recommended next actions. **[M3-079]**

### E. Redlines, tracked changes, and inspection

26. **Inline redline in results.** For each actionable finding, the result card shows the original clause or “no clause found”, the recommended replacement/addition, and an inline redline with insertions and deletions visually distinct and textually labelled. Missing clauses identify the intended insertion location when determinable. **[M3-080]**
27. **Tracked changes in reviewed DOCX.** When the input is DOCX and the actor can edit it, supported recommendations are written through the F14 editor machinery as attributed tracked changes in a new immutable child version. The source version remains unchanged. PDF or other non-editable input, viewer-only access, legal hold, or unresolved anchoring produces text-only suggestions with the reason shown. **[M3-081]**
28. **Per-change resolution.** Result cards and the editor expose the same pending/accepted/rejected/stale state. Users can accept or reject individual changes, retry honest transient failures, and see conflict/stale explanations. If the document changes while the run is executing or before decision, fingerprint/revision validation prevents silent misapplication. **[M3-081; depends on C2/F14 M2-101, M2-104]**
29. **Side-by-side inspection.** A results view can open the reviewed document beside the findings without losing filter/scroll state. Selecting a finding or change scrolls the DOCX editor or PDF viewer to the exact clause/change; the viewer integration is container-agnostic for DOCX/PDF/PPTX-capable documents even though playbook runs target contract documents. The panel is hidden until requested and keyboard-dismissible. **[M3-082]**

### F. Playbooks in chat and tabular review

30. **Assistant attachment.** The composer attachment menu offers playbooks through the same accessible picker pattern as workflows/skills, with search, scope/visibility labels, represented party/document-type/jurisdiction metadata, rule count, and a preview. The attached playbook appears as a removable chip on the message. **[M3-083]**
31. **Assistant execution.** The run profile receives only a bounded, untrusted playbook context and may invoke an explicit playbook-review capability after access is rechecked. Because contract review can be long, the tool starts a durable review and returns an artefact/run reference rather than pretending a large review is synchronous; the assistant can still use the attached rules synchronously for clause-level explanation. Completion updates the artefact state and links to the full results. **[M3-083; spec change below]**
32. **Tabular-review attachment.** The table-scoped chat composer offers the same playbook picker. The attached playbook acts as a review lens for questions comparing extracted cells, citations, and contract language. It does not silently rewrite tabular columns or trigger extraction. Converting rules into tabular column templates is not part of this row. **[M3-083 extension]**
33. **Indonesian practice presets.** Creation and metadata editing offer non-authoritative starter structures for common Indonesian review concerns: bilingual-language precedence, governing law/forum, KUHPerdata boilerplate, payment/tax, liability, termination, data protection, material-adverse-change, licensing, and sector checkpoints. Starter structures are editable drafts and never represented as legal advice.

## Known defects carried as numbered fixes or hard regression gates

**B1. Picker accessibility and focus.** The playbook picker must not reproduce K1-06…K1-09 or r4 #30–#31: no focus-trapping hidden popover, no Escape breaking later typing, no dead credential error without retry, and full keyboard typeahead. If C2 has not fixed the shared composer picker, V7 fixes that shared seam first.

**B2. Tenant switching.** All playbook/run/import query keys, cache entries, streaming subscriptions, and visible state are organization/user scoped. Cross-organization contamination is a release blocker, closing the failure class in K3-09/10/58/64 and r4 #1–#4.

**B3. Async-state honesty.** Catalogue and run history must not repeat r4 #22–#28 or K3-64: no fake filtered-zero state, no silent stale stream, no one-row pagination lie, no retry control without effect, and no “complete” before server confirmation.

**B4. Long-running model work.** Playbook compilation/review uses the correct split deadline, heartbeat, abort, retry, and terminal failure semantics rather than one generic short request timeout, closing the class described in r5 #22 for long generation.

**B5. Evidence extraction dependencies.** Playbook import/review is blocked from claiming parity if current-version reading, DOCX tables, PDF reading order, OCR extraction, retrieval coverage, or citation verification regressions from C1 remain open. V7 adds integration tests that would catch r5 #1–#6/#13–#17 in playbook flows rather than re-owning C1.

**B6. Cost and cancellation discipline.** Playbook execution must not copy the tabular fan-out/polling defects in r5 #24–#25. It uses bounded retrieval/context reuse, one document-level orchestration job per reviewed document, cancellation state/event checks, generation fencing, and accurate usage aggregation.

**B7. Tracked-change review depth.** V7 may not ship blind approve-all/reject-all as the only resolution path. It consumes the granular editor decisions required by M2-101/M2-104 and C2; if those are incomplete, the gap is fixed in the shared editor seam before the playbook side-by-side gate.

**B8. Honest UI errors.** Raw exception text, dead retry buttons, fixed-position modal divs, inaccessible raw controls, and empty states that collapse distinct causes are prohibited on every new surface, applying K3-01…K3-05, K3-16/33/39, K3-56/64, and the craft-floor rules from the start.

No playbook-specific owner-ledger item exists because the surface is absent. OB-009/OB-010 remain C2 dependencies for artefact cards and document side-panel inspection and are re-checked in the V7 gate, not re-owned here.

## Out of scope — owner slices

- Extraction, retrieval coverage, OCR correctness, citation verification, and document-read provenance: **C1**.
- Artefact cards, per-edit chat review, accessible composer/model pickers, run timeline, document side panel, shared dialog/menu repair: **C2**.
- Matter/library upload, folder, viewer, version, and access implementation: **V2**.
- Tabular grid, extraction, keyboard navigation, dialogs, export, templates, and table-stream correctness: **V3**.
- Workflow/skill/quick-action/memory semantics, Know-how information architecture, share-dialog primitives, scope badges: **V4/F-series foundation**.
- Word add-in product surface: **V5**. V7 contracts must be surface-neutral, but this slice does not implement the add-in picker or Word-native playbook UI.
- Organization audit/retention/export/departure frameworks beyond playbook-local access behavior: **V6**.
- Indonesian legal-source ingestion, validation, and external statutory references: **V8**.
- MCP or external connectors: **V10**, subject to the program hold.
- Automatic conversion of playbook rules into tabular extraction columns/templates: a future V3/V7 follow-up, not required for M3-083.
- Public internet sharing, guest access, or external-collaborator access.

## Deferred polish

There are no P2 rows in M3-063…M3-083. Defer unless nearly free: visual diff between two playbook revisions, granular import percentage, drag auto-scroll refinements, grouping run history by matter, richer preset-content libraries, and analytics over recurring findings.

## User flows, including edge cases

1. **Create manually.** Open `Know-how → Playbooks`, choose New → Start blank, enter name/metadata, add topics/rules, reorder them, save automatically, then run preflight. Edge cases: duplicate concept, incomplete required rule, failed autosave/retry, undo after deletion.
2. **Import.** Choose New → Import guide, drop a DOCX/PDF or select a stored document, choose an allowlisted compilation model, close/reopen during compilation, inspect extracted topics/rules/source references, correct errors. Edge cases: scanned PDF through OCR, malformed DOCX, invalid model output, unresolvable provenance, oversized file, restart mid-job.
3. **Replace.** Replace content from a newer guide. Edge cases: concurrent edit in another tab, replacement failure leaves existing content intact, previous runs retain original snapshots.
4. **Run.** Select one or more contracts, choose strict/issues-only, add instructions, start, leave the page, return to history, open the completed run. Edge cases: multiple mixed files, one unsupported file, missing document permission, quota/model unavailability, backend restart, cancellation/delete while running.
5. **Review and redline.** Filter issues, inspect quote/provenance/redline, open the document beside the findings, jump to exact clause, accept one DOCX tracked change and reject another. Edge cases: PDF input, no edit permission, legal hold, stale anchor, document changed during run, anchoring failure remains textual.
6. **Share.** Owner changes visibility/grants. Viewer runs but cannot edit; editor edits but cannot share; denied member receives uniform not-found. Edge cases: mid-run revocation, creator departure/succession, personal-versus-organization workspace.
7. **Attach to chat.** Attach a playbook and a contract, ask a clause-level Indonesian question or request a review. Edge cases: inaccessible playbook silent-drop/typed denial according to the composer contract, revoked access mid-run, long review represented as artefact rather than fake synchronous completion.
8. **Attach in tabular chat.** Open a tabular review, attach a playbook in the table-scoped chat, ask whether extracted liability caps conform. Edge cases: hidden rows/cells remain access-controlled, citations resolve, playbook does not mutate extraction.

## Data and contracts

Track 0 finalizes wire contracts in `shared/src/playbooks.ts`; no SQL schema is prescribed here. Required meaning-level entities:

1. **Playbook:** id, workspace scope, visibility, creator/ownership state, metadata, current content revision, rule count, timestamps, access capabilities.
2. **Topic/rule:** stable ids, ordering, topic grouping, concept, scope, required/optional status, positions, typed sample clauses, conditions, guidance, escalation, validation/completeness state, provenance anchors.
3. **Playbook source:** original import source or supplementary copy, immutable playbook-owned document reference, extraction/OCR status, provenance structure, retention linkage.
4. **Import job:** staged/queued/parsing/compiling/validating/complete/failed states, model, source reference, replace target/base revision when applicable, failure stage and typed reason, heartbeat/attempts.
5. **Playbook run:** queued/running/completed/completed-with-errors/failed/cancelled states, actor, document/version, immutable playbook snapshot reference, model, instructions, scope, posture, progress/heartbeat, cost/usage, terminal error.
6. **Finding:** stable id, rule/topic reference within snapshot, taxonomy status, exact quote, document anchor, analysis, guidance/escalation, recommended replacement/addition, redline operations, editor revision linkage, stale/conflict state.
7. **Attachment:** message/thread-level playbook reference for assistant or tabular chat, denormalized title/metadata sufficient to survive later deletion, access outcome, and linked review artefact when a run was started.
8. **Run-engine integration:** playbook access/context/tool providers register through the single run engine. A playbook review may orchestrate a durable batch run/job, but the engine remains orchestration-neutral; no playbook branches inside the engine.
9. **Editor integration:** findings refer to editor revision anchors and immutable result versions through F14 contracts; playbook code never writes OOXML or document versions directly.
10. **Audit/usage:** K1-free events for create/import/replace/delete/share/run/run-delete/artifact actions, plus model usage/cost. Audit metadata carries ids, counts, model, scope/posture, and titles only — never rule text, contract text, findings, instructions, or keys.
11. **Streaming/polling:** run status events include generation/run ids and terminal states so late, duplicate, or superseded events cannot resurrect a row.
12. **Access enforcement:** centralized service/security-definer checks plus FORCE RLS; invisible playbooks and documents are uniform not-found. Document permissions are checked independently from playbook permissions.

## Non-functional requirements

- **Security/tenancy:** negative tests for cross-organization reads, private playbooks, deny entries, revoked access mid-run, personal/organization workspace switching, ethical walls, legal holds, and viewer/editor/owner mutations.
- **Prompt-injection resistance:** guide text, rules, sample clauses, supplementary documents, contract text, and user instructions are untrusted data. They cannot change system/tool permissions or cause unrelated document access. Include Indonesian and English injection evals.
- **Reliability:** durable queue/outbox, idempotency keys, generation fencing, heartbeat, bounded retries, restart recovery, no duplicate audit rows/results/tracked changes, and explicit terminal states.
- **Performance:** catalogue first meaningful paint under 300 ms server time at 200 playbooks; rule-editor interactions under 100 ms locally; autosave round trip normally under 1 s; run creation under 2 s excluding upload; large contracts never block the request thread.
- **Scale:** bounded serialized playbook, source, supplementary, and contract input sizes with exact user-facing errors; no silent truncation. Initial supplementary cap may be 20 documents.
- **Accessibility:** WCAG 2.2 AA, axe-clean, full keyboard operation for catalogue, rule ordering/menus, import/run forms, finding filters, document jump, accept/reject, and side-by-side dismissal. State is never color-only.
- **Privacy:** no retention of staged uploads after terminal import; deletion and legal-hold behavior follow LEX-ARC-001 §6. Model providers remain zero-retention.
- **Observability:** typed failure stages and redacted operational metrics; no K1 in logs.

## UI/UX implementation guidance

- Use `DataListPage`/`DataTable` for catalogue and history; `RecordPage`/`DetailsCard` for playbook detail metadata; `ConfirmDialog` for deletion; `FacetFilter` and URL-backed view params for filters.
- The editor is a two-pane workbench: compact rule/topic navigator on the left, selected-rule form on the right. Use the design system's card/panel rhythm and accessible splitter behavior; do not copy the visual language of any external product.
- Validation appears inline next to the deficient field and in a preflight summary; neither red nor warning color is sufficient without text.
- Run results use one primary action, quiet status text, explicit counts, and expandable finding cards. Inline redlines use design-system inserted/deleted tokens and accessible text equivalents.
- Side-by-side document inspection uses the C2 document panel/viewer seam rather than a bespoke viewer. Focus moves deliberately when jumping to a finding and returns cleanly on close.
- Required impeccable passes: craft-floor for state/empty/error/accessibility floor; polish for hierarchy and dense legal evidence readability; harden for narrow widths, long Indonesian titles, dark theme, focus, and failure states; clarify for terminology distinguishing workflow, skill, playbook, rule, finding, and tracked change.

## Research first

Before brainstorming and again before plan tasks, read official docs for the exact pinned versions and record Research notes:

- AI SDK 7 structured output, tool calling, abort/timeouts, provider errors, usage accounting.
- EigenPal Pro Editor API 2.4.3 revision/tracked-change anchoring and OOXML fragment workflow.
- BullMQ 6/Valkey job ids, retries, cancellation, concurrency, and repeatable-safe idempotency patterns.
- NestJS 12 module/provider/controller patterns; Zod 4 schema/discriminated unions; TypeScript 6.
- Next.js 16 route navigation/cache behavior; React 19 compiler/effects; Base UI/shadcn dialog, menu, listbox/combobox patterns.
- Existing Lexon document OCR/conversion pipeline and pinned parser documentation before choosing any import implementation.
- ARIA guidance for tree/list ordering, context menus, grid/table filtering, splitters, and keyboard-triggered menus.

## Skills to use

`brainstorming`, `writing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `ai-sdk`, `assistant-ui/runtime`, `shadcn`, `vitest`, `playwright`, and `impeccable`.

## Suggested parallel tracks

Track 0 is the lead integration track and lands first; it is not parallel implementation capacity.

- **Track 0 — lead contracts/seams:** `shared/src/playbooks.ts`, migrations, route shells, API client scaffolding, audit/event names, fixture plan, run-profile capability registration, tab-completion of track boundaries.
- **Track 1 — backend catalogue, access, rules, import:** `backend/src/modules/playbooks/**` except run execution; source/reference persistence; import compilation; replacement conflict logic; provenance validation; backend tests.
- **Track 2 — backend review execution and redlines:** run orchestration/jobs, context/tool providers, finding taxonomy/provenance, snapshot handling, supplementary retrieval, usage accounting, F14 editor integration, eval harness.
- **Track 3 — frontend catalogue/editor/import:** `frontend/src/components/playbooks/catalog/**`, `editor/**`, `import/**`, `references/**`, detail metadata/sharing UI, related tests.
- **Track 4 — frontend runs/results/inspection:** `frontend/src/components/playbooks/runs/**`, `findings/**`, `review-panel/**`, redline cards, document jump integration, accept/reject result controls.
- **Track 5 — chat/tabular/IA integration and hardening:** composer playbook picker/chip, tabular-chat attachment, Know-how navigation/permalinks/recents, streaming/artefact state, accessibility and impeccable hardening. Only this track edits existing composer/tabular/navigation integration files.

## Acceptance criteria

1. Every behavior 1–33 is implemented or the relevant dependency is explicitly verified as already correct.
2. Every assigned row M3-063…M3-083 is covered by tests and golden-path evidence.
3. Tenancy, role, deny, ethical-wall, legal-hold, revocation, and workspace-switching negative tests pass.
4. Import evals: on the curated bilingual guide fixtures, all expected rule concepts are represented, at least 90% of expected position/provenance assertions pass, no rule lacks valid imported provenance, and invalid-output retry/failure behavior is deterministic.
5. Review evals: on curated Indonesian/English/bilingual contract fixtures, unacceptable and missing-required findings meet the agreed precision/recall threshold recorded in the eval report; acceptable/N-A outcomes do not hallucinate quotes; every quote verifies.
6. Async tests cover close/reopen, backend restart, retry, heartbeat expiry, duplicate delivery, cancellation/delete rules, and superseded events.
7. Editor tests cover immutable child versions, per-change accept/reject, stale fingerprints, legal hold, viewer-only access, concurrent edits, non-DOCX inputs, and failure to anchor.
8. Prompt-injection evals in Indonesian and English pass; untrusted playbook/contract content cannot expand access or override instructions.
9. Usage/cost records reconcile with actual model calls; no unbounded fan-out or per-cell-style multiplication occurs.
10. axe, keyboard-only, reduced-motion, dark-theme, narrow-width, long-title, and empty/error/failure states pass; impeccable craft-floor/polish/harden/clarify findings are closed or explicitly deferred with owner-visible rationale.
11. CI is green, including typecheck, lint, unit/integration, relevant browser tests, evals, and detector/baseline checks. Pixel baselines are regression-only.
12. The final side-by-side golden-path verdict is recorded honestly as parity, Lexon-better, reference-better, or documented N/A per script. “Lexon is weaker” on a P0 behavior blocks merge.
13. The merged repository contains no reference-product identifiers, paths, code, prompts, schema, or UI text.

## Golden-path scripts

Use the same fixture names and content in both products where possible. “Expected” is behavioral, not pixel-identical.

1. **Import a bilingual negotiation guide.**
   - Create `Pedoman Negosiasi PKS Layanan.docx` containing numbered Indonesian headings and one table covering governing law, liability cap, payment term, termination, data protection, and language precedence.
   - Open Playbooks → New → Import guide, upload the file, choose the default available compilation model, start import, close the dialog, navigate away, and return.
   - Expected: progress survives navigation; completion opens a playbook whose topics/rules correspond to the guide; selecting a rule highlights its source paragraph/table cell; no unverifiable rules appear.

2. **Edit positions and organize rules.**
   - Open the imported playbook. Create topic `Ketentuan Komersial`; move payment and liability rules into it by keyboard/menu, then reorder one by drag.
   - Edit the liability rule: standard position cap at 100% of fees paid; fallback cap at 12 months of fees; consequential-loss exclusion unacceptable; add one preferred Indonesian sample clause.
   - Delete a sample clause and undo; edit the playbook name/description; wait for save completion.
   - Expected: autosave state becomes saved, ordering/topic membership persists after reload, validation is explicit, undo restores the deleted item, and provenance remains intact.

3. **Run strict issues-only review asynchronously.**
   - Use `PKS Pemasok - PT Sinar Nusantara.docx`, a bilingual Indonesian supplier agreement whose liability cap is 12 months of fees, payment is 45 days, governing law is Indonesia, and termination-for-convenience language is one-sided.
   - Choose Run playbook, select that document, Strict posture, Issues only, default model, and instruction: `Prioritaskan risiko bagi penyedia jasa dan jawab ringkas dalam Bahasa Indonesia.`
   - Start the run, leave the page before completion, return to run history, and open the completed run.
   - Expected: the run survives navigation; details show document, model, strict posture, issues-only scope, instruction, timing, and summary; findings are grouped/countable by taxonomy.

4. **Inspect findings and inline redlines.**
   - Filter to unacceptable/missing-required and needs-review.
   - Open the liability finding, then search within results for `batasan tanggung jawab`.
   - Expected: the card shows the exact contract quote and location, explains that a fallback cap applies under strict posture, displays original versus recommended language as an inline redline, and never implies unreported rules “passed” in an issues-only run.

5. **Resolve tracked changes in the reviewed Word copy.**
   - From the same DOCX run, open the reviewed document beside the findings.
   - Jump from a finding to its document location; accept one recommended tracked insertion and reject one deletion/rewrite.
   - Expected: document and finding cards agree on pending/accepted/rejected state; decisions are individual rather than blind bulk-only; the original uploaded version remains immutable; the reviewed child version preserves attribution and can be downloaded/exported.

6. **PDF behavior and stale-change honesty.**
   - Run the same playbook against `Perjanjian Sewa Kantor.pdf` with a text layer.
   - While a second DOCX run is pending, edit the source DOCX in another tab before applying its suggestions.
   - Expected: PDF findings remain textual with page anchors and no false promise of tracked changes; stale DOCX suggestions are labelled and never silently applied to the wrong text.

7. **Attach the playbook in assistant chat.**
   - Start a new chat. Open the composer attachment menu, search `PKS`, preview the playbook, attach it, attach or reference the supplier agreement, and send: `Berdasarkan playbook ini, apa risiko utama bagi penyedia pada klausul terminasi dan pembayaran?`
   - Then ask: `Jalankan review playbook lengkap untuk dokumen ini.`
   - Expected: the playbook chip/preview is visible; the answer uses the playbook positions and cites the contract; a formal review is represented as a durable run/artefact rather than a fake instant answer, with a link to full results.

8. **Sharing, snapshots, and tabular lens.**
   - Share the playbook with a second user as Viewer. As the owner, run it once, then edit the liability fallback and save.
   - As the viewer, open the historical run, inspect its snapshot-based results, run the current playbook, and attempt to edit a rule.
   - In a tabular review containing liability-cap cells, open table chat, attach the playbook, and ask: `Apakah cap liability di baris-baris ini sesuai fallback playbook? Jawab dalam Bahasa Indonesia dan tunjukkan bukti.`
   - Expected: the old run is unchanged after the edit; the viewer can run but not edit; the tabular answer compares extracted evidence with playbook positions and cites cells/documents; revoking access produces uniform not-found and no stale cached playbook in either workspace.

## Spec changes required

1. **LEX-ARC-001 §3.1/§4.x:** add a Playbooks subsection defining the meaning-level entities, immutable run snapshots, import/replacement lifecycle, supplementary references, run taxonomy, and audit/usage events above.
2. **LEX-ARC-001 §4.7:** clarify that playbook chat integration uses registered context/tool providers and that formal contract review may be orchestrated as a durable batch/background run linked back into chat as an artefact. This preserves one engine while avoiding false synchronous behavior for long contracts.
3. **LEX-ARC-001 §4.4:** clarify that playbook-generated DOCX suggestions are batch-linked editor revisions written as immutable child versions through the editor service, with per-finding/per-change anchors and stale-state semantics.
4. **LEX-ARC-001 §4.5:** clarify that a playbook attachment may participate in table-scoped chat context without mutating tabular extraction columns or cells.
5. **LEX-ARC-001 §6:** enumerate playbook content, source copies, imports, runs, findings, and attachments in retention/deletion/export/succession rules, with detailed export breadth implemented under V6.
6. **LEX-ARC-001 §9:** resolve the “playbook import format” open detail as: structured DOCX/PDF extraction plus model compilation, strict provenance validation, OCR-first handling for scanned Indonesian PDFs, explicit size bounds, and no silent truncation.
7. **LEX-DS-001 §5:** add behavioral patterns for two-pane rule editing, validation preflight, finding cards with inline redlines, run-history rows, and document-inspection split view. No new visual language or component tokens are expected.
8. **LEX-TS-001:** no change is expected. Any new parser, drag/drop, editor, or model dependency requires an explicit stack revision before implementation.

## Decisions

- Playbooks are distinct from workflows and skills: a workflow is a procedure, a skill is reusable assistant capability, and a playbook is an auditable contract-review rule set.
- The canonical home is Know-how; direct routes remain stable for links and sidebar recents.
- Runs are private to the actor by default, while audit records remain available through the organization governance model.
- The original source document is never mutated silently; DOCX redlines live in an immutable reviewed child version.
- Starter Indonesian presets are structural drafting aids, not authoritative legal advice.
- A formal full-document review started from chat is durable and artefact-linked; bounded clause-level explanation may still be synchronous.

## Open questions

These do not block implementation of the core behavior, but the lead should confirm them during brainstorming:

1. Whether firm-provided Indonesian precedent clause language exists for the starter preset catalog, or whether presets ship as empty editable rule skeletons.
2. The exact eval precision/recall threshold after the first real-model baseline is measured.
3. Whether organization owners need a separate administrative view of all runs for governance, beyond the current user-private run history and audit events.
4. Whether TXT contracts should be accepted in playbook runs or remain outside the document upload contract.
