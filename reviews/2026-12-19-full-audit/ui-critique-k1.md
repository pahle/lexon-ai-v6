# K1 — Chat critique + technical audit

**Scope:** home/workspace, new chat, chats list, chat thread, composer, message rendering, citations, tool-activity rows, thinking indicator, sidebar shell.  
**Evidence root:** `/private/tmp/lexon-imp/frontend/`; paths below are relative to that. Screenshots reviewed: `home.png`, `home-dark.png`, `home-mobile.png`, `chat-new.png`, `chats.png`, `chat-thread.png`.

## Executive verdict

Lexon already has a coherent, quiet visual language: the inset shell, restrained red accent, centered composer, EB Garamond greeting, honest legal disclaimer, dark-theme tokens, skeleton loading, and compact chat rows are all directionally right.

The implementation is **not yet a reliable legal work tool**. The biggest failure is not visual polish but task completion: the chat can tell the user to upload a document while the composer offers no upload action. Around that are systemic operability problems: custom popovers without correct keyboard semantics, interactive panels mislabeled as status regions, destructive Escape behavior, silent quick-action failures, internal tool plumbing surfaced before the answer, flattened answer typography, and citations that are difficult to use by keyboard and navigate away from the working context.

The design system is strong. The chat implementation is unevenly faithful to it.

## Technical audit health

| # | Dimension | Score | Key finding |
|---:|---|---:|---|
| 1 | Accessibility | **2/4** | Custom pickers, citation popovers, docks, drag reorder, live-region misuse |
| 2 | Performance | **2/4** | No measured runtime regression visible, but monolithic client logic, unvirtualized threads, body-wide MutationObserver |
| 3 | Theming | **3/4** | Strong token foundation and dark theme; residual hard-coded colors and duplicate token blocks |
| 4 | Responsive | **2/4** | Mobile shell exists, but crowded composer, small targets, possible horizontal overflow, drag/touch gaps |
| 5 | Implementation integrity | **2/4** | Coherent product identity, but repeated hand-rolled controls and semantic drift |
|  | **Total** | **11/20** | **Acceptable — significant work needed** |

**Implementation-integrity verdict:** pass visually, fail operationally in places. This is not generic “AI slop”; it is recognizably Lexon. But too many critical interactions bypass the component system and ARIA patterns. The deterministic detector found one confirmed issue — the citation side-tab border at `src/components/chat/citation-markdown.tsx:426` — while manual verification found the larger systemic issues above.

## Heuristic scores

Scale: 0–4 per heuristic. Bands: 36–40 excellent, 28–35 good, 20–27 acceptable, 12–19 poor, 0–11 critical.

| Heuristic | Home/workspace | New chat | Chats list | Chat thread |
|---|---:|---:|---:|---:|
| 1. Visibility of system status | 3 | 3 | 3 | 3 |
| 2. Match with real world | 2 | 2 | 3 | 2 |
| 3. User control and freedom | 2 | 2 | 3 | 2 |
| 4. Consistency and standards | 3 | 3 | 2 | 2 |
| 5. Error prevention | 2 | 2 | 3 | 2 |
| 6. Recognition over recall | 2 | 2 | 3 | 2 |
| 7. Flexibility and efficiency | 3 | 3 | 2 | 3 |
| 8. Aesthetic/minimalist design | 3 | 4 | 3 | 2 |
| 9. Error recovery | 1 | 1 | 2 | 2 |
| 10. Help and documentation | 1 | 1 | 1 | 1 |
| **Total /40** | **22 — acceptable** | **23 — acceptable** | **25 — acceptable** | **21 — acceptable, weakest** |

## Cognitive load and personas

- **Home/new chat: moderate load.** The composer is visually focused, but the user faces five toolbar affordances, four quick actions, a dense expanded sidebar, and unexplained workflow/skill concepts before asking the first question.
- **Chats list: low-to-moderate load.** Clear titles, dates, grouping, and search. Load increases because row actions conceal metadata and search uses nonstandard navigation controls.
- **Thread: high load during tool use.** In `chat-thread.png`, the user must simultaneously parse thinking, search failure, two plumbing rows, a waiting pill, a docked question with its own input and send button, and the normal composer. That fails single-focus, chunking, one-thing-at-a-time, and progressive-disclosure checks.

Persona red flags:

- **Alex, power user:** cannot reliably operate pickers by keyboard; cannot reorder quick actions by keyboard; search results are not links; hidden row actions slow repeated management.
- **Sam, accessibility user:** interactive docks use `role="status"`; citation popovers are portaled outside a usable focus path; Escape can discard input; live regions are duplicated or missing depending on the control.
- **Indonesian associate/in-house counsel:** the product asks them to rely on precise sources, but citations interrupt the reading flow, internal tool names leak into the transcript, and the no-upload dead end breaks the central document-review loop.

## Positive findings worth preserving

1. The shell is visually coherent in light and dark themes; `home-dark.png` is not an afterthought.
2. The composer has the right basic shape, radius, elevation, footer disclaimer, and mobile bottom placement.
3. Approval safety is directionally strong: Enter alone does not approve; Ctrl+Enter approves and Escape rejects.
4. Tool rows avoid raw JSON and use field-list detail blocks.
5. Copy failure is honest and visible; copy success changes the icon and label.
6. The thinking indicator uses direct SVG attribute writes rather than React re-rendering every animation frame and pauses in hidden tabs.
7. Chat deletion is optimistic but restores list/search caches on failure.
8. Search results use marked passages on Lexon tint rather than garish yellow.
9. The empty chats state gives a useful next action rather than a blank page.
10. The sidebar title cache prevents the header from regressing to the generic word “Chat” in many cases.

## Findings

| ID | Surface | Finding — what the user sees | Evidence | Severity | Command | Fix sketch |
|---|---|---|---|---|---|---|
| K1-01 | Chat thread / composer | **The golden path dead-ends.** The assistant asks the user to upload a document, but the composer attachment control only offers already searchable documents; there is no upload action at the point of need. | `chat-thread.png`; `src/components/chat/composer-document.tsx:132-149` | **P0** | harden | Add “Upload document” inside the picker/dock, with indexing progress and honest retry states. |
| K1-02 | Tool rows | Search, skill, and document tool rows appear directly below the thinking header before any answer sentence, contrary to the spec’s reading order. | `chat-thread.png` | P1 | clarify | Buffer or interleave rows only after the first answer sentence; keep pre-answer activity inside the thinking block. |
| K1-03 | Tool rows | Internal operations surface as user-visible plumbing: “Load skill”, “Search documents”. | `chat-thread.png`; fallback copy in `src/components/chat/chat-tool-row.tsx:540-548` | P1 | distill | Replace generic tool names with task/outcome language or suppress purely internal steps. |
| K1-04 | Tool rows | “No matches” is a dead end. Expanded detail explains engine counts, indexing, and OCR coverage but not what the user should do next. | `chat-thread.png`; `src/components/chat/search-activity.tsx:157-166`, `185-235` | P1 | clarify | Add one recovery action: upload, broaden scope, or search all accessible documents. |
| K1-05 | Thread composer | In the open thread, toolbar controls are spread across the whole composer width; on the new-chat surface they are clustered at the left. The same component looks like two different products. | `chat-thread.png` vs `chat-new.png`; `src/components/assistant-ui/elements/thread.aui.tsx:1489-1507`; `src/components/chat/chat-view.tsx:674-721` | P1 | layout | Use one shared toolbar structure and spacing contract for both composers. |
| K1-06 | Composer pickers | Document, workflow, and skill pickers are plain buttons inside `role="dialog"` rather than listbox/menu semantics with managed active descendants and arrow-key behavior. | `composer-document.tsx:132-174`; `composer-workflow.tsx:138-175`; `composer-skill.tsx:128-180` | P1 | harden | Rebuild as one accessible listbox/menu primitive with arrow keys, typeahead, selection state, and escape behavior. |
| K1-07 | Composer pickers | Escape closes a picker but focus is dropped to the document instead of returning to the trigger. This confirms the prior audit. | `composer-document.tsx:100-113`; `composer-workflow.tsx:106-119`; `composer-skill.tsx:88-102` | P1 | harden | On close, explicitly return focus to the invoking button. |
| K1-08 | Composer pickers | Load failures show text but no retry control. | `composer-document.tsx:138-141`; `composer-workflow.tsx:144-147`; `composer-skill.tsx:138-141` | P2 | harden | Add an inline Try again button that resets the request state. |
| K1-09 | Composer pickers | Workflow/document lists can contain up to 100 rows but have no search or filtering. Power users must scan a long popover. | `composer-workflow.tsx:75-88`; `composer-document.tsx:132-174` | P1 | harden | Add searchable combobox behavior and recent/frequently used ordering. |
| K1-10 | Document picker | “No searchable documents are available yet” is a dead end; it does not explain indexing or link to upload/library. | `composer-document.tsx:146-149` | P1 | clarify | Say why none are available and provide Upload/Open library actions. |
| K1-11 | Composer | Dragging or pasting a file is silently prevented: nothing happens and no guidance appears. | `src/components/chat/chat-view.tsx:237-272` | P1 | clarify | Either support file drop/paste or show a short explanation plus upload entry point. |
| K1-12 | Composer | Paperclip, columns, and sparkles icons are icon-only and semantically opaque; “workflow” and “skill” are product jargon before first use. | `home.png`; `composer-document.tsx:118-130`; `composer-workflow.tsx:124-136`; `composer-skill.tsx:115-126` | P1 | clarify | Add persistent labels or accessible tooltips plus first-use explanatory copy. |
| K1-13 | Quick actions | Pills say `Runs <workflow>` in their title while the design contract says a starter inserts editable template text and never sends. The user cannot predict the consequence. | `src/components/chat/quick-actions-pills.tsx:61-62` | P1 | clarify | Rename and implement unambiguously: “Insert draft”, not “Run”, unless it truly executes. |
| K1-14 | Quick actions | If quick actions fail to load, the row silently disappears; there is no error or retry. | `quick-actions-pills.tsx:73-95` | P1 | harden | Render a quiet failure row with retry instead of vanishing. |
| K1-15 | Quick actions | “Customize” occupies the same visual rank as actual workflows, making a utility action look like a legal task. | `chat-new.png`; `quick-actions-pills.tsx:14-17`, `54-58` | P2 | layout | Separate it as a small trailing settings action, visually distinct from starter pills. |
| K1-16 | Quick-action management | Reordering is drag-only; keyboard and many touch users have no alternative. | `src/components/chat/quick-actions-manage.tsx:149-162` | P1 | harden | Add Move up/down buttons or keyboard drag semantics. |
| K1-17 | Quick-action management | Delete is immediate, with no confirmation or undo. | `quick-actions-manage.tsx:90-97`, `202-205` | P2 | harden | Use undo toast or a lightweight confirmation for destructive removal. |
| K1-18 | Quick-action management | Reorder sends parallel per-row updates; a partial failure can leave some rows persisted and some not, with no rollback or retry. | `quick-actions-manage.tsx:99-113` | P1 | harden | Persist order through one atomic endpoint or roll back/refetch on failure. |
| K1-19 | Quick-action management | Query keys such as `['quick-actions']` and `['workflows','qa-picker']` are not tenant/user-scoped, creating stale cross-context cache risk. | `quick-actions-manage.tsx:56-63`; `src/lib/tenant-queries.ts:3-10` | P2 | harden | Include organization/user in query keys or clear these families on tenant transition. |
| K1-20 | Composer validation | Validation speaks in bytes: “Messages can be up to 16,384 bytes” and “N bytes left”. Users think in characters, not UTF-8 bytes; Indonesian names, quotes, and emoji make this worse. | `src/components/assistant-ui/elements/thread.aui.tsx:1186-1187`, `1608-1611` | P1 | clarify | Validate internally in bytes but communicate a character-oriented approximation or simple “message is too long”. |
| K1-21 | Composer validation | The counter appears only near the limit, so long-paste users receive no predictable constraint before hitting failure. | `thread.aui.tsx:1605-1611`; `chat-view.tsx:716-720` | P2 | clarify | Show a quiet persistent character count once the message becomes long, not just a byte countdown. |
| K1-22 | Composer focus | The textarea suppresses its normal focus ring; the composer shell only changes a subtle border, making keyboard focus hard to perceive. | `chat-view.tsx:669-672`; `thread.aui.tsx:1553-1560` | P1 | polish | Use the standard visible focus ring on the composer shell or textarea. |
| K1-23 | Composer | Even when disabled, the red circular send control remains the most saturated object in the empty composer and can look clickable. | `home.png`, `home-dark.png`; `thread.aui.tsx:1398-1411` | P2 | polish | Use a stronger disabled neutral treatment while preserving enough contrast for the icon. |
| K1-24 | Mobile composer | At 390 px the toolbar is already crowded; below that width the no-wrap row is likely to compress or overflow. Labels are absent except “Deep thinking”. | `home-mobile.png`; `chat-view.tsx:674-721`; `thread.aui.tsx:1537-1546` | P2 | adapt | Collapse secondary attach actions into one overflow menu on narrow widths. |
| K1-25 | Composer copy | “Ask about a contract, a regulation, or a case...” overpromises the product’s current source coverage and does not clarify that attached/searchable documents are the grounding mechanism. | `home.png`; `chat-view.tsx:604-611` | P2 | clarify | Align placeholder copy with actual indexed sources and upload state. |
| K1-26 | New chat routing | `/workspace` and `/chat/new` both represent new chat, while primary links use `/workspace`; `/chat/new` is effectively a duplicate/dead canonical surface. | `src/app/(workspace)/chat/new/page.tsx`; `chat-floating-actions.tsx:210-214`; `app-sidebar.tsx:91-96` | P2 | distill | Choose one canonical route and redirect or remove the other. |
| K1-27 | Greeting | The greeting is empty until the client effect computes local time, producing a delayed text pop-in despite the reserved height. | `src/components/chat/chat-greeting.tsx:15-28` | P2 | polish | Render a stable greeting server-side or use a non-time-dependent first paint. |
| K1-28 | Sidebar shell | All major groups are expanded simultaneously: assistant, library, matters, recents, and utilities expose well over twenty rows. The first screen is navigation-heavy before the user has even asked anything. | `home.png` | P2 | distill | Allow group collapse or collapse low-priority groups by default while preserving current-location cues. |
| K1-29 | Sidebar shell | Five identical “Sample Matter” rows are indistinguishable; the row design offers no secondary matter number, client, date, or state. | `home.png` | P2 | clarify | Add a disambiguating secondary line or fallback suffix for duplicate titles. |
| K1-30 | Sidebar shortcut | The shortcut hint shows only Mac symbols `⌘ ⌥ N`, while the implementation also accepts Ctrl; non-Mac users receive the wrong mental model. | `src/components/shell/app-sidebar.tsx:91-96`; `src/lib/chat-navigation.ts:4-6` | P2 | clarify | Render platform-appropriate shortcut text. |
| K1-31 | Shell/mobile | Floating pill buttons are 28 px and several sidebar action buttons are 24–28 px. They meet the 24 px WCAG floor but are poor thumb targets in a mobile work tool. | `chat-floating-actions.tsx:170-171`; `src/components/ui/sidebar.tsx:442`, `582` | P2 | adapt | Increase mobile hit areas to at least 40–44 px. |
| K1-32 | Floating pill | On a brand-new chat, a prominent ellipsis is present but disabled. It consumes attention without communicating why it exists. | `chat-new.png`; `chat-floating-actions.tsx:222-229` | P2 | polish | Hide the action button until a chat exists or make the disabled reason clear. |
| K1-33 | Thread loading | If a conversation cannot be opened, the entire surface is one sentence with no retry, back link, or support path. | `src/components/chat/chat-view.tsx:514-519` | P1 | harden | Use the standard list/page failure pattern with Try again and Back to chats. |
| K1-34 | Chats/search loading | “Load more” buttons replace their visible label with only a spinner; sighted users lose the action context and the button width/state meaning changes. | `src/components/chat/chat-history.tsx:198-212`; `chat-search.tsx:259-274` | P2 | polish | Keep the label visible beside the spinner or use a fixed-width loading state. |
| K1-35 | Chats list | Hovering or focusing a row makes the date/waiting metadata invisible so the action menu can overlay its space. Information disappears exactly when the user inspects the row. | `chats.png`; `chat-history.tsx:427-443` | P2 | layout | Reserve stable action space or shift metadata rather than hiding it. |
| K1-36 | Chat search | The first result is visually highlighted even though it is not a keyboard-selected item and exposes no selected state. It looks actionable as a “current” result without explanation. | `chat-search.tsx:228-254` | P2 | clarify | Either implement roving selection semantics or remove the unexplained preselection styling. |
| K1-37 | Chat search | Results are buttons rather than links: no normal link affordance, no open-in-new-tab, weaker power-user/browser behavior. | `chat-search.tsx:230-254` | P1 | harden | Use real links to chat/message URLs with the same row styling. |
| K1-38 | Chat search | Search failure says “Try again” but provides no retry button; the user must infer that resubmitting the form is the retry. | `chat-search.tsx:194-196` | P1 | harden | Add an explicit Try again action that resubmits the last query. |
| K1-39 | Thread header | The spec calls for the full chat title in the header, but the title is truncated in a narrow flex row; no obvious full-title affordance is visible. | `chat-thread.png`; `src/components/shell/page-header.tsx:31-41` | P2 | layout | Use a title tooltip/popover or two-line responsive title treatment. |
| K1-40 | Thread header | The floating pill is absolutely positioned over the header/content rather than participating in layout; long matter plus chat titles can collide with it. | `chat-floating-actions.tsx:205-209`; `page-header.tsx:21-41` | P2 | layout | Reserve right-side space in the header grid or move the pill into the header flow. |
| K1-41 | Question/approval dock | The interactive dock is labeled `role="status"` even though it contains inputs, radio/checkbox controls, and buttons. This misrepresents an interactive region as a passive live region. | `src/components/chat/chat-operation-panel.tsx:379-383`, `652-660` | P1 | harden | Use `role="group"`/`region` with an accessible name and a separate polite status child. |
| K1-42 | Question dock | ArrowLeft/ArrowRight are handled before detecting whether focus is inside the text input, so caret movement can be hijacked for question paging. | `chat-operation-panel.tsx:497-509` | P1 | harden | Never intercept text-caret keys when the event target is an editable field. |
| K1-43 | Question dock | Escape dismisses the whole question even after the user has typed an answer; there is no confirmation or draft preservation. | `chat-operation-panel.tsx:490-496`, `525-531` | P1 | harden | Make Escape blur/collapse first, confirm destructive dismissal, or preserve the draft. |
| K1-44 | Question dock | The panel input and normal composer are two visually similar text inputs stacked together, each with a red send button. The panel input itself has no visible label. | `chat-thread.png`; `chat-operation-panel.tsx:578-620` | P2 | clarify | Visually differentiate the answer field and label it as answering the question. |
| K1-45 | Question dock | Number-key shortcuts stop at five and are only discoverable through small footer text; keyboard selection is brittle when more or longer options exist. | `chat-operation-panel.tsx:511-517`, `620-637` | P2 | clarify | Generate hints dynamically and support all visible options or remove the arbitrary cap. |
| K1-46 | Question/approval dock | Buttons and inputs are hand-rolled class strings rather than the shared Button/Input system, causing state, focus, disabled, and sizing drift. | `chat-operation-panel.tsx:203-215` | P2 | extract | Replace raw controls with the design-system primitives while preserving dock-specific layout. |
| K1-47 | Approval/question expiry | Expiry is an absolute timestamp without timezone or relative urgency; “Expires 20 Dec 2026, 01:29” is hard to act on quickly. | `chat-thread.png`; `chat-operation-panel.tsx:409-420` | P2 | clarify | Show relative time plus exact local timestamp, e.g. “in 18 hours”. |
| K1-48 | Waiting state | “Waiting for you” appears as both a transcript pill and panel footer/status copy, creating duplicated live-region and visual noise. | `chat-thread.png`; `chat-tool-row.tsx:54-75`; `chat-operation-panel.tsx:620-637` | P2 | harden | Keep one visible waiting indicator and one concise live announcement. |
| K1-49 | Message actions | Copy/edit/branch and answer feedback controls are visually hidden until hover except on the latest answer. Keyboard users only discover them after focus enters an invisible region. | `thread.aui.tsx:758-776`, `998-1003` | P2 | polish | Use persistent low-contrast actions or reveal on row focus/hover with clear visible focus order. |
| K1-50 | Answer feedback | The spec expects feedback confirmation by toast, but successful feedback only updates local button state; toast appears only on failure. | `thread.aui.tsx:985-997` | P2 | harden | Confirm successful feedback once, or revise the spec if silent success is intentional. |
| K1-51 | Copy action | Copy success/failure is not explicitly announced through an aria-live region; changing the button label is not a dependable status announcement. | `src/components/chat/copy-action.tsx:45-83` | P2 | harden | Add a visually hidden polite status announcement. |
| K1-52 | Markdown answers | All images are stripped from assistant markdown without explanation. If the model references an exhibit, diagram, or embedded scan, the content silently disappears. | `src/components/chat/markdown-text.tsx:76` | P2 | typeset | Render safe images or replace them with an explicit unavailable-image notice. |
| K1-53 | Markdown answers | H1, H2, and H3 all render as the same `text-base font-semibold`; legal answers lose hierarchy and scanability. | `markdown-text.tsx:77-100` | P1 | typeset | Create distinct answer-heading levels aligned to the 17 px answer body scale. |
| K1-54 | Legal quotations | Answer blockquotes do not use the specified legal-quote typography, and citation quotes use `font-serif`, which is EB Garamond rather than the specified TeX Gyre Bonum voice. | `markdown-text.tsx:132-135`; `citation-markdown.tsx:426`; `src/app/globals.css:8-10` | P2 | typeset | Add and use a dedicated legal-quote font token. |
| K1-55 | Citations | Citation popovers open on mouse hover with no hover-intent delay. Moving the pointer across a dense answer can repeatedly open large overlays. | `citation-markdown.tsx:342-350` | P1 | polish | Open on click/focus intent, or add deliberate hover delay plus close tolerance. |
| K1-56 | Citations | The citation detail is a portaled `role="dialog"` but focus is never moved into or returned from it; because it is appended to `document.body`, keyboard users cannot naturally tab from the pill into its document link. | `citation-markdown.tsx:353-466` | P1 | harden | Implement popover semantics with focus handoff/return or inline expanding content. |
| K1-57 | Citations | Opening a citation navigates away to the document instead of showing the cited passage beside the answer, forcing context loss during verification. | `citation-markdown.tsx:398-413` | P1 | layout | Open a docked source panel at the exact passage, with a separate full-document action. |
| K1-58 | Citations | The quote card uses a rounded box with a one-sided accent border — the detector-confirmed “side-tab” anti-pattern. | Detector; `citation-markdown.tsx:426` | P2 | polish | Use a full border or quiet background treatment consistent with the design system. |
| K1-59 | Thread layout | The thread viewport permits horizontal scrolling rather than forcing prose and tool rows to wrap responsively. Narrow screens can become a two-axis reading task. | `thread.aui.tsx:348` | P1 | adapt | Use `overflow-x-hidden` at the viewport and contain overflow only inside code/table blocks. |
| K1-60 | Reduced motion | A global reduced-motion rule sets every animation and transition duration to zero, removing useful state feedback rather than supplying intentional alternatives. | `src/app/globals.css:262-270` | P1 | adapt | Replace the kill switch with component-level reduced-motion variants. |
| K1-61 | Tool decision records | Entire decision-record containers use `role="status"`; reload/poll rendering can make screen readers announce large static records as though they were new status updates. | `chat-tool-row.tsx:405-410`, `575-580` | P2 | harden | Reserve live regions for genuinely new state changes; use static semantics for historical records. |
| K1-62 | Running tools | Running rows pulse visually but expose no live status text or progress state to assistive technology. | `chat-tool-row.tsx:581-589` | P1 | harden | Add a concise polite status and remove it when complete. |
| K1-63 | Tool rows | Rows with no expandable details remain buttons with `aria-expanded="false"` but clicking does nothing and no chevron appears. They are dead keyboard stops. | `chat-tool-row.tsx:581-601` | P2 | harden | Render non-expandable rows as text; render a button only when details exist. |
| K1-64 | Tool details | Activity/detail blocks are capped at 640 px inside an 880 px answer column, producing an unexplained ragged reading edge. | `chat-thread.png`; `search-activity.tsx:141`; `chat-tool-row.tsx:578` | P2 | layout | Align detail width with the message measure or document a deliberate narrower measure. |
| K1-65 | Branching | Branch navigation is exposed through tiny icon-only controls with no explanation of what branching means or why answers changed. | `thread.aui.tsx:840-870` | P2 | clarify | Add labels/tooltips such as “Earlier answer” and “Newer answer” plus a branch count explanation. |
| K1-66 | Edit composer | Edit validation locates the textarea through a global `document.querySelector` rather than a ref; this is fragile under duplicate labels, portals, or future composition. | `thread.aui.tsx:1153-1156` | P2 | extract | Pass a ref/state value through the composer component. |
| K1-67 | Implementation | Core chat behavior is concentrated in very large modules — 1,803-line runtime, 1,632-line thread, 956-line transport, 932-line operation panel — increasing regression and hydration-cost risk. | `chat-runtime.tsx`; `thread.aui.tsx`; `chat-transport.ts`; `chat-operation-panel.tsx` | P2 | extract | Split transport reconciliation, docks, composer controls, and message renderers into independently testable units. |
| K1-68 | Floating actions | A MutationObserver watches the entire document subtree just to detect whether a status page exists. | `chat-floating-actions.tsx:157-167` | P2 | extract | Publish status-page state through React context or route-level state. |
| K1-69 | Search theming | Search hit highlighting hard-codes the dark tint `#4A1E23` instead of using the existing dark Lexon tint token. | `chat-search.tsx:294-296`; `globals.css:155-158` | P2 | polish | Use the semantic token and verify contrast in both themes. |
| K1-70 | Theming | The light token block is duplicated in `globals.css`, increasing the chance that one copy drifts from the authoritative design tokens. | `globals.css:88-130`, `174-207` | P2 | extract | Collapse duplicate declarations into one cascade layer or generated token source. |

**Count:** 70 findings — **1 P0, 29 P1, 40 P2**.

## Top 10 fixes, ranked

1. **K1-01 — Add upload and recovery directly to chat.** The assistant cannot instruct users to upload while the UI denies the action. This is the release blocker.
2. **K1-02/K1-03/K1-04 — Fix the answer-activity narrative.** Keep internal plumbing out of the transcript, place rows after answer text, and make “No matches” actionable.
3. **K1-06/K1-07/K1-09 — Rebuild composer pickers as one accessible combobox/listbox pattern.** Correct focus return, arrow keys, typeahead, retry, and filtering.
4. **K1-41/K1-42/K1-43 — Harden docked question/approval panels.** Correct roles, protect text-input caret keys, and stop Escape from silently discarding typed work.
5. **K1-56/K1-57 — Make citations verifiable without losing context.** Keyboard-accessible citation details and a side-by-side source panel are core legal-product behavior, not polish.
6. **K1-53/K1-54 — Restore answer typography.** Legal analysis needs real heading hierarchy and the specified quotation voice.
7. **K1-05/K1-24/K1-59 — Normalize composer and responsive layout.** One toolbar structure, narrower-width overflow behavior, no whole-thread horizontal scrolling.
8. **K1-13/K1-14/K1-16/K1-18 — Make quick actions predictable and operable.** Clarify insert-versus-run, surface failures, support keyboard reorder, persist order atomically.
9. **K1-33/K1-37/K1-38 — Make recovery real.** Retry open-thread failures, use links for search results, and provide explicit search retry.
10. **K1-60/K1-61/K1-62 — Replace blunt motion suppression and inconsistent live regions.** Reduced motion should preserve state feedback; assistive technology should hear meaningful changes once, not duplicated noise.

## What I could not verify

1. **Live streaming quality:** token pacing, smooth reveal under real latency, scroll behavior during long answers, and interruption/reconnect behavior cannot be judged from static screenshots.
2. **Actual keyboard focus order:** source inspection proves several defects, but I did not run a browser focus trace through the full thread, citation popovers, docks, menus, and dialogs.
3. **Screen-reader behavior:** ARIA issues are evident in code, but VoiceOver/NVDA announcement order, duplication, and portal behavior were not empirically tested.
4. **Touch behavior:** the mobile screenshot proves layout, not gestures. Sidebar sheet interaction, drag reorder under touch scrolling, citation pinning, and popover dismissal were not exercised on a physical device.
5. **Runtime performance:** no profiling, bundle measurement, long-thread memory test, or streaming CPU trace was performed. Performance findings are static-risk findings, not measured regressions.
6. **Color contrast:** tokens appear intentional and dark mode visually coherent, but I did not compute every rendered foreground/background pair or test focus-ring contrast across states.
7. **Citation navigation target:** the code exposes a document link, but I could not verify whether the destination opens the exact page/passage, how long it takes, or whether the return path preserves scroll position.
8. **Feedback persistence:** I could inspect optimistic state and failure rollback, but not the server behavior after Good/Bad submission or whether toasts appear in a newer integration layer.
9. **Dock initial focus:** free-text inputs use `autoFocus`, but I could not verify where focus lands for option-based questions/approvals or whether the dock announces itself correctly when it appears.
10. **Mobile sidebar open state:** `home-mobile.png` shows only the collapsed trigger. The 300 px sheet, focus trap, return focus, and thumb reachability inside the open sheet remain unverified.
11. **High-zoom and text scaling:** no 200% browser zoom or increased-text screenshot was available.
12. **Very long content:** no evidence for a many-page thread, very long titles, long legal citations, RTL text, emoji-heavy input, or deeply nested markdown.
13. **Cross-browser behavior:** custom popover positioning, smooth scrolling, `color-mix`, Base UI menu behavior, and PDF/document navigation were not compared across Chromium, Safari, and Firefox.
14. **Backend correctness of search:** the screenshot shows “No matches” despite an apparently relevant matter, but whether that is indexing, retrieval, scope, or fixture data is outside this frontend audit.
15. **The exact behavior of starter pills after click:** copy and comments suggest insertion/bootstrap behavior, but I did not execute a click path to verify whether the user can edit before sending.
