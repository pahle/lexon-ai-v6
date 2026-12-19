# R1 — Process audit: brief → spec/plan → code

Audit date: 2026-12-19. Read-only audit.

Paths abbreviated below:

- `LEXON` = `/Users/pahle/Developer/Work/lexon-ai-v6`
- `BG` = `/Users/pahle/Developer/Work/lexon-brief-generator`
- `MIKE` = the reference checkout under `scratchpad/ref/mike`

## Executive verdict

The process is **not fundamentally broken as an engineering-control system**. It is very good at producing tenancy checks, RLS tests, migration discipline, audit events, eval harnesses, CI matrices, evidence ledgers, and visual regression artifacts. Reviews did catch real backend and concurrency defects.

It is **fundamentally mis-weighted as a product-development process**, and the mis-weighting is large enough to explain why Lexon feels far below Mike. The chain optimizes for *proving compliance* rather than *making the core legal workflow excellent*. In practice:

1. **Research captured Mike's feature list, not Mike's interaction depth.** The research notes are extremely thin: F7 documents is 12 lines (`BG/notes/F7-documents.md`), F8 citations is 27 lines (`BG/notes/f8-reference-research.md`), F13 tabular review is 60 lines (`BG/notes/f13-tabular-review-research.md`). They do not document the detailed in-context panels, direct manipulation, retry behavior, creation-time document attachment, or interaction density that make Mike feel like a workspace.
2. **Early briefs were concrete; late briefs became compressed acceptance checklists.** F2/F4 describe screens, flows, states, and copy. F12/F13/F14/F19 mostly describe backend invariants and delegate almost all presentation to static prototype states. The prototype gate then verifies resemblance to Lexon's own static HTML, not whether the resulting workflow is as useful as Mike's.
3. **The core loop was not made excellent before breadth.** Chat was merged on 2026-11-14, but the F4 review already flagged a fragile ~1,900-line client and 1-second polling. F6 later found terminal races, SSE starvation, and streams not closing. Nevertheless, once F8 citations landed on 2026-12-10, the project immediately expanded into memory, workflows, production operations, quotas, retention, web research, skills, subagents, DOCX editing, and tabular review in roughly one week.
4. **The gates measure the wrong proxy.** They check exact-head CI, migration blocks, envelope byte budgets, zero-orphan deletion, axe, and pixel similarity. They almost never ask: "Can a lawyer complete the Mike-grade golden path faster and more confidently in Lexon?" The one explicit process admission is damning: the F2 reviewer checked behavior/tests/CI but "never rendered the pages" (`BG/reviews/F2-review.md`, addendum).
5. **The implementation chain is often faithful to defective or reduced inputs.** In the citation example below, Lexon implemented exactly what the F8 brief said — popover, then navigate to a document page — but that brief had already lost Mike's more important behavior: opening the cited document beside the chat, in a tab, with the quote highlighted, without leaving the conversation.

So: **keep the engineering discipline, but rebuild the product/UX half of the methodology.** Do not merely add more gates. Remove or demote the ceremony that does not protect user experience, and add a small number of ruthless end-to-end product gates.

---

## 1. What the authoritative process actually optimizes for

The brief template itself is reasonable on its face: observable behaviors, user flows, contracts, NFRs, acceptance criteria (`LEXON/docs/briefs/README.md`). The cross-cutting rules, however, already reveal the gravitational pull of the process:

- every read path gets negative cross-tenant/cross-project tests;
- every AI-facing slice adds evals and prompt-injection cases;
- every UI slice starts from a shadcn/assistant-ui block, commits screenshots in light/dark and desktop/mobile for owner approval, then locks them as Playwright baselines.

Nothing equivalent says: compare the finished workflow against Mike, measure task completion, inspect interaction depth, or require the core loop to reach a quality bar before breadth.

The design system is extremely precise visually. Example: chat thread and composer dimensions, spacing, shadows, reason lines, accessible names, and scroll-button position are specified down to pixels (`LEXON/docs/specs/LEXON-03-DESIGN-SYSTEM.md` §5). Prototype fidelity requires one capture per state, same fixture content, comparison sheets, and a 1.5% differing-pixel gate (§5.6).

That is not useless. It prevents drift. But it is **layout fidelity, not product quality**. A perfectly pixel-identical implementation of a shallow static prototype is still shallow.

The technology specification likewise institutionalizes heavy verification: Vitest, Playwright, Stryker mutation testing, k6 load testing, SBOM/Trivy/OSV/Renovate, exact pins (`LEXON/docs/specs/LEXON-01-TECHNOLOGY-STACK.md`). These are appropriate for a legal product, but the process never developed a comparably serious **interaction-quality specification**.

---

## 2. Brief content classification

Method: manual line-level estimates, rounded to the nearest few percent. "UX" means lines describing what a user sees/does: screens, flows, interactions, states, copy. "Backend/ops" includes data, security, tenancy, engine, infra, privacy, quotas. "Ceremony/process" includes research instructions, skills, references, acceptance gates, spikes, migration/prototype coordination, CI/evidence requirements. Percentages are estimates because many bullets mix categories, but the pattern is not close enough to be ambiguous.

| Brief | User-facing behaviour / UX | Backend / infra / security / ops | Testing / CI / gates / evidence / process |
|---|---:|---:|---:|
| F0 Foundation | ~0–1% | ~74% | ~25–26% |
| F2 App shell & design system | ~43–45% | ~25% | ~30–32% |
| F2.1 Visual rework | ~55% | ~10% | ~35% |
| F4 Chat | ~27–29% | ~43–45% | ~28% |
| F12 Subagents | ~9–10% | ~64–66% | ~25–26% |
| F13 Tabular Review | ~14–18% | ~53–56% | ~29–31% |
| F14 DOCX Editor | ~20–22% | ~53–55% | ~25–27% |
| F19 Word Add-in | ~16–17% | ~55–56% | ~28% |

### The early briefs are concrete

F2 says exactly what the user sees and does. Examples:

- Appearance is "a radio group with a visible label and a short preview of each option" (`LEXON/docs/briefs/F2-app-shell-design-system.md`).
- The keyboard test is not abstract accessibility compliance; it is a concrete journey: sign in, open the organization switcher, switch organization, open Settings, change theme, sign out, with visible focus throughout.
- F4 enumerates exact chat states: new chat, thinking, streaming, reasoning collapsed/expanded, complete with action bar, copied toast, inline edit, branch picker, stopped, run error, reconnecting, loading skeleton, dark theme (`LEXON/docs/briefs/F4-chat.md`).
- F4 gives exact behavioral outcomes: reload mid-answer reconnects with `Last-Event-ID` and continues without lost or duplicated text.

F2.1 is even more explicit about form behavior: password visibility toggles, field-level errors with `aria-invalid`, pending buttons with `Spinner`, form-level alerts, Sonner confirmations, `Empty`/`Skeleton`, destructive `AlertDialog` (`LEXON/docs/briefs/F2.1-visual-rework.md`).

### The late briefs are much thinner as UX specifications

F12's entire frontend substance is compressed into one prototype bullet. It says the subagent block should reuse "clean, restrained, no decorative clutter" visual language and lists broad states (`LEXON/docs/briefs/F12-subagents.md`). "Clean, restrained" is taste, not a testable interaction specification. It does not define keyboard behavior, focus restoration, density, what happens with long titles/briefs, how parallel progress is ordered, how errors are expanded, or how the user compares multiple child outputs.

F13 is a consequential workspace feature, but its user-flow section is only eight lines. The detailed requirements are dominated by extraction scheduling, quotas, citation verification, SSE, export isolation, audit, lifecycle, and evals (`LEXON/docs/briefs/F13-tabular-review.md`). There is almost nothing about row/column selection, direct manipulation, resizing, filtering, sorting, cell expansion, bulk operations, content extremes, or how the user moves between grid, source document, and chat.

F19 repeatedly uses non-specifications such as "a clear retry prompt" and "a clear non-crashing upgrade banner" (`LEXON/docs/briefs/F19-word-addin.md`). Clear *what*, exactly? What does the user do next? Is the selection preserved? Does the token clear? Can they retry in place? These are the details that decide whether the add-in feels professional.

### But the problem is not merely "too few pixels specified"

LEX-DS-001 already contains many pixels. The problem is that the late process substitutes **static state captures** for **interaction design**.

The prototype README says `source/prototype.html` is a clickable prototype and a design artifact, while the product should be built from shadcn/assistant-ui "styled to match it" (`LEXON/docs/design/f4.1-prototype/README.md`). Revision 31 then defines eight static tabular states — list, estimate, grid, drawer, confirmation, chat panel, share, export. This is useful visual documentation, but it does not specify the *interactive behavior between those states*.

Mike-level UX lives in those transitions and affordances: direct opening, side-by-side context, inline expansion, retry without re-upload, keeping selection/scroll/state, dense but readable content, consistent recovery. Those are exactly what the thin research notes and late briefs do not capture.

---

## 3. Time and effort allocation

### Commit classification

I classified all 152 commits on `main` from 2026-10-31 through 2026-12-18 by subject. This is necessarily a heuristic because squash commits can contain mixed work, but it is directionally useful.

| Category | Count | Share |
|---|---:|---:|
| Feature implementation | 48 | 31.6% |
| Docs / briefs / specs / process | 42 | 27.6% |
| Baseline / evidence / ledger / visual ceremony | 33 | 21.7% |
| Hardening / flakes / CI / security | 17 | 11.2% |
| Merge / branch catch-up | 5 | 3.3% |
| Other / uncategorized | 7 | 4.6% |

Thus only about one third of commit subjects are recognizably feature implementation. Even if some docs commits were necessary product specification, **about two thirds of the visible project motion was process, hardening, evidence, visual governance, or branch management rather than direct feature construction.**

### Weekly pattern

| ISO week | Total commits | Interpretation |
|---|---:|---|
| 2026-W44 | 19 | Foundation/identity setup, mostly docs plus initial implementation |
| 2026-W45 | 5 | F2/F2.1 shell and visual rework |
| 2026-W46 | 6 | F3 engine and F4 chat landing |
| 2026-W47 | 21 | Dominated by F4.1 visual/prototype/baseline work: 13 of 21 classified as visual/evidence ceremony |
| 2026-W48 | 26 | F4.2–F4.5 hardening, flakes, dependency/security work, then F5/F6 start |
| 2026-W49 | 7 | F6 completion and F7 start |
| 2026-W50 | 55 | Explosion of parallel breadth: F7–F21 slices, F20 ops, F17/F18, web research; 29 feature commits but still 9 docs/process, 9 ceremony, 4 hardening, 4 merges |
| 2026-W51 | 13 | F21/F12/F14/F13 closeouts and evidence |

The raw sequence is visible in `git log`: F4 chat merged 2026-11-14; F4.1 brand refresh merged 2026-11-19; F4.2 hardening 2026-11-21; F4.4/F4.5 by 2026-11-24; F6 only merged 2026-12-03; F7/F7.1/F7.2/F8/F9 landed between 2026-12-06 and 2026-12-11; then F10/F20/F17/F18/F11/F21/F12/F14/F13 all appear between 2026-12-12 and 2026-12-18.

### Lines of code versus verification/evidence mass

Approximate line counts from the working tree, counting text-like source files and excluding generated dependency/build directories:

| Area | Approx. lines |
|---|---:|
| Product source in `frontend/src` + `backend/src`, excluding obvious test files | 159,174 |
| of which frontend source | 56,782 |
| of which backend source | 102,392 |
| `shared/src` contracts | 6,425 |
| Test files/directories (`frontend/test`, `backend/test`, test-like files in src) | ~254,322 |
| `evals/` package | ~11,736 |
| `docs/references` evidence | ~75,986 |
| `docs/superpowers` specs + plans | ~21,995 |
| `docs/briefs` | ~7,282 |
| authoritative `docs/specs` | ~2,158 |
| `scripts/` | ~21,566 |
| root checkpoint files | 978 |

These counts are not a moral judgment — a legal product needs tests — but they show the center of gravity. Test/evidence/process mass is far larger than product source mass. Backend source is nearly twice frontend source. The product's visible interaction layer is the minority artifact.

The artifact count is even more revealing:

- `docs/design`: 769 files
- `docs/references`: 2,966 files
- keyword `STOP` appears in 162 files under docs/scripts/.github
- `evidence` in 177 files, `acceptance` in 136, `baseline` in 143, `load` in 243

There are dedicated workflows for chat SSE load, F4 search benchmark, F6 list gate, flake rounds, real evals, and supply chain (`LEXON/.github/workflows/`). There are scripts for visual capture locking, visual comparison, contact sheets, pending selection, baseline promotion, chat-load evidence, OCR verification, SBOM, spike harnesses, and more (`LEXON/scripts/`).

### Concrete example of ceremony crowding out product work

The F13 plan has 20 tasks. Tasks 1–16 are contracts, migrations, APIs, scheduler, worker, citations, SSE, chat profile, XLSX, usage, lifecycle, evals, and the STOP(c) backend gate. Product frontend implementation is compressed into **one task**, Task 18 (`LEXON/docs/superpowers/plans/2026-12-16-f13-tabular-review.md`, lines 185–193). Tasks 19–20 are again gates/evidence/promotion.

For a feature whose user value is primarily a high-density interactive workspace, the plan allocates one implementation task to the entire review list/grid/drawer/manual-edit/stale flows plus chat/share/export UI. That is backwards.

---

## 4. Did the gates check the right things?

### They checked real risks — and caught real defects

This must be said plainly: the backend/compliance review process was not theater. Examples:

- F1 review caught TenantGuard making every workspace request depend on Valkey limiter availability (`BG/reviews/F1-review.md`).
- F4 review documented strong RLS/privacy/deletion evidence and concrete chat-client risks (`BG/reviews/F4-review.md`).
- F5 review found race/expiry details and recorded implementer fixes, including the paused composer being unreachable in a real browser (`BG/reviews/F5-review.md`).
- F6 review says spec review found two critical design flaws before coding and stabilization found real chat/SSE bugs (`BG/reviews/F6-review.md`).

Those are valuable. The problem is not that these gates exist. The problem is that there is no equally serious product-experience gate.

### The reviews themselves admit the UX blind spot

The F2 review addendum is the clearest evidence in the whole process:

> "My review checked behavior, tests, and CI but never rendered the pages" (`BG/reviews/F2-review.md`).

The same addendum records that the UI was far from the requested blocks, that design rules "destroyed their proportions," auth became a generic card, and the thread was reduced to a heading and textarea.

The corrective was understandable but incomplete: pristine scaffolds, prototypes, screenshot approvals, pixel baselines. That catches visual drift. It does not tell whether the product flow is good.

### Visual review measures fidelity to Lexon's own prototype, not Mike-level usefulness

The visual playbook says only CI captures count, every comparison sheet is reviewed by eye, and the 1.5% gate decides deviations (`BG/playbooks/visual-review.md`). The review playbook then says prototype comparison sheets are approved by eye, differences are grouped as rendering noise/approved deviations/real, and rounds are capped (`BG/playbooks/review-implementation.md`).

Again: useful for consistency, insufficient for product quality.

F5 is a concrete example. Its review records **four owner eye-review rounds** and **40 over-gate rows** written into `deviations.md` in three cause groups, after which goldens and approval metadata were written (`BG/reviews/F5-review.md`). A process that can absorb 40 over-gate deviations is not really enforcing a quality bar; it is administering deviations.

F7.1 shows the positive version: pixel review caught a 56,067px regression, truncation, unrealistic fixtures, and copy problems (`BG/reviews/F7.1-review.md`). But even here the object of comparison is the prototype, not Mike or a user task.

### Reviews stop exactly when breadth accelerates

`BG/reviews/` contains substantive review files only through F7.1, plus F6 defect notes. There are no equivalent review files for F7.2, F8, F9, F10, F11, F12, F13, F14, F17, F18, F20, or F21. Yet `BG/STATE.md` says nine full slices shipped on `main` and repeatedly describes closeout in terms of migrations, prototype revisions, baseline counts, workflows, and costs:

- F21: migrations 0125–0132, prototype r28, **680 baselines promoted**;
- F12: migrations 0140–0146, prototype r29, **32 baselines promoted**, SSE semaphore, matrices green;
- F14: migrations 0160–0173, prototype r30, **40 baselines promoted**;
- F13: migrations 0180–0183, prototype r31, **508 baselines promoted**, live calibration cost, all workflows green.

Those are production-control facts, not user-experience judgments. There is no comparable sentence saying the owner or reviewer performed the golden path end to end and compared it with Mike.

---

## 5. Slice ordering: core loop before breadth?

### The nominal ordering was logical

On paper, the ordering made sense:

1. F0 foundation
2. F1 identity
3. F2 shell
4. F3 engine
5. F4 chat
6. F5 tools
7. F6 matters
8. F7 documents
9. F8 retrieval/citations
10. then memory/workflows/research/subagents/tabular/editor/etc.

That is the right skeleton. The failure is that the team did not stop after the skeleton became minimally usable and make it excellent.

### The core loop was still risky when breadth started

F4's own review flagged the frontend chat client as the main risk: about 1,900 lines across runtime/transport/stream, three state sources, 13 of 21 commits being fixes, unstable branch-change APIs, and 1-second full-tree polling while a run was active (`BG/reviews/F4-review.md`).

F6 later found more core-chat defects: terminal race, edit clobbering, SSE lease-renewal starvation, and run-event streams never closing for incremental subscribers (`BG/reviews/F6-review.md`).

Nevertheless, the process kept moving. F7 even had a post hoc correction: the deletion ledger "was never implemented despite F7 acceptance" and was discovered only in F7.2 (`BG/reviews/F7-review.md`).

### The breadth explosion is unmistakable

The end-to-end loop only became theoretically complete when F8 retrieval/citations merged on 2026-12-10. Then the repository immediately did this:

- F9 memory brief 2026-12-10, merged 2026-12-11
- F10 workflows brief 2026-12-11, merged 2026-12-12
- F20 production operations brief/merge 2026-12-12
- F17 quotas/audit merged 2026-12-12
- F18 retention/deletion merged 2026-12-13
- F11 web research merged 2026-12-13/14
- F21 skills merged 2026-12-15
- F12 subagents merged 2026-12-16
- F14 DOCX editor merged 2026-12-17
- F13 tabular review merged 2026-12-18

This is visible in the git log and summarized by `BG/STATE.md`. F20 production operations and F17/F18 enterprise lifecycle landed before the differentiating user experiences — tabular review and document editing — were proven. F21 skills also landed before F12/F13/F14. That is not "core loop excellent before breadth." It is roadmap compression driven by feature count.

The correct sequence after F8 should have been a hard stop: owner-driven golden-path sweep, bug fixing, interaction redesign, performance work, and only then one differentiating slice at a time.

---

## 6. Translation losses: three concrete traces

### Trace 1 — Citations: Mike opens source beside the chat; Lexon navigates away

**Mike behavior.** In Mike, clicking a citation pill calls `openCitation`, resolves the document, and upserts a **citation tab** in the assistant side panel with the citation and its siblings (`MIKE/frontend/src/app/components/assistant/ChatView.tsx`, lines 378–413). The side panel design explicitly says each tab can show a document, a citation whose quote is highlighted, or a tracked change; "the chat's citation pills and edit cards select what it highlights" (`MIKE/frontend/src/app/components/assistant/AssistantSidePanel.tsx`, lines 29–35). Mike even has careful error handling explaining why a citation cannot open rather than leaving a dead control (`ChatView.tsx` lines 330–375).

**Research compression.** The F8 research note reduces this to: "Numbered inline citation controls … open the source at the referenced page/paragraph" (`BG/notes/f8-reference-research.md`). It omits the crucial interaction context: beside the chat, tabbed document workspace, quote highlight, sibling citations, and graceful access/deletion messaging.

**Brief encodes the reduced version.** F8 requires hover/focus popover preview, then "Clicking opens the existing F7/F7.1 document viewer at the exact page/paragraph with highlight/scroll-to-anchor" (`LEXON/docs/briefs/F8-retrieval-citations.md`). This is not a careless implementation; it is a faithful implementation of a reduced requirement.

**Code implements the reduced version.** Lexon's citation pill renders a popover. The popover title is an `<a>` whose href is generated by `citationHref` (`LEXON/frontend/src/components/chat/citation-markdown.tsx`). That href routes to `/matters/<project>/documents/<document>?page=…&anchor=…`. The document route then parses the query string and passes `initialPage`/`citationAnchor` into `DocumentPage` (`LEXON/frontend/src/app/(workspace)/matters/[id]/documents/[documentId]/page.tsx`).

**Loss.** The user leaves the conversational workspace to inspect the source. Mike keeps the legal answer and the cited evidence side by side. That is not a cosmetic difference; it changes verification speed and the feeling of being in a legal workbench. The loss happened at research/brief time, not primarily in coding.

### Trace 2 — Project/matter creation: Mike makes document attachment part of creation; Lexon reduces creation to three fields

**Mike behavior.** Mike's `NewProjectModal` is explicitly a multi-step flow that "collects project details, pending access choices, and documents before creating the project" (`MIKE/frontend/src/app/components/projects/NewProjectModal.tsx`, line 50). It has a `documents` step, file input handling, stable per-file upload ids, duplicate filename handling, retry bookkeeping, partial-upload recovery, and creation only after grants/documents are handled (lines 80–110, 183–199, 226–334, 420–433). This is core first-run UX: a lawyer creates a matter because they already have documents.

**Research omission.** The F7 research note describes upload sessions and processing in 12 lines but never mentions creation-time attachment or retry semantics at the project-creation UX level (`BG/notes/F7-documents.md`).

**Brief/spec exclude it.** F6 explicitly says documents are later F7 (`LEXON/docs/briefs/F6-projects-ethical-wall.md`). Its create behavior is only "name, matter number, practice area". The F6 spec repeats that documents are out of scope. No later F7 brief appears to retrofit creation-time upload into the Matter creation flow.

**Code implements the reduced version.** Lexon's `NewMatterDialog` is a single form with exactly three fields — name, client/matter number, practice area — then Cancel/Create (`LEXON/frontend/src/components/matters/new-matter-dialog.tsx`, lines 130–205). Upload exists later in the documents card, but not as part of the creation journey.

**Loss.** The first real user action becomes bureaucratic rather than task-oriented: create empty matter, enter it, find documents card, upload. Mike lets the user carry their actual work into the matter at the moment of creation and handles partial failure honestly. This is a textbook example of copying the feature inventory while missing the workflow.

### Trace 3 — Tabular review: Mike has dense direct manipulation; Lexon has a thinner status grid

**Mike behavior.** Mike's table component carries row selection, uploading rows, drag-over state, hidden-document accounting, document opening, cell expansion, citation clicks, column editing/deletion, and document addition in its props (`MIKE/frontend/src/app/components/tabular/TRTable.tsx`, lines 57–89). It has select-all and per-row selection, skeleton uploading rows, and rich document-cell behavior. Individual cells support click-to-expand inline overlays, markdown rendering, citation pills that directly invoke source navigation, and a "See details" path (`MIKE/frontend/src/app/components/tabular/TabularCell.tsx`, lines 260–315).

**Research compression.** The F13 research notes say only that live state transitions stream and that clicking a cell opens a detail drawer with citations and manual controls (`BG/notes/f13-tabular-review-research.md`). They do not capture row selection, inline expansion, direct citation pills, upload-in-grid states, or the dense interaction model.

**Brief/design further abstract it.** The F13 brief says clicking a cell opens a detail drawer (`LEXON/docs/briefs/F13-tabular-review.md`) and gives high-level flows. The design-system amendment does specify sticky columns, keyboard navigation, non-color states, and the drawer (`LEXON/docs/specs/LEXON-03-DESIGN-SYSTEM.md` §5.9) — useful, but still centered on state display rather than Mike's direct manipulation.

**Code implements a simplified grid.** Lexon's `TabularGrid` uses fixed widths (document 220px, extraction 148px, row 44px) (`LEXON/frontend/src/components/tabular/tabular-grid.tsx`, lines 31–34). A done cell truncates its text and appends only a numeric citation count pill (lines 297–304). Clicking the cell merely calls `onSelect` (line 271). There is no inline expansion overlay, no markdown/citation pill inside the cell, no row-selection model, no uploading-row representation, and no column-width/direct manipulation comparable to Mike in this component. The production code gap is also quantitative: Lexon's entire tabular frontend is ~2,628 lines across 11 files; Mike's equivalent directory is ~15,643 lines (including tests; roughly 10k excluding them).

**Loss.** The implementation passes the brief's visible-state checklist but loses the density and immediacy that make tabular review a workspace rather than a report grid. Again, much of the loss happened before coding: the research never captured the behavior as a requirement.

---

## 7. Why the output became inconsistent despite all the documentation

The documents are voluminous, but they are not aligned around the same kind of quality.

1. **The authoritative design system is visual, not experiential.** It gives exact pixels and states, but little navigation architecture, interaction semantics, or task-flow priorities.
2. **Briefs mix eras.** Early slices specify interaction; late slices assume the prototype fills the gap. That produces inconsistent implementation depth across features.
3. **The prototype is a moving target.** Revisions accumulate feature states (r14 through r31+). The design system change history shows repeated reversals and additions driven by visual review. This suggests local correction, not a stable UX model.
4. **The implementer is rewarded for evidence production.** Plans end in gates, ledgers, exact-head matrices, capture packets, and baseline promotion. That is what the agent optimizes.
5. **Parallel tracks amplify inconsistency.** STATE describes Track A/Track B parallel slices and automatic next-slice startup. When multiple agents implement different surfaces against a static prototype, the interface converges visually but not behaviorally.

---

## 8. What should change

These are specific changes, not generic "improve UX" advice.

### A. Rebuild research notes as interaction specifications

For every feature, the brief generator should produce:

- a screen-by-screen interaction map;
- every control, what it does, disabled/hidden states, keyboard behavior;
- direct-manipulation behaviors (expand, select, drag, resize, jump, retry);
- recovery behavior for partial failure;
- navigation context: what opens in place, side panel, dialog, or new page;
- realistic content extremes;
- annotated screenshots or recordings from Mike, stored on the dirty side only;
- a "do not lose these behaviors" list.

The current 12–60 line notes are not research artifacts adequate for a clean-room UX clone.

### B. Add one golden-path gate and make it blocking

Before any more breadth, require a repeatable owner/reviewer run:

1. sign in;
2. create a matter;
3. attach/upload real contracts during creation or immediately afterward;
4. ask a question in matter chat;
5. inspect streaming/reasoning;
6. open and verify citations without losing the chat;
7. run a small tabular review;
8. open a cited cell source;
9. redline/export a DOCX.

Measure completion time, dead ends, confusing states, visual instability, and recovery. Compare Lexon and Mike side by side using the same scripts/tasks. This is not a vanity usability test; it is the missing acceptance gate.

### C. Freeze breadth until the golden path is excellent

Do not start F15/F16 or any new convenience feature. Finish the loop already promised. No parallel feature tracks until the owner can say the core loop is better than Mike in at least one measurable way and no worse in the baseline workflows.

### D. Rebalance briefs and plans

For user-facing slices, require at least half of the brief's behavioral content to be user-visible behavior. Every backend requirement should cite the user outcome it protects. In plans, frontend interaction implementation cannot be one terminal task after 15 backend tasks. Put vertical slices earlier: thin end-to-end flow first, then harden.

### E. Demote pixel fidelity from product acceptance to regression control

Keep baselines, but only after interaction acceptance. A pixel match is neither sufficient nor primary. The acceptance question should be: "Does this behave correctly and feel coherent?" Pixels then prevent later regression.

### F. Add an interaction review checklist to every review

The reviewer must personally exercise:

- mouse and keyboard paths;
- narrow/wide and long-content cases;
- loading, empty, error, retry, cancellation;
- navigation context preservation;
- focus/scroll/selection preservation;
- cross-feature consistency.

Write the result in the review. "CI green" is not a UX review.

### G. Reduce ceremony that does not protect users

Keep security, RLS, tenancy, privacy, deletion, and injection gates. Re-evaluate the marginal value of per-slice evidence ledgers, repeated envelope byte budget work, massive one-off visual state inventories, mutation compensations, and load benchmarks when the basic user journey remains rough. Some are useful, but they should be risk-triggered rather than universal ritual.

### H. Make prototypes interactive where interaction matters

Static states are fine for visual language. They are inadequate for a workspace. For features like chat, citations, document editing, and tabular review, the prototype should encode transitions and controls, or the first product implementation should be evaluated interactively before backend hardening is complete.

---

## 9. Bottom line

The implementer did not simply "do a bad job." The system told it what to optimize, and it optimized that. Lexon's process produced a heavily verified backend and a visually administered shell, while the user's core workspace behavior was compressed, deferred, or reduced at the research/brief stage.

The blunt diagnosis is:

> **Lexon was built as a compliance artifact with a UI, not as a legal workspace with compliance controls.**

That is reversible, but only if the owner stops measuring progress by shipped slices, migrations, baselines, and green matrices, and starts measuring it by whether the golden legal workflow is fast, coherent, forgiving, and dense enough to beat Mike.

---

## What I did not cover / caveats

- I did not run the application, CI, tests, or browser flows; this audit was explicitly read-only.
- I sampled the required eight briefs plus F8/F6 and relevant specs/plans; I did not classify every brief line-by-line.
- Commit classification is subject-based and approximate; squash commits mix categories.
- Line counts are working-tree approximations, not exact engineering measurements; generated/dependency directories were excluded.
- I did not inspect every CI artifact, screenshot packet, or baseline image.
- F19 appeared active/not fully merged in the process state I read, so I treated its brief as process evidence rather than auditing final implementation completeness.
