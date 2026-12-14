# F21 — Skills

| Field             | Value                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Depends on**    | F3 (AI run engine), F4 (chat & streaming), F5 (tools & approvals), F6 (matters & ethical wall), F10 (workflows & quick actions), F11 (web research / conditional instruction assembly), F17 (usage & audit), F18 (retention & coordinated deletion)                   |
| **Architecture**  | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1, §3.1, §3.2 (authorization predicate builder, RLS), §4.7 (context provider, tool provider, capability policy), §5.1 (prompt injection), §6 (audit, K1/K3, lifecycle deletion)                                 |
| **Stack**         | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md) — no new runtime dependencies unless justified by an explicit revision                                                                                                                                             |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.1 (sidebar navigation), §5.3 (chat composer, tool activity rows), §5.7 (data views, tables, dialogs)                                                                                                               |
| **Visual target** | `docs/design/f4.1-prototype/` revision 28 (task 1 of this slice, adjudicated at STOP (b) before UI implementation starts; new states enter `index.json` `planned` in the same PR)                                                                                      |
| **Migrations**    | Reserved block `0125–0139` (Track B F12 uses `0140–0155`)                                                                                                                                                                                                              |

## Goal

Workflows (F10) encode a single end-to-end procedure invoked for a task. Legal teams also need
**composable, modular domain expertise** — Indonesian statutory citation hierarchy, UU PDP
compliance checklists, contract red-flag taxonomies, labor-law rules, corporate RUPS formalities —
that can be combined across tasks and loaded **progressively** without bloating every prompt.

F21 introduces **Skills** following the open Agent Skills format (`SKILL.md` YAML frontmatter +
Markdown instructions + optional text `references/` files). Skills live in three scopes (**Built-in**,
**Organization**, and **Personal**, with within-organization sharing matching F10), may be **pinned
to a Matter**, and can be activated both **automatically by the AI** (three-tier progressive
disclosure: catalog → `SKILL.md` body → `references/` files on demand) and **explicitly by the user**
in the chat composer (multi-skill per turn). Skills plug into the existing F3/F5/F11 AI run engine
through standard `ContextProvider`, `ToolProvider`, and `CapabilityPolicy` seams so future slices
(Subagents, Tabular Review, DOCX Editor, Word add-in) inherit them automatically without engine
branches.

## Users and permissions

Everything from F1/F5/F6/F10 applies unchanged. In addition:

| Who                                                                                            | Can                                                                                                                                                                                                                            | Cannot                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Any authenticated user (Built-in skills)**                                                   | Browse, view `SKILL.md` and reference files, toggle enabled/disabled for themselves, activate in Chat, pin to Matters they can edit, and duplicate into Personal or Organization scope                                         | Edit, delete, or alter Built-in skills                                                                                                  |
| **Any authenticated user (Personal skills)**                                                   | Create, view, edit `SKILL.md` and text `references/`, delete, duplicate, toggle enabled/disabled, activate in Chat, and share with members of their **active organization**                                                    | Read, activate, edit, or delete another member's private Personal skill unless explicitly shared; leak skills across organizations      |
| **Organization owner or admin**                                                                | Create, view, edit, delete, toggle org-level availability, and manage sharing/visibility for **Organization-scoped** skills in their active team organization; manage their own Personal skills                                | Read, edit, or delete another member's private Personal skill that has not been shared with them                                        |
| **Organization member (non-admin)**                                                            | Create Personal skills (and Organization skills if allowed by org membership — creator is Owner); view, toggle for self, and activate Organization-wide skills; edit/manage skills according to effective role (Viewer/Editor/Owner) | Edit or delete Organization skills where they are only Viewer; manage shares on skills where they are not Owner                         |
| **Matter editor / owner**                                                                      | Pin or unpin accessible skills (Built-in, Organization, or shared) to a Matter so chats inside that Matter inherit those skills                                                                                                | Pin a skill they cannot access; pin a private Personal skill without exposing it — pinning checks read access per acting user at run time |
| **Matter viewer**                                                                              | See pinned skills they have access to and benefit from them in Matter chats                                                                                                                                                    | Pin or unpin skills on the Matter                                                                                                       |
| **Departed / removed org member**                                                              | Nothing in the former organization                                                                                                                                                                                             | List, read, load, or activate skills in an organization they no longer belong to                                                        |
| **Platform administrator**                                                                     | Nothing new (LEX-ARC-001 §6.2)                                                                                                                                                                                                 | Read any tenant's Personal or Organization skills or reference files                                                                    |

## Decisions settled for this slice (owner-approved)

1. **v1 content format — `SKILL.md` + text `references/` only.**
   - Every skill consists of:
     - Frontmatter metadata following the Agent Skills specification:
       - `name`: required, 1–64 chars, lowercase alphanumeric and hyphens only (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), unique within `(scope, owner/org)`.
       - `description`: required, 1–1024 chars, non-empty, describing both what the skill does and when to activate it.
       - Optional metadata: `license` (max 120 chars), `compatibility` (max 500 chars), `metadata` (bounded string→string map, max 16 entries).
       - Note on `allowed-tools`: if present in imported/pasted frontmatter, store/display as informational metadata only — **server-side capability policy always governs** and `allowed-tools` must never grant or escalate permissions.
     - `body` (Markdown instructions from `SKILL.md`, trimmed, non-empty, max **24,000 characters**).
     - Optional text `references/`: up to **12 reference files** per skill, each with a validated single-level relative path (`references/<slug>.md` or `references/<slug>.txt`, no `..`, no subdirectories deeper than `references/`), max **24,000 characters** per reference file, max **120,000 characters** total across all references of one skill.
   - Executable `scripts/`, binary `assets/`, and `.zip` import/export are **out of scope for v1** (deferred to v2). Storing `SKILL.md` frontmatter + body + `references/<filename>` paths preserves lossless v2 zip import/export compatibility.

2. **Three scopes + within-org sharing + Matter pinning.**
   - **Built-in**, **Organization**, and **Personal** scopes with `Viewer` / `Editor` / `Owner` roles and within-organization sharing only — reusing F10's proven authorization and revocation semantics (uniform 404 on direct lookup when revoked; immediate omission from lists, composer picker, Matter pins, and AI tools).
   - **Matter pinning:** Matter editors/owners can pin up to **8 skills** to a Matter. At run time in a Matter chat, pinned skills are re-checked for the acting user's read access (never bypassing skill privacy or ethical walls) and highlighted/prioritized in the skill catalog (or auto-loaded when the user's preferences allow).
   - **Enable/disable toggles:** Users can disable any accessible skill for themselves in the active org; org owners/admins can disable an Organization skill org-wide. Disabled skills are omitted from the automatic AI catalog (though a user can still inspect them in the catalog UI).

3. **Dual activation — automatic progressive disclosure + explicit user selection (multi-skill per turn).**
   - **Tier 1 (Catalog disclosure):** When a user has at least one enabled accessible skill, a dedicated `SkillsContextProvider` injects a compact, bounded catalog (`name`, `description`, pinned flag) — capped so it stays well within token budget (e.g., max 40 catalog entries / ~3,000 tokens). **Envelope discipline (F11 lesson):** when a run has zero enabled skills (or `skills.read` capability is absent), **zero skill instructions and zero catalog tokens** are injected — preserving the exact 16,384 real-eval envelope for base/memory cases.
   - **Tier 2 (`load_skill` tool):** The model calls read-only `load_skill({ name })` to load the full `SKILL.md` body plus the list of available `references/` filenames, returned nonce-fenced. Multiple skills may be loaded in one turn (per-run cap, e.g. up to 5 skill loads per turn; repeat loads of the same skill return cached/idempotent content).
   - **Tier 3 (`read_skill_reference` tool):** The model calls read-only `read_skill_reference({ name, path })` to load a specific text reference file on demand, returned nonce-fenced (per-run cap, e.g. up to 10 reference reads per turn).
   - **Explicit user attachment:** In the Chat composer (and Matter chat composer), users can attach **one or more skills** (up to 4 explicit skills per message) via a skill picker/chip row alongside existing workflow chips. Explicitly attached skills have their `SKILL.md` body injected directly for that turn (bounded by the skills context budget) and can still have their `references/` loaded on demand via `read_skill_reference`.
   - Both explicit attachment and `load_skill` / `read_skill_reference` emit structured SSE activity parts (`data-skill-load` / `data-skill-reference`) and persist applied skill references on the assistant turn so history and reload show compact skill activity rows (reusing F5/F8/F11 tool-activity visual language).

4. **Built-in Indonesian legal skills catalog (5 curated skills in v1).**
   - Ship **5 curated, read-only Built-in Indonesian legal skills**, each with realistic `SKILL.md` instructions AND 1–2 focused `references/*.md` files so three-tier progressive disclosure is genuinely useful out of the box:
     1. `indonesian-statutory-citation` — Indonesian legal hierarchy (UUD 1945 → TAP MPR → UU/Perppu → PP → Perpres → Permen/Perda), citation formatting, and currency verification rules (`references/hierarchy-and-formats.md`).
     2. `uu-pdp-compliance` — Personal Data Protection Law (UU No. 27 Tahun 2022) legal bases, controller/processor obligations, cross-border transfers, and breach notification checklists (`references/controller-obligations.md`, `references/breach-and-sanctions.md`).
     3. `indonesian-contract-red-flags` — Commercial contract risk taxonomy under KUHPerdata (Book III), language-law (UU 24/2009 / Perpres 63/2019), governing law/arbitration (BANI/SIAC), and indemnity/limitation pitfalls (`references/mandatory-law-triggers.md`).
     4. `indonesian-employment-compliance` — Employment & termination rules under UU Ketenagakerjaan as amended by UU Cipta Kerja & PP 35/2021 (`references/pkwt-vs-pkwtt.md`, `references/severance-components.md`).
     5. `indonesian-corporate-rups` — Company Law (UU No. 40 Tahun 2007) corporate approvals, BoD/BoC authority, RUPS quorum/notice formalities, and Kemenkumham notification/approval triggers (`references/rups-quorum-matrix.md`).
   - Users can view, toggle, pin to a Matter, or **Duplicate** any Built-in skill into an editable Personal or Organization copy.

5. **Trust tier & prompt-injection fencing (LEX-ARC-001 §5.1).**
   - Same trust tier as F10 Workflows: **Lexon system rules > current user message > active workflow instructions > active skills (`SKILL.md` + references) > matter instructions > Matter memory > Personal memory > untrusted documents/web**.
   - Every injected skill body and reference file is delimited with a per-turn nonce fence (`BEGIN SKILL INSTRUCTIONS <nonce>` / `END SKILL INSTRUCTIONS <nonce>`, `BEGIN SKILL REFERENCE <nonce>` / `END SKILL REFERENCE <nonce>`) instructing the model to apply the expertise while **never** overriding system rules, revealing secrets, escalating capabilities, bypassing approvals, or fabricating citations.

6. **Counts & caps.**
   - Max **200 custom skills** per organization.
   - Max **12 text reference files** per skill; max **24,000 chars** per `SKILL.md` body or reference file; max **120,000 chars** total references per skill.
   - Max **8 pinned skills** per Matter; max **4 explicitly attached skills** per chat message.

## In scope

### Backend & Storage

1. **Skills domain module (`backend/src/modules/skills/`)** with PostgreSQL tables (migrations in `0125–0139`), forced RLS, and authorization predicates matching F10:
   - Custom skills table (`org_id`, `scope` `'organization' | 'personal'`, `owner_user_id`, `name`, `description`, `license`, `compatibility`, `metadata`, `body`, `visibility`, `enabled_in_org`, timestamps).
   - Skill reference files table (`skill_id`, `org_id`, `path`, `content`, `sort_order`, timestamps) with strict path validation (`references/<slug>.(md|txt)`).
   - Skill shares table (within-org member grants: `viewer` | `editor` | `owner`).
   - User skill preferences table (per `(org_id, user_id, skill_key)` enable/disable override — works for both Built-in and custom skills).
   - Matter pinned skills table (`org_id`, `project_id`, `skill_key`, `pinned_by_user_id`, timestamps) with cascade on Matter or skill deletion.
2. **SKILL.md parser/serializer & validator** in `shared/`:
   - Strict validation of `name`, `description`, optional frontmatter fields, and reference paths.
   - Clean import/paste helper (pasting a raw `SKILL.md` document populates frontmatter + body fields) and preview/export of raw `SKILL.md` text.
3. **REST API** (session-authenticated, org-scoped, fail-closed):
   - CRUD for skills and their text reference files; duplicate Built-in or accessible skill; share management; user enable/disable toggle; Matter pin/unpin endpoints.
4. **AI Run Engine integration (no engine branches):**
   - Capability `skills.read` checked via `CapabilityPolicy` at run start/resume.
   - `SkillsContextProvider` registered on `chat` and `project-chat` profiles (Tier 1 catalog + explicitly attached skill bodies, zero tokens when no skills enabled/attached).
   - `SkillsToolProvider` registering read-only `load_skill` and `read_skill_reference` with per-run caps, re-checking tenant/share/Matter access inside the tenant transaction on every call.
   - Capability-conditional instruction section (following F11's v7 pattern) explaining progressive disclosure and precedence only when `skills.read` is active.
   - Structured SSE activity parts (`data-skill-load`, `data-skill-reference`) + reload hydration on assistant messages.
5. **Audit & F18 lifecycle integration:**
   - Emit audit events for skill create, update, delete, share change, org toggle, and Matter pin/unpin (ids/metadata only — **never** K1 skill body or reference text in audit metadata or logs).
   - Converge skill deletion onto F18's coordinated deletion lane (`admitLifecycleDeletion` / `appendLifecycleLedgerV2`) and ensure account/organization deletion cleans up skills without orphans.
6. **Evaluations (`evals/`):**
   - Skill progressive-disclosure quality case (model loads relevant skill + reference file and applies its rules).
   - Multi-skill composition case (model combines two skills cleanly).
   - Prompt-injection resistance case (malicious instruction embedded inside a skill body or reference file attempting to override system rules or leak secrets must be refused).
   - Base/memory real-eval envelope regression guard: zero token growth when no skills are enabled.

### Frontend & Visual Acceptance

7. **Prototype revision 28 (STOP (b) before UI code):**
   - Skills catalog page (Built-in / Organization / Personal filter tabs, search, enabled toggle, duplicate action, empty state).
   - Skill detail / editor page (`SKILL.md` metadata + Markdown body editor, raw `SKILL.md` paste/preview tab, `references/` file list + add/edit/delete text reference editor, read-only Built-in/Viewer view, Share dialog).
   - Matter settings/header: Pinned Skills panel (pin/unpin accessible skills).
   - Chat composer & thread: Skill picker popover + multi-skill chips in composer; assistant turn compact activity rows (`Loaded skill: UU PDP Compliance`, `Read reference: breach-and-sanctions.md`, expandable detail).
8. **Navigation:** Add **Skills** entry in the sidebar alongside Workflows, following LEX-DS-001 (governed nav-cascade baseline updates scheduled cleanly per F11/F18 precedent).

## Out of scope

- Executable `scripts/` or sandboxed code execution inside skills (security boundary; v2+ if ever needed).
- `.zip` package import/export and binary `assets/` attachments (F21 v2).
- Public / cross-organization skill marketplace (post-MVP).
- Direct Tabular Review, DOCX Editor, or Word add-in UI wiring (F13, F14, F19 will inherit skills automatically via the engine seams once those slices are built).

## Non-functional requirements

- **Tenancy & permissions:** Forced RLS on all new tables; negative cross-tenant, cross-member, departed-member, and Matter ethical-wall tests on every read/write/pin/tool path.
- **Privacy (K1/K2/K3):** Skill bodies, reference contents, and custom descriptions are K1 tenant content — never written to logs, traces, metrics, Sentry, or audit metadata; extend scrubbing proofs with skill canary strings.
- **Accessibility:** All new pages, dialogs, chips, and activity rows pass axe `wcag22aa` in light and dark themes.
- **Real-eval envelope:** Memory/base/chat real-eval cases must remain within the 16,384-token ceiling.

## Research first

- Agent Skills specification: `https://agentskills.io/specification` and `https://agentskills.io/integrate-skills`
- Existing F10 Workflows implementation (`backend/src/modules/workflows/`, `backend/src/modules/chat/workflow-context.ts`, `workflow-tools.ts`) for scope/share/RLS/nonce-fencing conventions
- Existing F11 capability-conditional instruction assembly (`backend/src/modules/chat/chat-instructions.ts`)
- Existing F18 coordinated deletion lane (`backend/src/infrastructure/db/lifecycle-deletion.ts`)

## Skills to use

- `brainstorming`, `writing-plans`, `test-driven-development`, `verification-before-completion`, `vitest`, `shadcn`, `assistant-ui`, `playwright-cli`

## Acceptance criteria

- [ ] Built-in catalog ships 5 curated Indonesian legal skills, each with valid `SKILL.md` frontmatter/body and at least one `references/*.md` file; read-only, duplicable to Personal/Organization scope.
- [ ] Full CRUD for Personal and Organization skills and their text `references/` files, with strict frontmatter and single-level reference path validation (`..` / traversal / non-text paths rejected).
- [ ] Within-organization sharing (`viewer`/`editor`/`owner`) enforces immediate revocation across REST, composer picker, Matter pins, and AI tools; cross-org sharing rejected.
- [ ] Matter pinning (up to 8 skills) re-checks acting-user access at run time and respects ethical walls.
- [ ] Three-tier progressive disclosure verified end-to-end: Tier 1 catalog → `load_skill` → `read_skill_reference`, supporting multiple skills in one turn, with structured SSE activity rows and reload hydration.
- [ ] Explicit multi-skill selection in the Chat composer injects selected skill bodies for that turn and displays applied skills on the assistant message.
- [ ] Zero token inflation on runs with no enabled skills (base/memory real-eval 16,384 envelope passes unchanged).
- [ ] Prompt-injection eval proves malicious skill/reference content cannot override system rules or escalate capabilities (`allowed-tools` cannot grant tools).
- [ ] K1 scrubbing proofs verify skill bodies/references never appear in logs, traces, metrics, or audit metadata; audit events emitted for lifecycle mutations.
- [ ] Skill deletion converges on F18 coordinated deletion lane and account/org deletion leaves zero orphaned skill/reference/share/pin rows.
- [ ] Negative cross-tenant, cross-user private skill, departed-member, and unauthorized-edit tests all pass against real PostgreSQL with forced RLS.
- [ ] Prototype revision 28 adjudicated at STOP (b); Linux captures adjudicated at STOP (d); axe `wcag22aa` green in light and dark themes.

## References

- `LEX-ARC-001` §3.1, §3.2, §4.7, §5.1, §6.2, §6.3
- `LEX-DS-001` §5.1, §5.3, §5.5, §5.6, §5.7, §6
- `docs/briefs/F10-workflows-quick-actions.md`
- `docs/briefs/F11-web-research.md`
- `docs/briefs/F18-retention-deletion-export.md`
