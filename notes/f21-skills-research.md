# F21 — Skills research notes

Date: 2026-12-14
Sources:
- Open Agent Skills specification: `https://agentskills.io/specification` and `https://agentskills.io/integrate-skills` (fetched 2026-12-14).
- Lexon existing architecture: `docs/specs/LEXON-02-SYSTEM-ARCHITECTURE.md` (§4.7 AI Run Engine), `docs/briefs/F10-workflows-quick-actions.md`, `backend/src/modules/workflows/`, and F11 capability-conditional instruction assembly.

## Key findings from Agent Skills specification

1. **Skill unit:** a directory/package centered on `SKILL.md` (YAML frontmatter + Markdown body) plus optional supporting files (`references/`, `assets/`, `scripts/`).
   - Owner ruling for Lexon v1: **`SKILL.md` + text `references/` only** (no executable `scripts/`; zip import/export and binary attachments deferred to v2).
2. **Frontmatter contract (`SKILL.md`):**
   - `name` (required): 1–64 chars, lowercase alphanumeric + hyphens, no leading/trailing/consecutive hyphens.
   - `description` (required): 1–1024 chars, describes both *what* the skill does and *when* to activate it (trigger keywords).
   - Optional: `license`, `compatibility` (max 500 chars), `metadata` (string→string map), `allowed-tools` (experimental — in Lexon, server-side capability policy always wins; `allowed-tools` must never escalate permissions).
3. **Progressive disclosure (three tiers):**
   - Tier 1 (**Catalog**): `name` + `description` (~50–100 tokens per skill) disclosed to the model at run start.
   - Tier 2 (**Instructions**): full `SKILL.md` body (<5,000 tokens recommended, <500 lines) loaded on demand via tool call (or injected when explicitly pinned/selected).
   - Tier 3 (**References**): individual text reference files (`references/*.md` / `.txt`) loaded on demand when the skill instructions point to them; keep references one level deep.
4. **Cloud-hosted adaptation:** Lexon is a multi-tenant web app, not a local CLI. Skills live in PostgreSQL with strict tenant RLS (never local filesystem scans), while preserving `SKILL.md` frontmatter + `references/` path semantics so v2 zip import/export is lossless.

## Distinction from F10 Workflows

- **Workflow (F10):** a single end-to-end procedure invoked for a task ("Run Contract Risk Review" via `/` or Quick Action). Typically 1 active workflow per turn.
- **Skill (F21):** modular, composable domain expertise (e.g., Indonesian statutory citation rules, UU PDP compliance checklist, RUPS corporate formalities). Multiple skills can be active in the same run, loaded progressively via tool calls or pinned explicitly, and reusable across future surfaces (Chat, Project Chat, Workflows, Subagents, Tabular, DOCX, Word add-in) via the §4.7 engine seams (`ContextProvider` + `ToolProvider` + `CapabilityPolicy`).

## Trust & security boundaries

- Same trust tier as F10 Workflows: user/org-installed expertise below Lexon system rules and current user message, delimited with per-turn nonce fences; never overrides system rules, never escalates capabilities or bypasses approval panels, never injects K1 content into logs/telemetry.
- Strict tenant isolation (RLS + within-org sharing only, identical to F10) and F18 coordinated lifecycle deletion compatibility.
- Real-eval envelope note (lesson from F11): keep Tier 1 catalog injection bounded and capability-conditional (when a user/org has zero enabled skills, inject zero skill catalog tokens so base/memory eval envelopes stay untouched).
