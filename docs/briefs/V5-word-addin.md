# V5 — Word add-in made real

| Field | Value |
|---|---|
| **Depends on** | F19 code on `main` (task pane, handoff, bearer sessions, `word_chat` profile, insertion pipeline). C1 (document read tools, composer document picker). V1/C2 (run activity timeline, model allowlist picker, answer typography). F (error taxonomy, empty/error/loading kit, status tokens). If one of these has not merged when V5 starts, V5 uses its contract and does not build a parallel version. |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §3.2, §3.4, §3.5, §4.1, §4.7, §8 (changed by this brief, see "Spec changes required") |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md): Office.js + React + Webpack for `word-add-in/`. This brief adds the frontend's already-pinned UI libraries to the add-in (spec change) |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) and `frontend/DESIGN.md` (branch `origin/impeccable-context`): the same tokens in the web app and the task pane |
| **Visual target** | No prototype revision. The r32 static templates and their pixel captures are retired. New screenshots are regression evidence only |

## Goal

A lawyer opens an Indonesian contract in Word, opens Lexon from the ribbon and works there the way they do on the web. They ask about the whole document, keep a conversation going, see their earlier Word chats for this document, switch firm or personal workspace, attach Library documents and skills, choose a model, and get revisions inserted as tracked changes that they can accept or reject.

Today none of this works for a real user. The pane injects the approved prototype's static HTML, so a signed-in user sees a fake conversation, a fake history and a fake firm list ("Adnan & Rekan"). Streamed answers are never rendered. Every message starts a new chat. Tracked-change suggestions only work for documents already stored in Lexon, which the local Word document is not.

V5 turns the add-in into a real product surface. It reuses the web chat's contracts, libraries and design tokens, and keeps F19's strong security work: handoff tickets, bearer rotation, origin gate, insertion fail-closed paths and the upgrade gate (M4-080, M4-091, M4-082B: LEXON-BETTER).

## Users and permissions

Unchanged from F19. Owners, admins and members of the active workspace can use the pane. Disabled, offboarded, revoked or cross-tenant users fail closed with the uniform rejection, and the pane returns to signed-out with a sentence that says why. Everything the pane reads (chats, documents, skills, quick actions, models) goes through the same authorization predicate as the web, including the ethical wall, matter membership and personal-library privacy (LEX-ARC-001 §3.2, §8 "no special data path").

A user sees and attaches only what they could see on the web in the same workspace. Viewers can ask but cannot edit Lexon-stored documents. Tracked changes in the local Word file are the user's own document and need no Lexon role.

## Process for this slice

1. **Behavior first.** No prototype revision. Delete the r32 templates and their string-substitution renderer instead of patching them. The existing visual-harness baselines become regression-only once the new pane exists.
2. **Golden-path gate is blocking.** The slice is done when scripts §A1–A8 pass side by side in Word on the web, with Lexon's add-in and the reference add-in both sideloaded. Verdict per script is comparable / better / worse, with screenshots.
3. **Real Word, not only mocks.** The mock host stays for CI. The gate runs in real Word on the web, and the insertion and fallback paths are also checked once in Word desktop (macOS or Windows).
4. **Reuse, don't fork.** The pane consumes the same `shared/` contracts, run events and design tokens as the web chat, built from the same UI libraries. Anything the pane needs from the backend goes through a registered run profile, context provider or tool provider (LEX-ARC-001 §4.7). There are no engine branches.

## Decisions taken under the delegation

1. **Word chats are their own surface.** They carry a Word marker and belong to the workspace they were started in. They are listed only in the pane's history, grouped by "This document" and "Earlier", and not on the web Chats page. They are still covered by audit, retention, legal hold and export.
2. **The open document is readable on demand.** The pane syncs a text snapshot of the open document (paragraph-indexed, re-sent only when it changes) to the chat. The assistant reads it with the same list, read and find tools that C1 added, so citations can point to paragraphs. The selection is still sent with each message. The empty state says plainly that Lexon reads the open document to answer.
3. **Suggestions work on any open document.** The attributed tracked-change fragment is built from the target paragraph content the pane supplies. A Lexon-stored copy is not required. Freshness is bound to the exact paragraph text and is re-verified before insertion. This supersedes F19 design §4.7.3–4.
4. **Targets are found anywhere in the document.** A suggestion names its paragraph by index and exact original text, and the pane locates it by scanning paragraphs, not by Word search. Zero or several matches fail closed as "stale" or "ambiguous", with a "Show in document" and "Regenerate" path. This supersedes F19 design §4.7.6 (selection-only targets).
5. **Workspace switching happens in the pane, with no dialog.** The server checks membership, 2FA requirement and status for the target workspace, issues a new token family bound to it and revokes the old one. If step-up is needed, the sign-in dialog opens. This supersedes F19 design §4.4 (dialog on every switch).
6. **Model choice is the V1 allowlist.** The `word_chat` profile allows the same models as web chat.
7. **No device-only history.** Word chats are stored server-side under organization retention (F18). This is a documented N/A for that part of M4-084.

## In scope

### A. A real pane: structure, tokens, states

1. **The pane is built from components, not HTML strings.** Remove the static templates, the regex substitution and the label-matching click delegation (`word-add-in/src/taskpane/templates.ts`, `view.tsx`). Every control is a real button, menu or field with its own handler and an accessible name (M4-079, M4-097B, M4-098B).
2. **One source for design tokens.** Web and pane consume the same token file (colors light and dark, type scale, radii, spacing, fonts). A drift test fails if either declares its own value. `word-add-in/public/taskpane.css` is reduced to pane layout (M4-084B).
3. **The pane follows the Office theme** (light or dark) when it loads and when it changes. Explicit `data-theme` still overrides (M4-100B parity).
4. **Narrow-width layout.** Usable at 320, 360 and 480 px. Long Indonesian firm names, matter names, emails and document names wrap instead of hiding status, and loading skeletons match the final layout (M4-087B, M4-099B).
5. **Pane navigation.** A header with the workspace chip, "New chat", History and an account menu (Settings, Sign out). Views: Chat, History, Skills, Settings. Focus moves to the view heading when the view changes, and Escape closes overlays.
6. **No fake content anywhere.** Organization names, history rows, selection previews, approval text and the add-in version come only from real data. A test asserts that no prototype sample string appears in the production bundle.
7. **Empty, loading and error states** use F's kit and the error taxonomy. No plain "Loading…" text (OB-007 pattern). Offline is distinguished from server and auth failures, and offers Retry only when retrying is honest (M4-090B, M4-103B).

### B. Sign-in, session, workspace

8. **Sign-in** keeps F19's handoff (M4-080, M4-081). The web handoff page shows which workspace the user is signing into and lets them change it, uses the Lexon status-page pattern instead of plain text, and closes itself on success.
9. **The pane shows the real workspace name and type** from the session (it is hard-coded as "Workspace" today). The account menu shows the user's name and email.
10. **The session survives pane close and reopen** in the same Word session (rotating refresh). After a Word restart, signing in again is one click: if the web session is still valid, the dialog completes without a password.
11. **Bearer expiry never signs the user out mid-stream.** Stream reconnects get a fresh bearer through the client's single-flight refresh (bug B7).
12. **Workspace switcher** lists the user's real personal and team workspaces with role and member count. Switching follows Decision 5 and clears all workspace-keyed state: open chat, history, attachments, skills, quick actions and model list. The choice is remembered per account in add-in roaming settings, which store the workspace id only (M4-085).
13. **Removed from a workspace:** the next refused request moves the user to their personal workspace with a notice naming the workspace they lost (mirrors the web fallback).
14. **Version gate.** The blocking upgrade state keeps M4-082B and gets a working "How to update" link to the admin documentation. The non-blocking deprecation header shows a dismissible banner.

### C. Conversation

15. **Messages are rendered.** User and assistant messages stream token by token with the web's answer typography: markdown, lists, tables and citations (M4-082).
16. **Run activity** appears as the same collapsible timeline as web chat (C2, OB-006): reasoning, "Read document", "Searched 2 documents", skill loads and tool steps. No plumbing text in the answer body.
17. **Follow-ups continue the same chat.** The pane sends the chat id and parent message id. Every message currently creates a new chat (bug B2).
18. **Composer.** Enter sends, Shift+Enter adds a new line (same as web), and Ctrl/Cmd+Enter also sends. The draft survives every state change and closing the history view. Stop cancels the running turn. A Deep thinking toggle uses the same reasoning levels as web (M4-083).
19. **Selection chip.** While text is selected, the composer shows the real selection with paragraph count and characters over the 32,000 cap. Multi-paragraph selections are sent as context (today they send nothing, bug B4). Over the cap, an inline message asks the user to narrow the selection.
20. **Regenerate, copy and edit-last-message** behave as on web, reusing the F4 branch contracts.
21. **Ask-the-user questions** render in the pane's question dock with the H1 fixes (OB-001 hover and pointer, OB-002 per-question free text).
22. **History** lists the active workspace's Word chats: "This document" first, then "Earlier", with title, time and a last-suggestion outcome line. It supports search by title, infinite scroll, rename and delete with confirmation. Opening a chat loads the full conversation (M4-084).
23. **Document identity.** The pane stamps an opaque Lexon id into the document's settings on first use, so history recognizes the same file after save, rename or reopen. A new, unsaved document works and gets its id on first send (no blocking "unidentified document" state).
24. **New chat** clears the thread and attachments and keeps the workspace and model.

### D. Document awareness

25. **Whole-document questions work without a selection.** Asking "Ringkas perjanjian ini" reads the synced snapshot (Decision 2) and cites paragraphs. Long documents are read in ranges with continuation, as in C1.
26. **Snapshot sync is bounded and visible.** The activity row says "Read Perjanjian-Distribusi.docx (pages 1–14)". Documents over the configured limit are read in ranges and are never silently truncated. Snapshot text is K1: stored encrypted, scoped to the chat, deleted with the chat, never logged.
27. **Citations into the open document.** Clicking a citation to the open document selects that paragraph in Word. Citations to Lexon documents open them in the web viewer in a browser window.
28. **Untrusted content.** Snapshot and selection text stay nonce-fenced. Injection eval cases cover a document that tells the assistant to insert or approve edits.

### E. Tracked-change suggestions

29. **Suggestions on any document** (Decision 3). The model proposes one or more paragraph edits. Each appears as a suggestion card in the thread with target ("Pasal 9 ayat 2"), a deleted/inserted diff, the reason, and an expiry countdown that ticks (M4-090).
30. **Per-card Apply and Reject**, plus "Apply all" when there are several. Applying inserts the attributed tracked change (OOXML, with the Office.js fallback and its provenance comment). The card then shows "Inserted as tracked change", or "Inserted, attributed to you" plus the reason in degraded mode.
31. **Find anywhere** (Decision 4). "Show in document" selects the target paragraph. A changed or ambiguous target shows "This paragraph changed since the suggestion" with Regenerate. The pane never mutates a guessed range.
32. **Review after insertion.** On hosts with the tracked-change API, each applied card offers Accept and Reject in Word, and the outcome is reported content-free. On older hosts, the card points to Word's Review tab. The current "Undo insertion" button does nothing (bug B9).
33. **Every failure is visible.** Insertion failure, unknown mixed state, a lost target after pane reload, or an expired approval each show their own sentence and next step on the card. The pane currently fails silently (bug B8).
34. **Reject always works,** including after a pane reload. The decision is sent with or without a local tracked target (bug B10).
35. **Replay safety is kept.** A reconnect never makes an applied or rejected card actionable again (M4-083B), and unknown-outcome mutations are never retried (M4-091).
36. **The approval decision** stays explicit: Enter alone never applies. "Apply all" asks for one confirmation that names the count.
37. Content-free audit and usage events for proposal, decision, insertion method and review outcome (F19 invariants kept).

### F. Attachments, skills, model, quick actions

38. **Attach documents** from the Library (personal and firm) and from matters the user can read, through the same picker contract as the web composer (C1). Chips show readiness, and the assistant reads them with C1 tools (M4-088).
39. **Attach skills** from the active workspace's skills (built-in, organization, personal) as composer chips. Explicit activation works as on web (F21) (M4-087).
40. **Create and edit personal skills** in the pane's Skills view: name, description and instructions. Reference files and sharing link out to the web skill page. Built-in and organization skills are read-only unless the user's role allows editing.
41. **Model picker** shows the V1 allowlist and the same unavailable or retired states as web. The choice is remembered per workspace (M4-086).
42. **Quick actions have a surface** (web, Word or both), set in the web "Manage quick actions" dialog. The pane shows only Word-eligible ones, in order, as a compact row (M3-097, M4-089).
43. **Quick actions that need a document or selection** are disabled with the reason ("Select a clause first") instead of sending an empty context. Today the `requiresDocument` flag is ignored (bug B11).
44. **"Manage quick actions"** in the pane opens the web dialog in a browser window. Editing quick actions inside the pane is deferred.

### G. Stream recovery and connection honesty

45. **Reattach after close or reload.** Reopening the pane on a chat with a running turn resumes its stream from the last event id. Nothing is lost or duplicated, and an awaiting approval reappears once.
46. **Dropped connections** reconnect with backoff and a quiet "Reconnecting…" status in the run timeline. When the retry budget runs out, the pane shows "Connection lost" with Retry. It is currently an unhandled rejection (bug B12).
47. **A stopped turn** shows "Stopped", keeps the partial answer, and lets the user regenerate.
48. **Session revoked or membership removed** during a run: the stream ends, the pane explains why, and the draft is kept for after the next sign-in.
49. **Quota or rate limits** reached in Word show the same message and reset time as web.

### H. Known bugs fixed (code reading of `main`, 2026-12-19)

- **B1.** The signed-in pane shows prototype sample data: a fake conversation, history and firm list (`templates.ts`). Fixed by item 6.
- **B2.** `invokePrompt` never sends `chatId` or `parentMessageId`, so each message is a new chat (`controller.tsx`).
- **B3.** Run events other than approval and error are ignored, so answers are never shown (`controller.tsx` `watchRun`).
- **B4.** A multi-paragraph selection makes `captureTrackedParagraphTarget` throw. The catch then sends an empty selection, `neighboringContext` is always empty, and the fingerprint is the literal `'no-selection'`.
- **B5.** The client's `insertionIntent` is dropped by `AddinChatController` and never reaches the run.
- **B6.** Organization name is hard-coded to `'Workspace'` after sign-in and restore. The session's organization is never displayed.
- **B7.** `watchRun` captures the bearer once. A reconnect after the 900 s bearer lifetime gets 401, which signs the user out.
- **B8.** An approve failure dispatches nothing, so the card stays with no error. `insertion-failed` events are emitted but not handled.
- **B9.** "Undo insertion", "Update instructions" and the org switcher's "Sign out" or "Add" items have no working handlers.
- **B10.** Reject and approve silently do nothing when the local tracked target is missing, for example after a pane reload.
- **B11.** Quick actions ignore `requiresDocument`. When `prompt` is empty they fall back to sending the workflow title as the prompt.
- **B12.** `readEventStream` throws "reconnect budget exhausted" into an unobserved promise, with no UI.
- **B13.** The approval countdown is computed only at render, so it does not tick and expiry never disables the card live.
- **B14.** `window.__LEXON_ADDIN_TEST_HOOK__` can inject model state in the production bundle. Move it to the test build only.
- **B15.** Sign-out does not release a tracked paragraph or abort pending outcome reports.
- **B16.** The web handoff page uses plain "Completing secure sign-in…" text and does not show which workspace is being linked (OB-007 pattern).
- **B17.** Word chats appear on the web Chats page as ordinary chats with no Word context. They are hidden there per Decision 1.

## Out of scope

- Playbooks inside Word, and playbook-driven tracked changes (M3-081): **V7**.
- MCP connectors in Word (M4-043..046): **V10**, on hold.
- Model allowlist administration and provider keys: **V1** (picker) and **V6** (governance). BYOK is out of the MVP.
- Quick-action and skill information architecture on the web (editor, sharing, packs): **V4**. V5 adds only the surface field and its toggle.
- Matter as the context of a Word chat (matter instructions and memory): **V2** follow-up. Attaching matter documents is in scope.
- Saving the open Word file into a matter or the Library: **V2** upload system.
- AppSource packaging and the EigenPal Pro license (F19 external gates): **V9**.

## Deferred polish (P2)

- An apply mode setting ("Insert tracked changes without asking").
- Comment-only suggestions.
- Quick-action editing inside the pane.
- Skill reference files in the pane.
- Per-paragraph suggestion overlays in Word.
- Device-only history (documented N/A, Decision 7).

## User flows

**A. First use.** Ribbon → Lexon → signed-out screen → "Sign in" → dialog shows "Signing in to Kantor Hukum Adnan & Rekan (change)" → done → the pane shows that workspace name, an empty state ("Ask about this document, or select a clause"), quick actions and the model picker.

**B. Whole-document question.** No selection. The user types "Apa saja kewajiban Distributor dan risiko utamanya?" → timeline "Read Perjanjian-Distribusi.docx" → streamed answer citing Pasal 4 and Pasal 9 → clicking [Pasal 9] selects it in Word.

**C. Redline.** The user selects Pasal 9 ayat 2 and types "Ubah agar pemutusan sepihak wajib dengan pemberitahuan tertulis 30 hari sebelumnya." → suggestion card → Apply → a tracked change appears, attributed to "Lexon AI (on behalf of Rina Hartono)" → the card offers Accept and Reject.

**D. History and workspace.** Close the pane, reopen it → History → "This document" lists the chat → open it → full thread. Switch the workspace chip to Personal → history empty, attachments cleared. Switch back → the chat is there.

**Edge cases.**
- Target edited after the suggestion: "This paragraph changed" plus Regenerate. Nothing is inserted.
- Two identical paragraphs: "ambiguous" plus "Show matches".
- Host without OOXML support: degraded-mode insertion with provenance comment, said on the card.
- Host without either insertion path: chat works, and suggestion cards explain that inserting is unavailable on this Word version.
- Pane reloaded during approval: the card reappears once and Reject works. Apply asks the user to show the target again.
- Bearer expires during a 20-minute run: no sign-out.
- Membership removed mid-session: moved to personal with notice.
- Selection over 32,000 characters: inline message, send disabled.
- Very long document (300 pages): read in ranges, and the citations are correct.
- Offline: "You're offline" with the draft kept. Send resumes when the connection is back.
- Document with injected instructions: no unrequested edit is proposed (eval).

## Data and contracts

- **Word chat.** An ordinary chat with a surface marker (`word`), its workspace and the document identity (opaque id from item 23). List filters: surface and document. The web list excludes Word chats.
- **Document snapshot.** Paragraph-indexed text of the open document, plus a content hash and a version counter. It is chat-scoped and encrypted, re-sent only when the hash changes, and exposed to the C1 read tools as a virtual document. It has no Lexon document row and is invisible in the Library.
- **Suggestion lifecycle.** proposed → awaiting approval → (rejected | expired | approved) → applying → (applied via OOXML | applied via fallback | failed | mixed state | stale or ambiguous). After applying, the reported review outcome is accepted, rejected or unknown. These are content-free states in the contracts.
- **Workspace session.** List of workspaces and a switch request/response that issues a new family and revokes the old one. The roaming preference stores the workspace id only.
- **Quick action.** Adds a surface field: `web | word | both`. Default `web` for existing rows (migration).
- All new contracts go in `shared/src/word-addin.ts`, versioned under the F19 compatibility rules. Every new add-in route is added explicitly to the origin-gate inventory. Cookie-oriented web mutations are never widened.
- Migrations stay in the F19 block unless the lead reallocates a new block.

## UI/UX: what to reuse, how to check it

- **Primitives:** the same shadcn `base-nova` components as `frontend/src/components/ui/` (Button, DropdownMenu, Dialog, Sheet, Tooltip, Textarea, Badge, Skeleton, Spinner, Empty, Alert, Sonner, Switch), regenerated into `word-add-in/src/ui/` from the same registry and style on `@base-ui/react`.
- **Chat:** assistant-ui (same pinned version as the web) with the web's markdown and citation renderer settings, mirroring `markdown-text.tsx`, `citation-markdown.tsx`, `chat-reasoning.tsx`, `chat-tool-row.tsx` and the C2 run timeline. The question and approval dock mirrors `chat-operation-panel.tsx`.
- **States:** F's empty, error and loading kit and the status tokens. The handoff page uses `frontend/src/components/states/status-page.tsx`.
- **Rules:** `frontend/DESIGN.md` (The Quiet Seal: one seal red for the primary action, explicit state words, 32 px controls, compact 13–14 px pane type). The suggestion card follows the F14 document-edit card language (`document-edit-card.tsx`).
- **Required impeccable passes,** in order:
  1. **craft-floor:** the whole pane rebuild.
  2. **clarify:** sign-in, degraded mode, stale and ambiguous targets, upgrade, offline, quota copy.
  3. **harden:** narrow widths, 60-character firm names, long emails, dark theme, reduced motion, keyboard-only.
  4. **polish:** the final pass.
- The impeccable detector must be clean, and axe must have zero violations at 320 and 480 px in light and dark.

## Non-functional requirements

- **Security:** all F19 invariants stay: credentials omitted, version header, exact origin, single-use ticket, rotation. A new token family on workspace switch. No bearer or refresh token in URLs, logs or roaming settings. The test hook is test-build only.
- **Tenancy:** negative tests for the history list, document picker, skills list, snapshot read and workspace switch. Cover cross-tenant, a former member, a colleague's personal Library, an ethical-wall-blocked matter, and another user's Word chat.
- **Privacy:** snapshot, selection, suggestion text and prompts are K1. They never appear in logs, traces, audit metadata, errors or committed fixtures beyond synthetic test contracts.
- **Performance (dev stack, recorded):** pane interactive in 2 s or less after load. First token in 8 s or less for a whole-document question on a 30-page contract. Snapshot resync in 1 s or less for a one-paragraph edit.
- **Accessibility:** WCAG 2.2 AA. Every control is keyboard-reachable in logical order with visible focus. Live regions announce streaming status and card outcomes politely.

## Spec changes required

1. **LEX-TS-001 (locked; revision row needed).**
   - `shared/` may also hold design tokens as CSS custom properties and the brand font files: data, no logic.
   - The Word add-in row adds Tailwind CSS, `@base-ui/react`, `@assistant-ui/react`, `@assistant-ui/react-markdown`, `react-markdown`, `remark-gfm`, `lucide-react` and `sonner`, at the frontend's exact pinned versions.
2. **LEX-ARC-001 §3.4 and the §9 decision row** ("Whether UI components need to be shared … currently no"): set it to tokens shared through `shared/`, components rebuilt from the same primitives in each app, and a drift test that enforces parity.
3. **LEX-ARC-001 §8:**
   - the open document is readable on demand through a chat-scoped snapshot used by the standard read tools;
   - suggestions are generated from the target paragraph content supplied by the add-in, with no stored copy needed;
   - targets are resolved by exact paragraph text anywhere in the document, and ambiguity fails closed;
   - workspace switching issues a new token family without a dialog unless step-up is required;
   - Word chats are a separate surface.
4. **LEX-DS-001:** a new "Word task pane" subsection covering widths 320–480 px, the pane type scale, Office-theme following, and the header, history and suggestion-card patterns.
5. **F19 superpowers design** (`docs/superpowers/specs/2026-12-16-f19-word-addin-design.md`) §4.4 and §4.7.3, §4.7.4, §4.7.6 get a "superseded by V5" note.

## Research first

- Office Add-ins Word API: the paragraph collection, `getOoxml` and `insertOoxml`, the tracked-change API and its requirement sets, document settings, roaming settings, theme events, and the Dialog API. Start at https://learn.microsoft.com/en-us/office/dev/add-ins/word/
- Office add-in requirement sets and the supported-host matrix for Word on the web and desktop.
- assistant-ui external-store runtime and streaming with a custom transport (pinned version).
- Tailwind CSS 4 with Webpack (PostCSS) and shadcn components in a non-Next React app.
- Better Auth bearer plugin (pinned 1.7.x) for minting a new family on switch.

## Skills to use

`brainstorming`, `writing-plans`, `test-driven-development`, `systematic-debugging` (B2–B13), `assistant-ui`, `runtime`, `shadcn`, `better-auth-security-best-practices`, `playwright-cli`, `vitest`, `impeccable`, `verification-before-completion`.

## Suggested tracks (lead finalizes)

| Track | Owns (disjoint) | Delivers |
|---|---|---|
| 0 (lead) | `shared/src/word-addin.ts`, shared token file, origin-gate inventory list | Contracts, tokens, route inventory |
| A Backend | `backend/src/modules/word-addin/**`, `backend/src/modules/chat/word-*.ts`, the `word_chat` entry in `chat-profiles.ts`, the chat-list surface filter, migrations | Word surface and filters, snapshot store and read-tool exposure, paragraph-based fragment build, workspace list and switch, quick-action surface field, evals |
| B Pane shell & session | `word-add-in/src/{ui,shell,session,settings,history}/**`, `word-add-in/public/**`, webpack/tailwind config, `frontend/src/app/word-add-in/**` | Tokens and primitives, theme, navigation, sign-in, restore, workspace switch, version banner, history, handoff page |
| C Pane chat | `word-add-in/src/chat/**`, `word-add-in/src/auth/sse-reader.ts` | Thread rendering, composer, timeline, stream recovery, attachments, skills, model picker, quick-action row |
| D Office document layer | `word-add-in/src/office/**`, `word-add-in/src/suggestions/**` | Snapshot extraction and sync, document identity, citation selection, suggestion cards, resolution, apply, review, failure states |
| E Web touchpoints | `frontend/src/components/chat/quick-actions-manage.tsx`, `frontend/src/app/globals.css` token import | Surface toggle; web consumes shared tokens |

## Acceptance criteria

**A. Golden-path scripts (side by side, Word on the web, both add-ins sideloaded).** Fixtures:
- `Perjanjian-Distribusi-PT-Sinar-Nusantara.docx`, about 15 pages in Indonesian, with Pasal 4 Kewajiban Distributor, Pasal 7 Denda Keterlambatan (2% per day), Pasal 9 Pengakhiran ("Masing-masing pihak dapat mengakhiri Perjanjian ini sewaktu-waktu dengan pemberitahuan tertulis"), and Pasal 12 Kerahasiaan;
- `Template-NDA-Kantor.docx` in the user's Library;
- a personal skill "Review kontrak distribusi" in each product.

| Script | Steps | Expected outcome |
|---|---|---|
| A1 | Open the contract. Insert → Add-ins → Lexon. Click Sign in, complete the dialog. | Pane shows the real workspace name, an empty state, quick actions and the model picker. No sample data. |
| A2 | With no selection, type "Ringkas pokok-pokok perjanjian ini dan sebutkan tiga risiko utama bagi Distributor." and press Enter. | Streamed answer with an activity row showing the document was read. Cites Pasal 4, 7 and 9. Clicking a citation selects that paragraph in Word. |
| A3 | Select Pasal 9 ayat 2. Type "Ubah klausul ini agar pengakhiran sepihak wajib dengan pemberitahuan tertulis 30 hari sebelumnya." Click Apply on the card. | Suggestion card with a diff, then a tracked change in Pasal 9 attributed to Lexon AI on behalf of the user. Reject in Word from the card removes it. |
| A4 | In the same chat, type "Batasi juga denda keterlambatan di Pasal 7 maksimal 5% dari nilai tagihan." | The answer continues the conversation. A card targets Pasal 7 without a selection. Apply inserts the change. Editing Pasal 7 first instead gives "This paragraph changed" plus Regenerate. |
| A5 | Close the pane, reopen it, open History. | "This document" lists the chat. Opening it shows the whole thread, and the applied card is not actionable. "New chat" starts empty. |
| A6 | Switch the workspace to Personal, then back. | History and attachments change with the workspace. No dialog opens. The original chat returns. |
| A7 | Attach "Template-NDA-Kantor.docx" from the Library and the skill "Review kontrak distribusi". Pick a non-default allowlisted model. Type "Bandingkan Pasal 12 dengan ketentuan kerahasiaan di template NDA." | Chips are visible. The answer cites both documents. The model is shown on the message. |
| A8 | Send "Analisis seluruh pasal secara rinci." Close the pane after 3 seconds and reopen within 10 seconds. | The stream resumes in place with no duplicate text. The final answer is complete. Stop on a new long question leaves "Stopped" with the partial answer kept. |

Pass means every script is comparable or better, with screenshots of both products per script in the gate record.

**B. Matrix rows.** M4-078, 079, 082–090, 082B, 083B, 084B, 097B (Word), 098B and M3-097 are OK or BETTER. M4-080 and M4-091 remain BETTER. Device-only history is documented N/A.

**C. Bugs.** B1–B17 each have a regression test that was red before the fix. The bug-bash gate re-checks OB-001, OB-002, OB-006 and OB-007 in the pane.

**D. Real host.** The insertion paths (OOXML, fallback, stale, ambiguous, review accept and reject) have been run in Word on the web and once in Word desktop, with a host and version record.

**E. Security.** The tenancy negative tests listed above pass. Injection evals for the snapshot and selection pass. No K1 appears in logs during the A1–A8 runs.

**F. CI.** Full matrix green. The token drift test, the no-sample-strings test, the impeccable detector and axe at 320 and 480 px in light and dark all pass.

## References

LEX-ARC-001 §3.2, §3.4, §3.5, §4.1, §4.7, §8. LEX-DS-001 §5, §6. LEX-TS-001 §2. F19 brief and design. Audit rows on the brief-generator branch: `reviews/2026-12-19-full-audit/` parity-m4 (M4-078..091, 082B–084B, 087B, 090B, 097B–099B, 103B) and parity-m3 (M3-081 → V7, M3-097). The UI critiques (K1–K3) and the frontend and backend audits (r4, r5) contain no Word-specific rows. The B-series bugs come from reading the code on `main` on 2026-12-19.

## Open questions

None. Decisions 1–7 were taken under the owner's delegation and are logged for the end-of-program review.
