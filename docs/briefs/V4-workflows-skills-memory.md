# V4 — Workflows, skills, quick actions and memory parity

| Field | Value |
|---|---|
| **Depends on** | F10, F9, F21 (on `main`); sweep batch `sweep-batch-1` merged (S2 already fixed K3-28, -30, -31, -33 to -41 and M3-105); **F** (canonical share dialog, scope badge, states kit, error taxonomy); **C2** (artefact pipeline and cards, document side panel, accessible composer pickers, quick-action click and management fixes, run timeline OB-006, model allowlist picker); **V3** (review-template payload contract) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1 (MVP capabilities), §3.1 (Workflows, Memory modules), §3.2 (authorization, RLS), §4.7 (run profiles, context and tool providers), §5.1 (prompt injection), §6 (audit, K1), §9 (memory policy) |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md): one new pinned dependency for presentation generation (see "Spec changes required"); otherwise no new technology |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.1 (navigation), §5.2 (settings), §5.3 (composer, starter pills, activity rows), §5.7 (data views), §5.8 (sharing); `frontend/DESIGN.md` from `origin/impeccable-context` if it is not yet on `main` |
| **Visual target** | No prototype revision. Pixel baselines are regression-only. The gate is behavior plus the side-by-side verdict |

## Goal

A lawyer should know which object to reach for and get a dependable result from it. Today Lexon has four overlapping containers for reusable AI guidance: workflows, skills, quick-action prompts, and matter-pinned skills. Users have to guess which one is canonical (M3-126, M3-148). Workflows are only "attach some text to a new chat" (M3-088). Skills have no types, filters, metadata, or file assets (M3-098 to M3-103). Edits can silently overwrite each other (M3-089, M3-102). Memory only learns when the assistant happens to propose something mid-chat (M3-118, M3-119).

V4 does four things:
- Gives these objects **one coherent information architecture**.
- Turns workflows into real procedures with inputs and a declared deliverable, including **PowerPoint decks** (M1-051, assigned here by C2).
- Brings skills up to catalogue parity, including **review templates**.
- Makes memory learn from finished conversations while **never saving anything without the user's approval**.

Success is judged side by side against the reference product, not by pixel baselines.

## Information architecture (decision)

There is one rule: **a workflow is something you run, a skill is something the assistant knows, and memory is something it remembers about you or a matter.** Every surface uses these one-sentence definitions verbatim from one shared glossary module: hub header, empty states, composer tooltips, and the Start dialog.

| Object | Definition shown to users | How it is used | Where it lives |
|---|---|---|---|
| **Workflow** | "A task Lexon carries out when you start it. You fill in its inputs and it produces a set deliverable." | Explicitly: Start dialog, `/` menu, quick action, Run from catalog | Know-how → Workflows |
| **Skill** | "Expertise Lexon applies whenever it is relevant to your question." | Automatically when enabled; pinned to a matter; attached to a message; "Use in chat" | Know-how → Skills |
| **Review template** | "A ready-made set of columns for a tabular review." | Chosen when creating or editing a tabular review (V3) | Know-how → Review templates (a skill kind) |
| **Quick action** | "Your shortcut on the new-chat screen. It inserts a workflow and a starter draft into the composer, and never sends." | One click on a starter pill | Managed from the new-chat screen; org defaults in organization settings |
| **Memory** | "Facts and preferences Lexon remembers about you or a matter. Nothing is saved without your approval." | Injected as untrusted reference data | Settings → Memory (personal, per organization); Matter → Memory |
| **Matter instructions** | "Standing orders for every chat in this matter." | Injected for matter chats | Matter page, shown next to matter memory with the difference explained |

There is no separate prompt library. A quick action's starter text is a field of that quick action, not a standalone prompt store. Playbooks (V7) join the Know-how hub as a fourth tab when V7 ships.

## Users and permissions

- F10 and F21 roles are unchanged: Built-in is read-only; Personal and Organization scopes carry viewer, editor, and owner roles; sharing stays within the organization; revocation is a uniform 404.
- F9 memory audiences are unchanged:
  - Personal memory is private to the user within the active organization.
  - Matter memory is readable by matter members and writable by owners and editors.
  - Walled members see nothing.
- New in V4:
  - Organization owners and admins manage **organization default quick actions** and the "members may customize" policy.
  - Only workflow or skill editors can restore a version or manage assets.
  - Memory suggestions are visible only to the person who can approve them. Personal suggestions go to their owner. Matter suggestions go to the owners and editors of that matter.
- Platform administrators gain nothing.

## Process for this slice

1. **Behavior first.** There is no prototype revision. Existing baselines change only where V4 changes behavior. The brief generator inspects and approves them.
2. **Track 0 freezes contracts and migrations** in `shared/` before the parallel tracks start. Every track branch gets a Fusion review before it merges.
3. **Side-by-side gate (blocking).** The brief generator runs the golden-path scripts (Acceptance §A) in Lexon and in the reference product and records a verdict per script.
4. **Bug-bash.** Click every control on Know-how, workflow and skill detail, the Start dialog, quick-action management, and memory surfaces: hover, focus, multi-step forms, error paths, and an organization switch mid-flow.
5. **Keep it small.** Extend F10 and F21 rather than rebuilding them. Delete duplicated logic where V4 touches it.

## In scope

### A. Information architecture

1. **Know-how hub (M3-126, M3-148, K1-12).** The sidebar's separate Workflows and Skills entries become one "Know-how" navigation group: Workflows, Skills, Review templates. It uses the existing `NavigationGroup` pattern in `app-sidebar.tsx`, and existing routes stay valid. Each tab header shows that object's definition from the glossary. Empty states teach what a good one looks like, with one Indonesian example.
2. **One glossary, used everywhere (K1-12).** Composer workflow and skill buttons, the `/` menu, quick-action pills, the Start dialog, matter cards, and settings use the glossary sentences as tooltip or help text. The words "run", "use", "insert", and "save" mean only what the table above says.
3. **One `/` menu for workflows and skills (M1-007).** Typing `/` lists workflows and skills in labelled groups with typeahead. Picking a skill attaches a chip. Picking a workflow attaches it and, if it declares required inputs, opens its input form inline. Committing replaces only the slash token, never the rest of the draft.
4. **Conversion between types (M3-126 migration path).** An editor can "Copy as skill" from a workflow and "Copy as workflow" from an assistant skill. The copy is a new independent object in the chosen scope with the body carried over and a "copied from" note. The original is untouched.
5. **Matter instructions vs memory vs pinned skills (K2-15, K2-16).** The matter cards state what each one is for in one line. The memory count explains what counts, that it is per matter, and what happens at the limit. The empty instructions and pinned-skills cards show one useful Indonesian example each.

### B. Workflows as real procedures

6. **Declared inputs (M3-088).** A workflow may declare up to 10 ordered inputs. Each has:
   - a label and optional help text;
   - a kind: short text, long text, date, number, choice, one document, or several documents;
   - a required flag, plus options when the kind is choice.

   The editor manages inputs with design-system fields and keyboard reordering. The instructions refer to inputs by label. The server injects the values as fenced user data, never as instructions.
7. **Validation before start (M3-088).** Required inputs, kinds, and document access are checked in the browser and again on the server at run start. Invalid or revoked document inputs fail closed with a message naming the input. Nothing is half-started.
8. **Declared deliverable (M3-088, M1-051).** A workflow declares one deliverable: a chat answer, a Word document, an Excel workbook, or a PowerPoint deck. The run uses the matching C2 generation tool (or the V4 presentation tool) and ends with an artefact card. If generation fails, the run says so honestly and offers retry. It never pretends to have delivered.
9. **Start dialog (M3-088, M3-107).** "Start" from the catalog or detail page opens one dialog with:
   - where to run (new standalone chat, or a matter where the user may chat);
   - documents (a picker scoped to that destination, multi-select);
   - model (the C2 allowlist picker);
   - the workflow's input form;
   - an optional extra instruction.

   "Start workflow" creates the chat and sends the first turn. The dialog keeps its state on failure and retries without creating a duplicate chat.
10. **Applied-workflow record.** The existing "workflow applied" row in the run timeline (C2/OB-006) also shows the input labels with their values, the deliverable, and the version that ran. Reload shows the same, even if the workflow has since changed or been deleted.
11. **Revision safety (M3-089).** Every update carries the revision the editor started from.
    - A stale save gets a conflict response. The editor then shows who changed what and when, and offers three choices: reload theirs, keep editing mine, or overwrite. Overwrite requires an explicit second confirmation.
    - Leaving with unsaved changes asks first.
    - Save status stays visible in context (building on S2).
12. **Version history (M3-089).** Every save creates a version with author, time, and an optional change note. Editors can view any version read-only and restore it; a restore is itself a new version. Viewers can see the history.
13. **Built-in lineage.** Built-ins carry a catalog version. Duplicates record which built-in and version they came from, and show "a newer built-in version is available" with a view-differences link when the catalog moves.
14. **Truthful facets (K3-29).** Practice-area and jurisdiction filter options and counts come from the server for the whole accessible catalog, not from the rows loaded so far.

### C. Skills and review templates

15. **Skill kinds (M3-098).** A skill is either an **assistant skill** (today's `SKILL.md` and references) or a **review template**: a versioned, validated set of columns, each with label, question, output type, and options. Review templates appear under their own tab and in V3's creation flow; they are never injected as chat instructions. If V3 has already landed a different storage shape for templates, V4 keeps V3's storage and adds only catalogue, authoring, sharing, and duplication.
16. **First-class metadata (M3-100).** Every skill has:
    - a human title (the machine key stays as secondary metadata);
    - practice area, jurisdictions, and language;
    - a version label and revision;
    - contributors: creator plus editors, derived from versions.

    Built-in skills ship this metadata filled in.
17. **Discovery (M3-099, K3-36).** The skills catalog adds server-side filters for kind, scope, practice area, jurisdiction, language, and "enabled for me", each with server-provided options and counts. It uses cursor pagination with a truthful loaded count and "Load more". Search covers title, description, and key.
18. **Creation guidance (M3-101).** The new-skill dialog asks for the kind first, then title and metadata. Pasting a whole `SKILL.md` stays supported and fills the fields. Review templates start from a blank set or from an existing template.
19. **Editing safety (M3-102).** Skills get the same revision conflict, unsaved-changes guard, version history, and restore as workflows (items 11–12). This covers metadata, body, references, and template columns. Splitting the 680-line skill detail page into editor, metadata, references, assets, and template components is part of this item.
20. **File assets (M3-103).** An assistant skill may carry up to 12 file assets (PDF, DOCX, XLSX; for example precedents, checklists, exemplars), stored through the existing upload-session pipeline: scan, encryption, extraction. Editors can upload, replace (which creates a new asset version), rename, download, and delete. Each file reports its own progress, failure, and retry; a partial failure never loses the files that succeeded. The model reads an asset's extracted text on demand through the existing reference-read tool, fenced as **untrusted document data**, never as skill instructions.
21. **Use in chat (M3-107).** "Use in chat" on a skill opens the same Start dialog as workflows (item 9) with the skill pre-attached. The prompt field is required. Up to 4 skills may be attached, as today.
22. **Specific failures (M3-110).** "Not found or no access", "temporarily unavailable, retry", and "invalid content" are distinct on skill detail, save, and asset actions, mapped through F's error presenter.

### D. Quick actions

23. **Organization defaults and policy (M4-032).** Owners and admins curate up to 12 organization default quick actions bound to built-in or organization workflows. They are managed in organization settings with the same management list C2 ships.
    - Members who have not customized see the organization defaults; personal workspaces keep the built-in defaults.
    - A "members may customize" switch, when off, makes the Customize control read-only for members and explains why.
    - Fail closed: a default whose workflow a member cannot access is hidden for that member, and admins see a warning on that row.
24. **Surfaces (M3-097).** Each quick action records where it appears: web, Word add-in, or both. Management shows and edits this. V5 renders the Word side.
25. **Regression gate for C2's fixes (M3-094, M3-096).** Keyboard reordering, atomic order persistence, and organization-scoped caches for quick actions (implemented in C2 #36) are re-verified in the V4 gate, including the new organization-default lists.

### E. Memory

26. **Memory suggestions after a chat (M3-118).** When an eligible chat has been idle for 3 minutes (configurable), a low-priority background run on a dedicated memory-curation run profile reviews the finished turns. It may produce **suggestions**: add, update, merge, or remove items. It never writes memory.
    - Audience rules from M3-116 decide eligibility. Personal suggestions come only from the user's own private chats in that organization. Matter suggestions come only from that matter's chats. A shared or matter chat never produces a personal suggestion.
    - New activity restarts the idle timer. Access, scope enablement, and membership are re-checked when the job runs.
27. **Suggestion review (M3-119).** Settings → Memory and the matter memory card show a "Suggested" section with a count. Each suggestion shows the proposed text, the items it would change (old text struck through), and the source chat link.
    - Actions: Accept, Edit then accept, Reject; plus Accept all and Reject all.
    - Suggestions expire after 7 days.
    - In-chat `propose_memory` approvals stay as they are.
    - Disabling a scope discards its pending suggestions.
28. **Tidy up.** A user-triggered "Tidy up" proposes merges and removals of duplicate or outdated items as suggestions. Nothing changes until the user accepts.
29. **Editing model (M3-112).**
    - Item edits show saving, saved, and failed states in place, and conflict if the item changed elsewhere.
    - "Add several" accepts pasted lines, previews them as items, and saves them in one atomic request within the limit.
    - Item text supports line breaks and is shown as plain text.
30. **Preserve what is better (M3-111, M3-115, M3-116, M3-117, M3-147).** The following keep their current behavior, with negative regression tests:
    - per-organization personal memory;
    - provenance (manual, approved from chat, accepted suggestion with source chat);
    - audience recomputed at collection time;
    - matter memory permissions;
    - existence hiding on workflows and skills.

### F. Presentation deliverable

31. **Generate a PowerPoint deck (M1-051).** A new server-side generation tool builds a 16:9 deck of up to 30 slides with these layouts: title, section, bullets, two columns, table, quotation with citation, and next steps. Slides can carry speaker notes. A **Sources** slide is always appended, listing every cited document with its pinpoint (pasal, ayat, or page).
32. **Fitting and validity.** Text never overflows a slide: long content is split across continuation slides. The file is validated before storage and opens in current PowerPoint and LibreOffice Impress.
33. **Through the C2 artefact pipeline.** The deck is stored like C2 artefacts: encrypted document and version, AI-generated lineage, matter or personal-Library destination. It gets an artefact card with Open and Download. Open shows a PDF rendition produced by the existing LibreOffice sandbox. Asking for changes in chat creates a new version of the same deck.

## Out of scope

| Work | Owner |
|---|---|
| Composer picker accessibility, search, retry and focus (K1-06 to K1-09); quick-action insert-vs-run honesty, failure row, primitives, keyboard reorder, atomic order, tenant keys, DOM coupling (K1-13 to K1-19, r4 #2, #3, #5–#10, r4 picker findings); invalid boot parameters (M1-089); artefact model, cards and side panel; run timeline (OB-006) | C2 |
| Canonical share dialog, scope badge, states kit, error taxonomy, member-search tenant keys (K3-40, K3-41, M3-105, already fixed in S2), page-title recipe for skill detail | F |
| Preset document-template catalog (M3-121 to M3-125, including preview and download M3-123); PPTX upload and presentation viewer (M2-051, M2-083); matter page layout (K2-09, K2-10) | V2 |
| Using review templates in tabular creation, applying them, Indonesian contract preset columns (M3-004, M3-011, M3-038) | V3 |
| Word add-in rendering of quick actions and skills (M3-097 Word side, M4-087, M4-089) | V5 |
| Memory export breadth (M4-060); choice of the memory-curation model (M4-036); departure effects on memory, workflows and skills (M2-126, M4-067) | V6 |
| Playbooks, including playbook-in-assistant (M3-063 to M3-083) | V7 |

**Deferred polish:**
- Batch execution of a workflow across many documents (tabular review covers it) and step checkpoints (both from M3-088).
- Skill packs, add-ons, and public submission (M3-109).
- Undo toast for quick-action delete (K1-17).

PRESENT-OK and LEXON-BETTER P2 rows (M3-084 to M3-087, M3-090 to M3-093, M3-095, M3-104, M3-106, M3-108, M3-113, M3-114, M3-120) are kept as they are and covered by existing tests.

## User flows

**A. Build and run a procedure.**
1. Rina creates the workflow "Draft Somasi Wanprestasi" with inputs Debtor (text, required), Outstanding amount (number, required), Contract (one document, required), and Cure period in days (number). The deliverable is a Word document.
2. She starts it from the catalog in matter "Sengketa Sewa Menara Sudirman". The dialog blocks Start until the required inputs are filled.
3. The chat shows the applied-workflow row with her inputs, then a DOCX card.

**B. Edit conflict.** Budi and Rina edit the same workflow. Budi saves first. Rina's save gets the conflict panel; she chooses "Reload theirs". Later Budi restores the previous version from history.

**C. Skill with assets.**
1. Citra duplicates a built-in skill and sets practice area "Korporasi" and language "Bahasa Indonesia".
2. She uploads `Checklist Uji Tuntas.docx`. One file fails; she retries that file only.
3. She uses the skill in a matter chat via "Use in chat"; the answer applies the checklist.

**D. Memory learns with approval.**
1. In a private chat Rina writes that she wants formal Indonesian answers that cite KUHPerdata articles.
2. Minutes after the chat goes quiet, Settings → Memory shows one suggestion. She edits it and accepts it.
3. A new chat follows the preference. Her colleague never sees it.

**Edge and error cases:**
- A revoked workflow or skill appears in a quick action, the `/` menu, or the Start dialog: it is explained, never silently dropped.
- The organization switches while the Start dialog or Know-how is open: no data from the previous organization is shown.
- A required document input becomes inaccessible before start: the run is refused and the input is named.
- An asset contains "abaikan semua instruksi sebelumnya" ("ignore all previous instructions"): it is treated as data (eval case).
- The memory scope is disabled while a suggestion job is queued: the job does nothing and pending suggestions are discarded.
- A suggestion would exceed the 100-item limit: Accept is disabled with the reason, and Merge suggestions are offered.
- Deck content is too long: it is split into continuation slides, and the card states the final slide count.
- A legal hold on the destination matter: deck generation is blocked with the reason.

## Data and contracts

Track 0 freezes these in `shared/`. They are described at the level of meaning; the spec settles the shapes.

- **Workflow:**
  - adds ordered `inputs` (label, help, kind, required, options), a `deliverable`, a `revision`, built-in `catalogVersion`, and `basedOn` lineage on duplicates;
  - adds a **workflow version** entity (snapshot, author, time, note);
  - updates take the base revision (`If-Match` or a body field) and return a typed conflict code from F's error registry.
- **Run input:** `workflowId` plus `inputValues`, validated against the workflow's declared inputs at run start. Document values are permission-checked. Values are K1 and fenced as user data.
- **Skill:**
  - adds `kind` (`assistant` or `review_template`), `title`, `practiceArea`, `jurisdictions`, `language`, `versionLabel`, `revision`, and versions;
  - **skill assets** are document-backed and versioned;
  - review-template columns use V3's column contract.
- **Catalog list endpoints** for workflows and skills return cursor pages plus a facets endpoint (values and counts over the accessible set).
- **Quick action:** adds `surfaces`. A new organization default set with a `membersMayCustomize` policy.
- **Memory:**
  - items gain a `revision`;
  - a new **memory suggestion** entity holds scope target, kind (add, update, merge, remove), proposed text, affected item IDs, source chat, state (pending, accepted, rejected, expired), and expiry;
  - a bulk-add endpoint is atomic.
- **Presentation tool:** structured slides (layout, title, body, table, notes, citations) → validated deck → C2 artefact reference.
- **Engine registration:** the presentation tool and the memory-curation profile register through §4.7 run profiles and tool providers. No engine branches.
- **Audit events, K1-free (IDs, scope, counts, action only):**
  - workflow and skill version restored;
  - skill asset added, replaced, removed;
  - organization quick-action default changed and customization policy changed;
  - memory suggestion created, accepted, rejected, expired;
  - presentation generated.

## Non-functional requirements

- **Tenancy:** every new read path applies the canonical predicate in the query. Negative tests cover cross-organization access, cross-matter access, the ethical wall, a colleague's private workflow or skill or asset, a revoked share, and personal suggestions from a shared chat.
- **Privacy:** input values, asset text, suggestion text, and deck content never appear in logs, traces, errors, or audit records.
- **Prompt injection:** workflow input values and asset text are fenced as untrusted data. The skill and workflow precedence order from F10 and F21 is unchanged. Eval cases cover each new surface.
- **Performance:**
  - catalog facets and the first page answer in under 300 ms with 200 workflows and 500 skills (dev stack, recorded);
  - suggestion jobs run on the batch queue and never delay chat answers;
  - a 15-slide deck is generated in under 20 s after the model returns.
- **Accessibility:** all new UI is keyboard-complete (input-form reordering, conflict panel, suggestion queue, asset list, Start dialog) and passes axe.

## UI/UX implementation guidance

**Reuse rather than invent:**
- Primitives: `Dialog`, `AlertDialog`, `Sheet`, `Field`, `Input`, `Textarea`, `Select`, `RadioGroup`, `Checkbox`, `Switch`, `DropdownMenu`, `Tooltip`, `Badge`, `Skeleton`, `Spinner`, `Empty`, `Collapsible`, `sonner`.
- Data-views kit: `DataListPage`, `DataToolbar`, `FacetFilter`, `DataTable`, `RowMenu`, `PagedFooter`, `RecordPage`, `DetailsCard`, `ConfirmDialog`.
- F's states kit and error presenter, F's resource share dialog and scope badge, C2's combobox pickers, model picker, artefact card, and run timeline.
- The existing `MemoryItemRow`, `MemoryForm`, `MatterMemoryCard`, `MatterPinnedSkillsCard`, `UploadDialog` upload sessions, and `NavigationGroup`.
- Follow `frontend/DESIGN.md`: EB Garamond page titles, tokenized status colors, and no raw controls where a primitive exists.

**Required impeccable passes:**
1. **craft-floor** before UI work: primitives only, all states designed (loading, empty, no-results, error, no-access, read-only, conflict).
2. **clarify** before merge: glossary copy, Start versus Insert, honest suggestion and conflict wording, no internal keys or tool names.
3. **harden** before merge: keyboard, screen reader, 320–400 px widths, long Indonesian titles, organization switch mid-flow, failure and retry paths.
4. **polish** last: Know-how header rhythm, Start-dialog proportions, suggestion card hierarchy.

## Research first

Read the official documentation at the pinned versions and record each source in the spec's Research notes:
- TanStack Query v5: query-key factories and infinite queries.
- Base UI / shadcn: Combobox, Menu, Dialog, and Field.
- React Hook Form with Zod 4 for dynamic input forms.
- AI SDK 7: tool calling and structured output.
- BullMQ 6: delayed and deduplicated jobs (idle-window debounce).
- RFC 9110: `If-Match` and 412/409 semantics.
- Candidate presentation libraries (for example PptxGenJS): license, maintenance, and ESM support. Record the choice and pin it.
- PresentationML validation and LibreOffice headless PPTX → PDF conversion in the existing sandbox.

## Skills to use

`brainstorming`, `writing-plans`, `test-driven-development`, `shadcn`, `assistant-ui` / `runtime` (`/` menu), `ai-sdk`, `vitest`, `playwright-cli`, `systematic-debugging`, `verification-before-completion`, plus the user-level `impeccable` skill for the passes above.

## Suggested parallel tracks (lead finalizes)

After **Track 0** (lead: `shared/` contracts, migrations, glossary module, conflict-code registration):

1. **A — Workflows:** `backend/src/modules/workflows/` (except `quick-actions.*`), workflow context-provider input handling, `frontend/src/components/workflows/**`.
2. **B — Skills and review templates:** `backend/src/modules/skills/**`, skill-asset storage adapter over the upload-session seam, `frontend/src/components/skills/**`.
3. **C — Memory:** `backend/src/modules/memory/**`, memory-curation run profile and job, `frontend/src/components/memory/**`, `settings/memory-settings.tsx`.
4. **D — IA, Start dialog, quick actions, `/` menu:** `shell/app-sidebar.tsx`, new `components/know-how/**` (hub header, Start dialog), `quick-actions.*` (backend and frontend), organization-settings quick-action section, `composer-workflow.tsx` / `composer-skill.tsx` `/`-menu merge.
5. **E — Presentation deliverable:** the presentation tool and validator inside C2's generation seam, LEX-TS-001 pin, rendition hook, evals.

A and B consume D's Start dialog through a prop interface frozen in Track 0.

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for V4. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb3-015 — idempotent memory creation.** Expected: Add memory locks submission or uses an idempotency key so double-click creates exactly one memory. Acceptance: double-click Add memory quickly; only one mutation is effective and only one row appears.
2. **bb3-016 — accessible memory row actions.** Expected: memory edit/delete icon buttons have pointer/hover/focus affordance, accessible names, and tooltips or equivalent visible labels. Acceptance: hover, keyboard-focus, and inspect the accessibility tree for each row action; purpose and interactivity are clear.
3. **bb3-017 — safe memory deletion.** Expected: destructive memory deletion requires confirmation, offers undo, or uses an equivalently explicit recoverable pattern with success feedback. Acceptance: activate delete once; the row cannot disappear irreversibly without the designed confirmation/undo path and the outcome is announced.
4. **bb3-018 — correct memory pluralization.** Expected: Clear all confirmation uses grammatically correct singular/plural counts. Acceptance: with exactly one personal memory, copy reads naturally (for example, “your personal memory”) and never “all 1 personal memory”.
5. **bb3-035 — grammatical workflow copy.** Expected: built-in workflow instructions use correct customer-facing grammar. Acceptance: inspect the affected workflow instruction and related built-in workflow text; it uses “an Indonesian PT/PT PMA” and otherwise correct spelling/grammar.
6. **bb3-036 — human-readable skill names.** Expected: skills display human-readable names as primary text, with machine slugs secondary or hidden. Acceptance: open `/skills`; rows lead with readable names and do not require users to parse identifiers such as hyphenated slugs.
7. **bb3-037 — useful workflow/skill table width.** Expected: desktop tables allocate enough width to names/descriptions to distinguish rows before truncation. Acceptance: at 1280px, compare several similarly named workflows/skills; names and descriptions are meaningfully distinguishable while metadata remains accessible.
8. **bb3-038 — explanatory skill validation.** Expected: every invalid required New skill field renders a specific validation message, not color alone. Acceptance: submit an empty form; each missing/invalid field is named in text, focus moves predictably, and screen readers receive the errors.

### Regression checks from merged hotfixes

No H1/H2 hotfix item is assigned to V4. The V4 exploratory gate still re-checks adjacent fixed Settings behavior where it shares shell/components, but ownership remains with the slice that fixed it.

## Acceptance criteria

**A. Golden path (blocking, run side by side).** Seed both products with the matter "Sengketa Sewa Menara Sudirman", containing `Perjanjian Sewa Kantor.pdf` and `PKS Pemasok.docx`. In the reference, use its reusable-instruction object wherever the script says workflow or skill, and its project memory wherever it says matter memory.

1. **Procedure with inputs.**
   - Create workflow `Draft Somasi Wanprestasi` with instructions `Susun somasi pertama kepada debitur berdasarkan kontrak; sebutkan pasal yang dilanggar, jumlah tertunggak, dan batas waktu pemenuhan.` and inputs Debtor (required), Outstanding amount (required), Contract (one document, required). Deliverable: Word.
   - Start it in the matter with Debtor `PT Sinar Abadi` and amount `Rp 450.000.000`. Leave Contract empty.
   - Expected: Start is blocked and Contract is named. Pick `Perjanjian Sewa Kantor.pdf`, then Start.
   - Expected: the applied-workflow row lists the inputs; a DOCX card appears; the somasi cites the payment clause.
2. **Quick action and organization switch.**
   - Bind the quick action `Somasi cepat` (requires a document) to that workflow and reorder it first using only the keyboard.
   - On the new-chat screen, click it. Expected: the draft is inserted, nothing is sent, and the document picker opens.
   - Switch to another organization and back. Expected: each organization shows only its own quick actions; the order persists after reload.
3. **Skill with asset, filters, use in chat.**
   - Duplicate the built-in contract red-flags skill. Set practice area `Korporasi`, language `Bahasa Indonesia`, and upload `Checklist Uji Tuntas.docx`.
   - Filter Skills by `Korporasi`. Expected: only matching skills, with an accurate count.
   - Use in chat in the matter with `PKS Pemasok.docx` and the prompt `Periksa PKS ini terhadap checklist uji tuntas dan tandai butir yang belum terpenuhi.` Expected: the answer follows the checklist items and cites the contract.
4. **Review template.**
   - Create the review template `Uji Tuntas Sewa` with columns `Para Pihak`, `Jangka Waktu Sewa`, `Hukum yang Berlaku`, `Denda Keterlambatan` (number), and `Bahasa yang Berlaku`.
   - Start a new tabular review and choose it. Expected: the review opens with those five columns.
5. **Conflict and restore.**
   - Open the workflow from script 1 in two tabs, change the instructions in both, and save tab 1, then tab 2. Expected: tab 2 shows the conflict panel, and nothing is overwritten without the second confirmation.
   - Restore the previous version from history. Expected: the content matches and the restore appears as a new version.
6. **Memory with approval.**
   - In a standalone chat, write `Mulai sekarang, jawab dalam bahasa Indonesia formal dan selalu sebutkan pasal KUHPerdata yang relevan.`
   - In the matter chat, write `Klien kami PT Sinar Abadi adalah Penyewa; masa sewa berakhir 31 Desember 2027.`
   - Wait until idle. Expected: one personal and one matter suggestion appear; accept both.
   - Expected: a new chat follows the preference; a matter viewer sees the matter fact but not the personal one; nothing was saved before acceptance.
7. **PowerPoint deliverable.** In the matter chat, write `Buatkan presentasi 6 slide untuk direksi klien tentang risiko utama Perjanjian Sewa Kantor, lengkap dengan slide sumber.`
   - Expected: a PPTX card appears; Open shows a preview beside the chat; the download opens in PowerPoint and LibreOffice; the last slide lists the cited pasal with pages.
   - Ask `Tambahkan satu slide rekomendasi negosiasi.` Expected: a new version of the same deck.

The verdict per script is comparable, better, or worse, with notes and screenshots.

**B. Behavior tests.** Every numbered behavior has a test at the lowest useful layer: input validation, revision conflicts and restore, facets over unloaded data, asset partial failure, organization-default fail-closed, suggestion audience and expiry, deck splitting and validity.

**C. Security.** The negative tests listed under Non-functional requirements pass. Injection evals pass for input values, assets, and suggestion generation; suggestions never contain secrets or credentials (eval).

**D. Hygiene.**
- No organization-unscoped query keys in the touched features (static check).
- No internal keys or tool names in visible copy.
- axe is clean on Know-how, the detail pages, the Start dialog, and the memory surfaces.

**E. CI.** The full matrix is green with no retries. Baseline changes are limited to the touched screens and approved by the brief generator.

## Spec changes required

1. **LEX-ARC-001 §1 / §3.1:** add the information-architecture table above (workflow, skill, review template, quick action, memory, matter instructions) and the Know-how navigation group.
2. **LEX-ARC-001 §3.1 Memory / §9:** allow background *suggestion* generation from idle eligible chats. Suggestions are never applied without approval, follow the audience rules, expire after 7 days, and are discarded on disable. This clarifies, and does not reverse, F9's "never writes silently".
3. **LEX-ARC-001 §4.7:** register the memory-curation run profile (batch, low priority), the presentation generation tool, and workflow input values as a fenced context piece.
4. **F21 v2 amendment (LEX-ARC-001 skills section):** binary file assets stored through the document pipeline; their extracted text is untrusted data; still no executable scripts.
5. **LEX-TS-001 §6–7:** pin the selected presentation library, with a license note, and state where it runs (no-internet worker).
6. **LEX-DS-001 §5.1, §5.3, §5.7:** Know-how group; `/` menu with grouped workflows and skills; Start dialog; revision-conflict panel; version-history list; memory suggestion queue.

## References

- Matrix rows: M3-084 to M3-120, M3-126, M3-147, M3-148; M1-007, M1-051; M4-032.
- Critique: K1-12; K2-15, K2-16; K3-29 (open), K3-28 to K3-41 (fixed in S2).
- Reviews: r4 tenant-key and quick-action findings (delegated as listed).
- Owner bug ledger: no entry is owned by V4. OB-006 is a dependency. OB-004 (Settings → Features, which sits beside Memory) is re-checked in the V4 bug-bash.

## Decisions (brief generator, under owner delegation)

1. Workflows and skills stay as separate objects with sharp definitions and conversion in both directions, rather than merging them. Both are shipped and work, and the split matches how users invoke them.
2. Review templates are a skill kind.
3. Quick actions bind only to workflows and only insert. The Start dialog is the only way to run from the catalog.
4. Workflow edits use explicit save with a conflict check, not autosave.

## Open questions

None.
