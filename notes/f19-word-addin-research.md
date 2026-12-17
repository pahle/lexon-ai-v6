# F19 — Word Add-in Research Notes

Date: 2026-12-16
Sources:
- `docs/specs/LEXON-01-TECHNOLOGY-STACK.md` (§2, §4, §7, §9 P1/P2, §10)
- `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§3.2, §3.4, §3.5, §4.4, §4.7, §8, §10 S1)
- `docs/specs/LEXON-03-DESIGN-SYSTEM.md` (LEX-DS-001 tokens, light/dark, WCAG 2.2 AA)
- `docs/briefs/F14-docx-editor.md`, `docs/briefs/F20-production-operations.md`, `docs/briefs/F10-workflows-quick-actions.md`, `docs/briefs/F21-skills.md`
- Existing codebase on `main` (`37ba5e5e`):
  - Better Auth `bearer()` plugin already mounted in `backend/src/infrastructure/db/auth/auth-factory.ts:297`.
  - `EigenpalEditorPort` + worker-thread isolation already shipped in F14 (`backend/src/modules/editor/editor-port.ts`).
  - `LEXON_ADDIN_HOST` static host + strict Office CSP (`script-src 'self' https://appsforoffice.microsoft.com`, `frame-ancestors https://*.officeapps.live.com https://*.sharepoint.com 'self'`, `/srv/word-add-in`) already shipped in F20 (`infra/Caddyfile.prod`, `infra/compose.prod.yml`).
- npm registry metadata (2026-12-16, all >25 days old):
  - `@types/office-js@1.0.618` (published 2026-11-21)
  - `webpack@5.113.0` (published 2026-11-19)

## Key clean-room product behaviors & locked architectural decisions
1. **Workspace & delivery (`word-add-in/`):**
   - Separate pnpm workspace package `word-add-in/` built as a static bundle with **Office.js + React 19 + Webpack 5** (`"type": "module"` ESM, TypeScript 6.x, Zod 4.x), served by Caddy at `LEXON_ADDIN_HOST` (`/srv/word-add-in`).
   - `word-add-in/` may import only `@lexon/contracts` (`shared/`); ESLint forbids `backend/`, `frontend/`, `pg`, `drizzle-orm` imports.
   - Ships valid Office Add-in XML manifest template (`manifest.xml` parameterized for local dev & `LEXON_ADDIN_HOST`) with task pane entry point, ribbon button, and Office Dialog API callback page.
   - Narrow CORS on `/api/*` exclusively for the configured `LEXON_ADDIN_HOST` origin (never wildcard, never widening main frontend origin).
2. **Authentication (Bearer login via Office Dialog API):**
   - Session cookies are NOT relied on inside the Office webview.
   - Task pane opens Lexon web sign-in/handoff page via `Office.context.ui.displayDialogAsync`.
   - Web app authenticates user (including 2FA / organization selection if required), mints a **single-use, short-TTL encrypted handoff ticket** (stored hashed/encrypted, single-use atomic consumption, bound to user/session/org), posts it back to the task pane via `Office.context.ui.messageParent` (strict origin check), and the task pane exchanges the ticket with the backend for a **short-lived Better Auth Bearer token** + session-bound refresh.
   - Token lives in memory or add-in storage (never a cookie, never logged, never in URL query strings after exchange). Logout / org-removal / session revocation invalidates the Bearer session immediately.
3. **Word Chat & AI Run Engine integration (`word_chat`):**
   - Plugs into the single AI Run Engine (§4.7) strictly through a `word_chat` **run profile**, **Word document context provider** (nonce-fenced selection / document context with strict token/byte caps), and **Word client tool provider** — zero feature-specific branches in the core engine.
   - Supports live SSE streaming (via fetch-based SSE carrying `Authorization: Bearer <token>`, NOT EventSource cookies), conversation history/threads, Deep thinking, F10 Quick Actions (including `surface: word`), F21 Skills inheritance, F17 usage metering/quota admission/audit, and F18 retention/deletion convergence.
   - Byte-exact 16,384-token inactive real-eval envelope preserved when `word_chat` is inactive.
4. **Attributed OOXML suggestions (`EditorPort` + `insertOoxml`):**
   - AI suggestions in Word are **NOT** typed via Office.js track-changes mode directly (which would record the Word user as author).
   - Instead, behind F5-style explicit user approval, the backend uses F14's worker-thread-isolated `EigenpalEditorPort` (`editor-api`) to generate a bounded, attributed OOXML fragment containing native `w:ins` / `w:del` revisions authored as **`"Lexon AI (on behalf of <verified user name>)"`** (plus optional comments), returns it over an authenticated endpoint, and the task pane inserts it into the target Word range via `Word.run` + `range.insertOoxml(..., Word.InsertLocation.replace)`!
   - **Documented fallback (LEX-ARC-001 §8):** if Office host capabilities or S1 Word interop show `insertOoxml` cannot preserve revision attribution in a specific host/range, fall back transparently to Office.js track changes + comment `"Suggested by Lexon AI"`, and always emit a content-free F17 audit event recording the exact method used (`ooxml_attributed` vs `office_js_fallback`).
5. **Version compatibility & testing without Windows/Mac Word desktop in CI:**
   - Versioned API contracts in `shared/src/word-addin.ts` with explicit `X-Lexon-Addin-Version` header and compatibility window (add-in releases can lag behind web).
   - Deterministic `OfficeHostPort` adapter in `word-add-in/` so unit, Playwright browser E2E, WCAG 2.2 AA axe, and Linux visual captures run hermetically in CI against a realistic mock Word host, while real Office.js runtime adapter executes cleanly inside Microsoft Word desktop & Word on the web.
6. **Coordination with Track B (F13):**
   - F13 owns migrations `0180–0199` and prototype `r31`.
   - **F19 owns migrations `0200–0219`** and **prototype `r32`**.
