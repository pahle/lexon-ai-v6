# F19 — Word Add-in

## Goal

Indonesian lawyers draft and negotiate contracts inside Microsoft Word. F19 delivers the Lexon Word add-in (`word-add-in/`) as an Office.js + React + Webpack static bundle served from `LEXON_ADDIN_HOST`, allowing authenticated users to chat with Lexon about their active Word document or selection, invoke Quick Actions and Skills, and insert AI-proposed redlines as properly attributed tracked changes (`"Lexon AI (on behalf of <verified user name>)"`) using the backend `EditorPort` OOXML generator built in F14 — without relying on fragile webview cookies or leaking document content.

## Users and permissions

- **Authenticated organization member (Owner, Admin, Member):** may sign in from Word via the Office Dialog API handoff, select their active organization (respecting F1 membership, 2FA, and disabled/revoked status), chat about the open Word document/selection, run Word-eligible Quick Actions and Skills, and approve insertion of attributed OOXML redlines or comments into their local Word document.
- **Revoked, offboarded, disabled, or cross-tenant user:** Bearer token exchange, refresh, SSE streaming, chat, and OOXML generation must fail closed immediately with uniform unauthorized/forbidden responses.
- **Ethical wall & Matter boundaries:** if the user attaches or references a Lexon Matter or document during Word chat (where supported), the backend enforces the exact same F6 membership, role, and ethical-wall checks as the web app; denied resources return uniform non-leaking denials.
- **Non-cookie client boundary:** the add-in never receives a database credential, never accesses SeaweedFS directly without authenticated backend flows, and never uses cookies for `/api/*` authentication.

## In scope

1. **Workspace package & static bundle (`word-add-in/`):**
   - Add `word-add-in` to `pnpm-workspace.yaml` as an ESM (`"type": "module"`) package using React 19, TypeScript 6.x, Zod 4.x, Office.js (`@types/office-js` pinned ≥7 days old), and Webpack 5 (pinned ≥7 days old) producing a static bundle compatible with Caddy's `/srv/word-add-in` mount and CSP from F20 (`LEXON_ADDIN_HOST`).
   - Enforce ESLint boundary rules: `word-add-in/` may import only `@lexon/contracts` (`shared/`); importing `backend/`, `frontend/`, `pg`, or `drizzle-orm` fails lint.
   - Ship a valid, parameterized Office Add-in XML manifest (`manifest.xml` template + validation test) defining the task pane entry point, ribbon button, and Office Dialog API callback page.
   - Configure narrow backend CORS on `/api/*` exclusively for the configured `LEXON_ADDIN_HOST` origin (never wildcard, never widening the main frontend's same-origin model).

2. **Bearer login via Office Dialog API (web-to-add-in sign-in handoff):**
   - Implement the Office Dialog API sign-in flow: the task pane opens the Lexon web handoff page via `Office.context.ui.displayDialogAsync`.
   - The web app authenticates the user (including 2FA and organization selection if needed) and mints a **single-use, short-TTL encrypted/hashed handoff ticket** bound to the verified user, active organization, and session.
   - The dialog sends the ticket to the task pane via `Office.context.ui.messageParent` with strict origin validation; the task pane exchanges the ticket via a backend endpoint for a **short-lived Better Auth Bearer token** (using the mounted Better Auth `bearer()` plugin) plus session-bound refresh.
   - Store the Bearer token only in memory or add-in storage (never cookies, never logs, never URL query strings after exchange). Provide explicit Sign out (revoking the Bearer session server-side) and Organization switcher (for multi-org users).

3. **Word chat powered by the single AI Run Engine (`word_chat`):**
   - Register a `word_chat` **run profile**, **Word document context provider** (nonce-fenced selection and bounded active-document context with strict token/byte caps and injection fencing), and **Word client tool provider** through the existing §4.7 engine extension points — zero feature-specific branches in the core engine.
   - Stream responses over fetch-based SSE carrying `Authorization: Bearer <token>` with `Last-Event-ID` replay, cancellation, Deep thinking toggle, conversation history/new-chat switching, F10 Quick Actions (including `surface: word`), and F21 Skills inheritance.
   - Preserve the byte-exact 16,384-token inactive real-eval envelope whenever `word_chat` is inactive.

4. **Attributed OOXML suggestions (`EditorPort` + `insertOoxml`):**
   - Behind explicit F5-style user approval (showing target scope, summary of proposed edits, and Approve/Reject controls), the backend uses F14's worker-thread-isolated `EigenpalEditorPort` (`editor-api`) to generate a bounded OOXML fragment containing native `w:ins` / `w:del` tracked changes (and optional comments) attributed strictly server-side as **`"Lexon AI (on behalf of <verified user name>)"`**.
   - The task pane inserts the verified OOXML fragment into the target range via `Word.run` and `range.insertOoxml(..., Word.InsertLocation.replace)` through an internal `OfficeHostPort` abstraction.
   - **Documented fallback (LEX-ARC-001 §8):** when the Office host reports lack of OOXML insertion capability or an insertion compatibility failure, fall back transparently to Office.js tracked changes plus a comment `"Suggested by Lexon AI"`, clearly informing the user in UI copy and recording the exact method (`ooxml_attributed` vs `office_js_fallback`) in the content-free audit log.
   - **Spike S1 (Word add-in interop portion):** verify server-generated attributed OOXML validity (native `w:ins`/`w:del` + author `"Lexon AI (on behalf of <user>)"`, zero network egress from `editor-api`, bounded size/latency) and Office.js `insertOoxml` + fallback execution via the `OfficeHostPort` harness before product implementation.

5. **Version compatibility & hermetic CI testing:**
   - Versioned contracts in `shared/src/word-addin.ts` with `X-Lexon-Addin-Version` request header and explicit compatibility/upgrade-banner handling (the add-in is released separately from web and can lag behind).
   - Abstract all Office.js host calls behind `OfficeHostPort` in `word-add-in/` so unit tests, Playwright real-browser E2E (running the built Webpack bundle against a deterministic mock Word host and live Lexon backend), WCAG 2.2 AA axe checks, and Linux visual captures run hermetically in CI without requiring desktop Microsoft Word.

6. **Enterprise invariants (F17 & F18):**
   - Every Word chat model call records F17 usage metering and quota admission; handoff ticket issuance/exchange, Bearer sign-out, and attributed OOXML suggestion generation/application emit content-free F17 audit events (IDs, counts, method, hashes only — zero K1 document text or redline snippets).
   - F18 retention, deletion convergence, and Legal Hold cover Word chat threads, handoff tickets, and Bearer sessions with zero orphans.

## Out of scope

- Contract Playbooks inside Word (**F15**, deferred).
- External MCP connectors inside Word (**F16**, deferred).
- Subagent delegation inside Word chat (explicitly out of v1 scope per F12).
- AppSource store submission packaging/signing and commercial EigenPal Pro production license procurement (external P1/release gates; F19 ships the valid manifest template and buildable static bundle).
- Syncing arbitrary local Word files back to Lexon Matters/Library automatically without user upload.

## User flows

1. **Sign-in & org handoff:** User opens Lexon task pane in Word → sees signed-out LEX-DS-001 screen → clicks **Sign in with Lexon** → Office Dialog opens Lexon web login → user authenticates (with 2FA if enabled) and confirms org → dialog posts single-use ticket to task pane → task pane exchanges ticket for Bearer token and enters Word chat. Expired, replayed, or cross-origin tickets fail closed with a clear retry prompt.
2. **Selection & document chat:** User selects a clause in Word → task pane shows bounded selection pill (character/paragraph summary, never raw text in telemetry) → user asks a question or picks a Word Quick Action → backend runs `word_chat` with nonce-fenced context and streams answer over Bearer SSE.
3. **Attributed OOXML redline suggestion:** Assistant proposes a clause revision → approval card appears above the task pane composer → user clicks **Apply to document** → backend worker thread builds attributed OOXML (`"Lexon AI (on behalf of <user>)"`) → task pane inserts it at the target range via `insertOoxml` → confirmation state shows exact attribution method (or fallback notice if Office.js fallback was used). Rejecting the card makes zero document changes.
4. **Session expiry / org revocation / version skew:** If the user's session is revoked or org membership removed, the next request returns 401/403 and the task pane clears the in-memory/stored Bearer token and returns cleanly to the signed-out screen. If `X-Lexon-Addin-Version` is below the minimum supported version, a clear non-crashing upgrade banner appears.

## Data and contracts

- **Shared contracts (`shared/src/word-addin.ts`):** versioned Zod schemas for handoff ticket issuance/exchange, Bearer refresh/revoke responses, Word document/selection context payload (bounded), `word_chat` run input, attributed OOXML suggestion request/response (bounded), client version compatibility header/status, and Word Quick Action surface metadata.
- **Database migrations:** strictly inside the F19-owned block **`0200–0219`** (coordination: F13 owns `0180–0199`, F14 used `0160–0173`). Any new tables (e.g., hashed one-time handoff tickets, Word chat metadata if needed) use `app` schema, org-composite keys, forced RLS with fail-closed `NULLIF(current_setting(...))` predicates, and narrow `lexon_app` grants.
- **Prototype revision:** **`r32`** (narrow task-pane width ~320–360px + wider docked pane ~480px, light & dark, covering signed-out, signing-in/error, chat with selection context, approval/redline card, applied confirmation/fallback, history/org switcher, and version-upgrade banner).

## Non-functional requirements

- **Security:** single-use atomic handoff ticket consumption with short TTL (≤120s); strict origin validation on `messageParent` and backend CORS (`LEXON_ADDIN_HOST` only); no Bearer tokens in URLs, cookies, logs, or traces; untrusted Word document/selection text always nonce-fenced against prompt injection.
- **Tenancy & privacy (K1/K2/K3):** zero K1 Word document text, selection text, proposed redline text, or prompts in logs, traces, metrics, audit metadata, errors, or committed eval/test artifacts.
- **Performance:** `editor-api` OOXML generation runs strictly inside F14's isolated worker-thread pool (never blocking the Backend API SSE event loop); static Webpack bundle size stays lean and meets Caddy CSP (`script-src 'self' https://appsforoffice.microsoft.com`, zero inline eval).
- **Accessibility:** WCAG 2.2 AA across narrow task-pane widths (320–360px) and dark/light themes, keyboard-navigable composer/approval cards/dialogs, axe zero violations.

## Research first

Before brainstorming and again before each implementation task, read the official documentation at the exact pinned versions:
- Microsoft Office Add-ins (Word JavaScript API, Dialog API `displayDialogAsync` / `messageParent`, `range.insertOoxml`, manifest XML): https://learn.microsoft.com/en-us/office/dev/add-ins/word/
- Better Auth Bearer plugin (exact installed `1.7.14`): https://www.better-auth.com/docs/plugins/bearer
- Webpack 5 static bundling & CSP compliance (exact pinned `5.113.0`): https://webpack.js.org/configuration/
- Existing F14 `EigenpalEditorPort` worker-thread adapter (`backend/src/modules/editor/editor-port.ts`, `docs/references/F14-s1-spike/README.md`) and F20 Caddy `LEXON_ADDIN_HOST` CSP (`infra/Caddyfile.prod`).

## Skills to use

- `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `better-auth-best-practices`, `better-auth-security-best-practices`, `ai-sdk`, `assistant-ui`, `playwright-cli`, `vitest`, `impeccable`.

## Acceptance criteria

- [ ] **STOP (a):** Word add-in S1 interop spike (server-generated attributed OOXML fragment with native `w:ins`/`w:del` + `"Lexon AI (on behalf of <user>)"`, zero egress, `OfficeHostPort` `insertOoxml` + fallback harness, Webpack bundle build under F20 CSP) + design spec + TDD plan approved before product implementation.
- [ ] **STOP (b):** Prototype **r32** (task-pane widths, light & dark, all key states) visually adjudicated and approved before product UI implementation.
- [ ] **STOP (c):** Backend handoff ticket & Bearer auth, narrow `LEXON_ADDIN_HOST` CORS, `word_chat` run profile/context/tool providers (zero core engine branches, byte-exact 16,384 inactive envelope), attributed OOXML endpoint reusing F14 worker pool, F17 usage/quota/audit, F18 zero-orphan deletion convergence + Legal Hold, negative cross-tenant/revoked/replayed-ticket/cross-origin tests, and prompt-injection evals in `evals/` all green on exact-head CI.
- [ ] **STOP (d):** Built Webpack `word-add-in/` bundle verified end-to-end in real Linux Chromium Playwright against live backend + mock `OfficeHostPort` (sign-in handoff → selection chat → Quick Action → attributed OOXML approval & insertion → fallback path → sign-out/revocation), WCAG 2.2 AA axe zero violations, and Linux visual captures pixel-adjudicated before baseline promotion.
- [ ] **STOP (e):** Baselines promoted via governance script, `0 behind origin/main`, migrations strictly in `0200–0219`, final exact-head CI matrix green, and merge authorized.

## References

- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` §2, §4, §7, §9 (P1, P2), §10
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` §3.2, §3.4, §3.5, §4.4, §4.7, §8, §10 (S1)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md` (LEX-DS-001 tokens, narrow task-pane adaptation, §6 Accessibility)
- `docs/briefs/F14-docx-editor.md`, `docs/briefs/F20-production-operations.md`

## Open questions

1. **Handoff ticket TTL & storage:** Confirm exact TTL (recommended: 60–120 seconds, single-use atomic consumption in Postgres or Valkey) and whether Bearer refresh uses sliding session expiry or explicit re-auth after inactivity.
2. **Maximum Word context window payload:** Confirm the exact character/token cap for full-document vs selection-only context sent from the add-in to `word_chat` so large contracts stay bounded and fast.
3. **Host fallback UX copy & toggle:** Confirm whether users can manually choose the Office.js fallback mode in add-in settings or if fallback triggers automatically only on host capability/insertion failure.
