# F9 — Memory: clean-room reference research

Reference: `open-legal-products/mike` @ `1f7ae19fd1643fd350d564bbdbbe5801611d0765` (`/tmp/mike-ref-f72/docs/memory.md`).
Date: 2026-12-10.

## Reference behavior summary

1. **Two scopes:**
   - **App (user) memory:** one private Markdown file (`memory.md`) per user per workspace (Personal + one per organization membership). Organization owners/admins cannot read a member's memory. Tied to organization membership lifecycle — leaving/removal/org deletion clears it.
   - **Project memory:** one shared Markdown file per project. Viewers read, editors edit, owners/access managers toggle enable/disable.
2. **Audience & privacy isolation (critical):**
   - A conversation reads and learns only the memory of the workspace it belongs to — zero cross-organization bleed.
   - Shared-audience conversations (org projects or shared chats) **never** receive a participant's private user memory, and never write to private user memory.
   - Precedence: current conversation > project instructions > project memory > personal memory.
   - Memory is fenced as **delimited, untrusted data** in prompt context — can never grant permissions, change policy, or trigger tools by itself.
3. **Learning mechanism in reference vs Lexon divergence:**
   - **Reference (`mike`):** silent background curator runs 5 minutes after chat goes quiet, automatically replacing `memory.md` without user approval.
   - **Lexon (`LEX-ARC-001` §3.1, §4.7, `docs/briefs/README.md`):** explicitly specifies **"creation (explicit, and AI-proposed with approval), scope, editing, deletion, and injection into AI context"**.
   - **Clean-room decision (per `LEX-ARC-001`):** Lexon does **not** use a silent background curator that overwrites memory without consent. Instead, Lexon uses:
     - **Discrete, individually editable/deletable memory items** (so proposals, edits, provenance, and audit events are crystal-clear and never overwrite unrelated human-authored facts), plus a per-scope enable/disable toggle.
     - **AI-proposed memory via an F5 approval-gated write tool** (`propose_memory`) that pauses on the existing approval panel above the composer — the lawyer sees exact scope + content (or before/after diff on update) and clicks **Approve** or **Reject** (24h expiry, server re-checks permissions/ethical wall/enabled state inside the transaction before writing).
4. **Safety & size limits:**
   - Hard size limits per item and total injected memory budget (e.g., 500 chars per item, max 100 items per scope, 8 KiB / ~2,000 tokens injected budget per scope) so memory never crowds out conversation or retrieved documents.
   - Reject control characters / executable HTML; normalize line endings; never log K1 memory text in logs, traces, errors, or audit metadata.
   - Prompt-injection resistance: untrusted document chunks / tool outputs cannot bypass approval or smuggle instructions via memory.
5. **UI surfaces (aligned with `LEX-DS-001` §5.2 & §5.3):**
   - **Settings → Memory** (`?settings=memory` in the existing `sidebar-13` Settings dialog): toggle personal memory for active organization, list/search/add/edit/delete personal memory items, clear all personal memory (destructive confirmation).
   - **Matter page → Memory panel/card** (alongside Instructions / Documents): toggle matter memory (owner/editor), list/add/edit/delete matter memory items (owner/editor; read-only for viewers).
   - **Chat approval panel (F5):** displays `propose_memory` approval card with target scope (`Personal memory` or `Matter memory — <name>`), action (`Add` / `Update`), proposed text (with diff if updating), and Approve / Reject actions.
