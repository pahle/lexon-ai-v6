# r6 — Feature & UX parity: Mike vs Lexon

Read-only audit. Mike is described in my own words. I compared the checked-out `main` branch of Lexon (`/Users/pahle/Developer/Work/lexon-ai-v6`) with the supplied Mike reference tree. I did not run either product; this is a source-level comparison, so visual quality judgments are inferred from implementation structure, copy, states, and component depth rather than screenshots.

## Executive verdict

Lexon is not a thin demo. It has real engineering in document processing, citation verification, tabular extraction, permissions, and DOCX editing. In several backend/infrastructure details it is more careful than Mike (server-side citation verification, OCR confidence/page accounting, legal holds, uniform-404 access hiding).

But the **daily lawyer loop is far narrower and less integrated**. Mike behaves like a complete legal workspace: many models and providers, project-centric drafting, deep document viewers for PDF/DOCX/XLSX/PPTX, side-by-side chats, playbook/batch review runs, a unified activity history, extensive settings/connectors, and a Word add-in. Lexon has good individual slices, but they do not yet form the same product:

- one hard-coded chat model;
- no merged Word add-in;
- no case-law/legal-source database integration;
- “workflows” are reusable chat instructions, not Mike-style rule/playbook batch review;
- projects/matters are mostly chat+documents containers, not a drafting command center;
- the document viewer surface is much narrower;
- settings, connectors, run history, personalization, and administrative controls are much thinner;
- many interactions stop at competent CRUD/table states instead of the polished, recovery-oriented flows Mike implements.

Scale is also materially different. I measured approximately:

| surface | Mike | Lexon |
|---|---:|---:|
| frontend files / lines | 996 / 224k | 343 / 58k |
| backend files / lines | 977 / 267k | 511 / 104k |
| Word add-in lines | ~24k | 0 in `main` |

That does not excuse the UX gap, but it explains part of it: Mike has about 3–4× the implementation surface.

## Area-by-area parity

Severity: **missing** = no meaningful equivalent; **worse** = exists but materially narrower/rougher; **equal** = comparable; **better** = Lexon ahead.

### 1. First run, login, onboarding

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Login robustness | Very explicit error taxonomy: anti-enumeration wording, rate-limit/signup-closed/disposable-email cases, Google/SSO, MFA, support mail with context. | Standard email/password form with verification and 2FA paths; much smaller implementation (`frontend/src/components/auth/login-form.tsx`, 159 lines). | worse |
| Onboarding | Multi-step wizard covering profile, practice, model/provider setup, invitations. | `/onboarding/page.tsx` is only a thin redirect/shell (21 lines; redirects completed users at line 7 and delegates to `components/organizations/onboarding` at line 3). I did not fully audit the delegated component. | worse/unproven |
| First productive run | New-chat initial screen offers quick actions, document attach, playbook/skill entry points, and immediate drafting/research affordances. | Workspace home centers chat creation and matter context, but lacks the same guided legal-work shortcuts and provider/model setup. | worse |
| Invitation/workspace setup | Treats organization membership, invitations, model access, and workspace readiness as first-run concerns. | Organization onboarding exists, but model access is not a concern because there is no user model choice/BYOK. | worse |

### 2. Home/dashboard

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Home purpose | A fast launcher into assistant, projects, recent work, quick actions, and drafting. | Workspace-oriented chat shell with sidebar navigation and recent chats. | worse |
| Recent activity | Sidebar unifies chats, tabular reviews, and playbook runs with activity statuses (`AppSidebar.tsx` ~1,084 lines). | Sidebar is simpler shadcn navigation/recent-chat surface (`app-sidebar.tsx` ~534 lines). | worse |
| Visual/product polish | Custom liquid-glass surfaces, custom feature icons, workspace switcher, expandable recent projects, careful collapse behavior. | Conventional shadcn/lucide UI; cleaner than a prototype but much less distinctive and less information-dense. | worse |
| Matter context | Active project/workspace context follows the user across assistant, documents, reviews, and IDE entry. | Matter chip/header exists and matter pages are coherent, but cross-surface continuity is weaker. | worse |

### 3. Chat/assistant

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Composer | Large custom composer (~1,082 lines): slash-command skill menu, keyboard navigation, skill/playbook pickers, document attach modal, upload state, global drag/drop overlay, pasted-excerpt annotations, model and reasoning selectors. | assistant-ui composer in `thread.aui.tsx` (~1,632 lines) with effort selector plus document/workflow/skill pickers. Good foundation, but document attachment is only a picker of already searchable documents (`composer-document.tsx:62-65`), with “No searchable documents are available yet” at 146-149 and no direct file-upload flow in the composer. | worse |
| Model selection | Static picker has 11 direct models across Anthropic/Google/OpenAI/Mistral plus cheaper background models (`packages/client/src/modelCatalog.ts:37-55`), legacy migrations, and 9 router families (`ROUTER_SLUGS` at 105-115). | One hard-coded model: `const MODEL = 'openai/gpt-6-luna'` (`backend/src/modules/chat/chat-profiles.ts:18`); every profile repeats `allowedModels: [MODEL]` at 39, 83, 129, 170, 205. | **missing** |
| BYOK/provider recovery | Per-user/org model settings, BYOK pages, API-key-missing and no-model warnings, provider-specific retry guidance. | No equivalent user-visible model/provider surface in main. | **missing** |
| Streaming/transcript | Custom event timeline: reasoning/response grouping, web-search/case-law/document-operation blocks, streaming tool states, approval/input prompts. | Strong assistant-ui transport/runtime work, reconnect notices, branching, edit-and-resubmit, incremental screen-reader announcements. | roughly equal in plumbing; worse in legal-tool richness |
| Message citations | Citation pills grouped by source, copy with citation appendix, citation side-panel opening, verification states. | Server-verified inline citation pills using private-use markers; popovers include verification and OCR-low-confidence warnings; pins survive remounts (`citation-markdown.tsx`, 554 lines). This is genuinely strong. | **better in verification semantics** |
| Document operations | Assistant can create/edit documents and render edit cards with accept/reject and bulk actions. | Edit-document tool and decision cards exist; editor integration is real, but the breadth of document operations and bulk review UX is smaller. | worse |
| Parallel/side chat | Supports opening a second chat beside the first and quoting passages across panes (`ChatView.tsx:160-177`, side-chat actions around 897-905). | No equivalent split-chat work surface found. | missing |
| Sharing/read-only access | Carefully distinguishes owner/editor/viewer and explains unavailable cited documents differently depending on role (`ChatView.tsx:330-351`). | Also has read-only shared-chat mode and access control. | equal/better in places |
| Web/legal research | Web search plus US CourtListener case-law tools. | Tavily web search; instructions warn not to put confidential matter data into external queries (`chat-instructions.ts:36`). No Indonesian case-law/statute database integration found. | worse |

### 4. Projects / matters

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Concept | “Projects” are the center of drafting, documents, chats, tabular reviews, memory, permissions, and assistant context. | “Matters” contain chats, documents, instructions/memory, members, legal holds. Coherent but narrower. | worse |
| Matter/project detail | Rich multi-section workspace with document tree, project chats, tabular review creation, memory modal, role-aware actions, section prefetching (`ProjectWorkspace.tsx` imports/uses those capabilities throughout; section context at 102-143). | `matter-page.tsx` (870 lines) shows chats, instructions/memory, members, documents; viewer warning says read-only users cannot upload/start chats (`matter-page.tsx:326-327`). | worse |
| Documents in project | Folder tree, bulk upload, saved-files picker, move/rename/delete, pagination, folder expansion (`ProjectDocumentsView.tsx:181-223`, 311-387). | Documents card + library/folder mechanics; backend pipeline strong, but interaction breadth is smaller. | worse |
| Collaboration | Role-aware share/access modals and granular owner/editor/viewer handling. | Members dialog has editor/viewer roles (`members-dialog.tsx:253-265`) and owner flows; legal hold is a strong addition. | equal/better in governance, worse in breadth |
| Practice metadata | Project details, memory, practice field, matter context feeding assistant. | Matter number, practice area, instructions; Indonesian legal specialization. | roughly equal |

### 5. Upload, processing status, viewer

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Upload | Files and folders, batch upload, retry semantics, upload progress, saved-file insertion, version upload/replace. | Upload dialog and upload sessions; folder support; virus scan/validate/convert/extract/OCR pipeline. | equal in basics, worse in UX breadth |
| Processing pipeline | Conversion/extraction/status/retry exists. | Very serious pipeline: scan/validate/convert/extract/OCR modules (`backend/src/modules/documents/pipeline/`), OCR allowance/backfill/progress throttle. Viewer polls while OCR/preview is live (`document-page.tsx:105-119`). | **better backend discipline** |
| OCR transparency | Present, but less prominent in the evidence I inspected. | OCR page progress, failed/partial pages, page-limit accounting, low-confidence pages all surfaced (`document-page.tsx:273-340`). | **better** |
| Viewer formats | Shared viewers for PDF, DOCX, XLSX, PPTX; `TRSidePanel.tsx:30-34` imports `PdfView`, `SpreadsheetView`, `DocxView`, `PptxView`. | Viewer branches cover PDF, DOCX, legacy DOC, PNG/JPEG/TIFF (`document-page.tsx:210-220`); no spreadsheet/PPT viewer evidence. | worse |
| Citation jump/highlight | Document viewer supports quote/edit highlighting and focus bubbles (`DocumentContent.tsx:23-30`, mode rendering/highlight wiring around 227-307). | PDF viewer supports citation anchors/pages; DOCX editor integration exists. Spreadsheet-cell citation equivalent absent. | worse |
| Versions | Full version list, upload new version, replace version file, download, delete with permission explanations (`DocumentSidePanel.tsx:248-256`, 785-1006, 1090-1100). | Versions page/list and retry actions exist (`document-header.tsx:51-79`). | worse in interaction depth |
| Failure copy | Recovery-oriented popups with retry only when honest. | Good status/retry copy, OCR detail; sometimes more transparent than Mike. | equal/better |

### 6. Tabular review

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Core grid | Mature virtualized grid with document/folder grouping, row selection, right-click menus, hidden-document notices (`TRTable.tsx:53-91`, 453-454). | Virtualized accessible grid with pinned document column, row/column counts and cell states (`tabular-grid.tsx:320-322`, 440-442). | equal/worse depending on workflow |
| Cell citations | Inline citation pills carry page/sheet/cell/quote and open source documents (`TabularCell.tsx:121-135`, location formatting at 176-180). | Drawer lists citations with verification counts and exact-anchor/low-confidence states (`tabular-cell-drawer.tsx:87-89`, 119, 204-233). | **better verification semantics**, worse inline density |
| Source viewing | Side panel opens PDF/DOCX/XLSX/PPTX and jumps to quote/page/sheet/cell (`TRSidePanel.tsx:30-34`, 174-180). | “Open at citation” navigates to document route (`tabular-cell-drawer.tsx:49-58`, 269-280), but not an equivalent embedded multi-format side panel. | worse |
| Manual edit handling | Supports review workflows and regeneration. | Explicit manual-edit preservation choice on rerun (`tabular-rerun-dialog.tsx:50-68`) and cost dialog warns edits are not overwritten without confirmation (`tabular-cost-dialog.tsx:88`). | **better governance** |
| Cost control | Generation controls exist, but evidence inspected did not emphasize pre-run cost. | Pre-run estimate documents×columns and estimated cost (`tabular-cost-dialog.tsx:46-68`). | **better** |
| Export | Excel export implementation exists (`exportToExcel.ts`). | No export surface found in the tabular files inspected. | missing/worse |
| Product maturity | 48 tabular component files in Mike, many tests. | 11 tabular component files in Lexon; implementation is real but narrower. | worse |

### 7. Workflows / playbooks

This is one of the largest conceptual mismatches.

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Concept | Playbooks are structured legal review assets: rules, jurisdictions, reference documents, batch document review, findings statuses, tracked-change output, run history. | Workflows are reusable instruction/prompt records run in chat. `workflow-detail-page.tsx:152` simply routes to `/chat/new?workflowId=...`; detail editing is title/description/practice/jurisdiction/instructions. | **missing as a category** |
| Rules | Dedicated rule editor/list/move logic and jurisdiction data (`playbookRules.ts`, `playbookRuleMoves.ts`, `playbookJurisdictions.ts`). | No rule model in workflow UI/backend evidence. | missing |
| Batch review | Drag/drop multiple documents, per-document review statuses, errors, completion counts (`PlaybookReviewDocuments.tsx:70-123`). | No batch document run surface. | missing |
| Findings | Status taxonomy: unacceptable, missing required, needs review, acceptable, not applicable/outside scope (`PlaybookRuns.tsx:51-83`). | No findings/result schema in workflow surface. | missing |
| Run history | Past runs list + selected run summary/findings + reviewed document pane (`PlaybookRuns.tsx:118-121`), server polling while running at 199-210. | No workflow run history; a run becomes an ordinary chat. | missing |
| Sharing | Playbook sharing/library surface. | Lexon does have viewer/editor share roles (`workflow-share-dialog.tsx:109-116`, 226-268). | equal in sharing only |

### 8. Drafting / document editing

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Product shape | IDE entry routes the lawyer into a project assistant plus document workspace; drafting is project-centric and assistant-centric. `/ide/page.tsx` opens `/projects/:id/assistant/chat`. | DOCX editor is embedded in the document page, not a separate drafting destination. | worse integration |
| Editor engine | EigenPal-based DOCX rendering/editing plus assistant-proposed edit cards and version interaction. | `@docx-editor.dev` editor with view/edit/suggesting modes (`types.ts:7`), autosave, locks, comments, review pane. This is substantial. | equal core, worse integration |
| Autosave/locking | Present in Mike editing ecosystem. | Explicit autosave statuses including retrying/local preservation (`editor-shell.tsx:75-83`) and lock acquire/heartbeat/release/force-release API (`create-editor-api.ts:134-153`). | **better/infrastructure-strong** |
| Comments/revisions | Mike displays revisions and assistant edits; playbook output can be tracked changes. | Comments pane supports threads/replies/resolve/reopen/remove (`comments-pane.tsx` evidence around 103-240); review pane accepts/rejects revisions (`review-pane.tsx:154-163`). | equal/better core editor |
| Assistant editing loop | Tight chat → edit-card → document pane loop with bulk actions and citations. | Edit decision cards exist (`editor-shell.tsx` imports `DocumentEditDecisionCard`; `create-editor-api.ts:154-157`), but the broader project drafting loop is weaker. | worse |
| Non-DOCX drafting | Handles DOCX plus previews/references across PDF/XLSX/PPTX. | DOCX editor only; PDF/image preview path separate. | worse |

### 9. Search

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Document retrieval for AI | Document text search/read functions (`backend/src/modules/documents/documents.textSearch.ts:11-46`) plus provider source documents and connectors. | Controlled retrieval boundary, query expansion, legal abbreviation expansion, coverage reporting (`document-retrieval.service.ts`, `query-expansion.ts`); chat tools `search_documents`/`read_chunk` are explicitly instructed (`chat-instructions.ts:23`). | **Lexon better in legal retrieval design** |
| Chat search | Chat history/search behavior exists in navigation/history. | Dedicated backend `ChatSearchService` (`chat-search.service.ts:146-190`) and resolve-search-match endpoint. | equal/unclear UX |
| Global user search | No single global “search everything” surface was obvious in either codebase. | No global search route; separate matter/library/review search boxes (`matters-page.tsx:189`, `library-page.tsx:1030`, `tabular-reviews-page.tsx:233`). | equal/weak both |
| Settings search | Dedicated settings search index/components (`SettingsSearch.tsx`, `settingsSearch.ts`). | Settings dialog navigation, no comparable indexed search evidence. | worse |

### 10. Settings / admin

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| User settings breadth | 15+ settings routes: account, appearance, BYOK, connectors, features, memory, models, activity, personalization, privacy/data, security, usage. 52 settings component files. | Settings dialog/components: appearance, audit, features, memory, export, profile, retention, usage; 13 component files. | **much worse** |
| Models/providers | Deep model/provider settings, personal/org provider keys, routers, web-search backend selection. | None because model/provider is hard-coded. | missing |
| Connectors | Google Drive/Gmail/Calendar, CourtListener, MCP connector presets/forms. | No user connector surface found. | missing |
| Personalization | Custom instructions/response style/personalization fields. | Memory/features/profile settings; no comparable response-style surface found. | worse |
| Admin/governance | Organization settings, audit, provider controls, access overrides, usage. | Platform console exists for accounts/organizations/invitations; audit/retention/legal holds are strong. | equal in governance niche, worse overall |
| Error/account copy | Carefully designed settings rows, recovery states, long-content rules. | Competent shadcn forms but less comprehensive. | worse |

### 11. Word add-in

| feature/detail | Mike | Lexon | severity |
|---|---|---|---|
| Word add-in | Full taskpane app, oauth dialog, e2e tests, shared `@mike/client`/`@mike/ui` behavior, ~24k lines. | **No tracked `word-addin` or `word-add-in` application in `main`**. F19 exists only on an unmerged branch according to the brief-generator state. | **missing** |
| Drafting continuity | Lawyer can use assistant inside Word, with model catalog/error behavior shared with web. | No continuity into Word. | missing |

## The 20 biggest gaps ranked by lawyer-perceived quality impact

“Polish” means days to a few weeks of focused work on an existing architecture. “Redesign” means a structural feature/architecture addition likely measured in weeks.

| rank | gap | why a lawyer notices it | estimate |
|---:|---|---|---|
| 1 | No model picker/model catalog: one hard-coded model (`chat-profiles.ts:18`) | Lawyers immediately expect model choice, quality/cost tradeoff, org defaults, and fallback when a provider fails. | **redesign** |
| 2 | No BYOK/provider management | Blocks serious firm deployment and removes recovery when provider keys/quota fail. | **redesign** |
| 3 | No Word add-in in `main` | For transactional lawyers, Word is the daily surface; web-only drafting feels incomplete. | **redesign** |
| 4 | Workflows are not playbooks/batch review | Mike turns repeatable legal review into rules, findings, runs, and documents; Lexon merely pre-fills chat instructions. | **redesign** |
| 5 | No case-law/statutory-source database integration | A legal assistant limited to uploaded docs + generic web search feels unsafe and shallow for legal research. | **redesign** |
| 6 | Project/matter is not a true drafting command center | Mike’s project assistant+documents+reviews loop is the product. Lexon’s matter page is a container/dashboard. | **redesign** |
| 7 | No spreadsheet/PPT viewer parity | Lawyers review exhibits, cap tables, closing sets, and decks; “download instead” breaks flow. | **redesign/polish depending on viewer reuse** |
| 8 | No embedded multi-format source panel in tabular review | Clicking away to a document page loses grid context; Mike keeps evidence beside cells. | **polish/redesign boundary** |
| 9 | Composer cannot upload arbitrary files directly | Forcing pre-indexed searchable documents (`composer-document.tsx:62-65`) adds friction at the most frequent input point. | **polish** |
| 10 | No side-by-side chats/passage quoting | Power users compare answers and carry passages across matters; Mike supports this explicitly. | **polish/redesign boundary** |
| 11 | No unified activity/run history | Lawyers lose track of long-running reviews and prior outputs; Mike’s sidebar/history makes work resumable. | **redesign** |
| 12 | Settings surface is very thin | The product feels immature when users cannot control models, connectors, personalization, privacy, security, and activity. | **redesign** |
| 13 | No connectors (Google Drive/Gmail/Calendar/MCP/CourtListener equivalents) | Real legal work lives outside uploaded files. | **redesign** |
| 14 | Tabular export missing | Lawyers expect Excel/CSV deliverables from extraction grids. | **polish** |
| 15 | Assistant document-edit breadth is narrower | Single edit decisions exist, but Mike’s edit cards/bulk actions/version interaction make AI drafting feel operational. | **polish/redesign boundary** |
| 16 | Sidebar/shell lacks Mike’s density and continuity | Conventional nav is serviceable but does not feel like a high-end legal workspace; less recent-work context. | **polish** |
| 17 | Onboarding does not establish practice/model/workspace readiness | First impression is generic SaaS rather than legal operations setup. | **polish** |
| 18 | No spreadsheet-aware citations/highlights | Extraction evidence in XLSX is much weaker without sheet/cell anchoring and viewer jump. | **redesign** |
| 19 | Limited cross-surface document operations | Mike’s open/save/version/replace/download/delete/retry flows are everywhere; Lexon’s are more page-bound. | **polish** |
| 20 | Visual/interaction polish gap | Mike has custom surfaces, careful empty/loading/error states, permission-aware copy, and many regression tests for edge states. Lexon often stops at standard shadcn CRUD patterns. | **polish**, but broad |

## Where Lexon is better or has Indonesia-specific value

These are real advantages, not consolation points:

1. **Citation verification is more rigorous.** Lexon verifies citations server-side against stored chunks/anchors and exposes verified/low-confidence states, including OCR confidence. Mike has citation UX polish, but Lexon’s verification model is conceptually stronger.
2. **OCR transparency is excellent.** Page progress, partial failure, over-limit pages, low-confidence pages, retry OCR, and OCR artifacts are first-class (`document-page.tsx:273-340`). This matters in Indonesia where scans, wet signatures, stamps, and mixed-quality PDFs are common.
3. **Indonesian legal prompting is explicit.** `chat-instructions.ts` focuses the assistant on Indonesian legal work and requires regulation name/number/year/article style citations.
4. **Indonesian legal abbreviation/query expansion.** `backend/src/modules/documents/retrieval/legal-abbreviations.generated.ts` and `query-expansion.ts` are Indonesia-specific retrieval assets Mike does not have for Indonesia.
5. **Legal holds and retention governance.** Lexon matter legal holds prevent deletion and expose basis/lift flows (`matter-page.tsx:423-489`). This is enterprise/legal-ops relevant and not something I saw as prominently in Mike.
6. **Uniform-404 existence hiding.** Workflow/project access code deliberately hides existence across missing/unshared/out-of-scope objects (`workflows.service.ts` comments around 128). Strong multi-tenant instinct.
7. **Cost governance in tabular review.** Pre-run estimates and explicit warnings about manual edits (`tabular-cost-dialog.tsx`) are more lawyer-friendly than silent meter running.
8. **Manual-edit preservation in extraction.** Lexon treats human corrections as first-class data that must survive reruns (`tabular-rerun-dialog.tsx`).
9. **DOCX editor infrastructure.** Autosave retry/local preservation, edit/view/suggesting modes, lock heartbeats, comments, and revision accept/reject are serious building blocks.
10. **Accessibility in chat.** assistant-ui brings structured keyboard/screen-reader behavior; Lexon adds reconnect and incremental announcement work. Mike is accessible too, but Lexon’s choice of primitives gives it a solid baseline.

## Why the gap feels bigger than the feature list

The owner’s perception (“many bugs, very poor and inconsistent UI/UX”) is consistent with the code shape even without running the app:

- Mike repeatedly encodes **recovery and permission nuance** in the UI: not just “error”, but who can act, why a document cannot open, whether retry is honest, whether a document was deleted versus not shared.
- Mike treats long-running work as **resumable activity** (polling, history, statuses, side panels), while Lexon often treats it as page-local query state.
- Mike’s core objects are interconnected: chat opens documents, documents open edits, tabular cells open evidence, playbook findings open tracked changes, history reopens runs. Lexon has strong modules but weaker **cross-surface continuity**.
- Lexon’s use of standard shadcn/table/dialog components is not inherently bad; it just produces a generic SaaS feel unless the legal-workflow layer above it is exceptionally strong. In Mike, custom shell and document surfaces carry much of the perceived quality.

## Not covered / caveats

- I did not run either application, inspect screenshots, or execute e2e flows. “Visual polish” conclusions are inferred from code structure and copy.
- I did not fully audit Lexon’s delegated organization onboarding component, platform-console details, memory UI, or every backend endpoint.
- Mike is a moving, much larger codebase; I sampled the dominant implementations rather than reading all 491k lines.
- Lexon’s unmerged `f19-word-addin` branch was not reviewed. This report is about `main`, because that is what a user of the product gets.
- Tabular review in Lexon is more real than the earlier “prototype-only” framing suggested: the merged files implement a usable grid, cost confirmation, reruns, manual edits, citations, sharing, and chat. It is still narrower than Mike, not absent.
