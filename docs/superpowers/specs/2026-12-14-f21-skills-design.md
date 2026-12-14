# F21 — Skills: design specification

Date: 2026-12-14. Slice brief: `docs/briefs/F21-skills.md` (binding). Owner product
decisions are settled; this spec fixes the technical design inside them.

## Research notes

| Source                                                                                                                   | Version/date read | Decision supported                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `https://agentskills.io/specification`                                                                                   | 2026-12-14        | `SKILL.md` frontmatter fields and constraints: `name` 1–64 chars, lowercase alphanumeric + hyphens, no leading/trailing/consecutive hyphens; `description` 1–1024; optional `license`, `compatibility` (≤500), `metadata` (string map), `allowed-tools` (experimental — **ignored** in v1, never grants tools). Progressive disclosure tiers: metadata ~100 tok → body <5,000 tok recommended → resources on demand. File references one level deep. |
| F10 implementation (`backend/src/modules/workflows/`, `chat/workflow-context.ts`, `workflow-tools.ts`, migration `0088`) | 2026-12-14        | Scope/shares/RLS conventions: tenant-keyed `(org_id,id)` primary keys, ENABLE+FORCE RLS, `viewer/editor/owner` share roles, uniform-404 revocation, nonce-fenced inner instructions fence (`randomBytes(16).hex`, collision-checked), frozen built-in constants in `@lexon/contracts`.                                                                                                                                                               |
| F11 implementation (`chat/chat-instructions.ts`, `chat-profiles.ts`)                                                     | 2026-12-14        | Capability-conditional instruction assembly: sections ship only when the run's effective capabilities include the capability (`webresearch.read` precedent); version identity invariant across variants; zero token cost when capability absent. Context budgets keyed per provider id in `CHAT_PROFILES`.                                                                                                                                           |
| F18 implementation (`infrastructure/db/lifecycle-deletion.ts`)                                                           | 2026-12-14        | Coordinated deletion lane: `admitLifecycleDeletion` / `appendLifecycleLedgerV2` — skill deletion converges here; account/org deletion must leave zero orphans.                                                                                                                                                                                                                                                                                       |
| LEX-ARC-001 §3.2/§4.7/§5.1/§6                                                                                            | 2026-12-14        | Authorization predicate builder + RLS, ContextProvider/ToolProvider/CapabilityPolicy seams, prompt-injection fencing, audit K1/K3.                                                                                                                                                                                                                                                                                                                   |

No new runtime dependencies: parser built on zod + a minimal YAML-frontmatter
parser implemented in `shared/` (frontmatter is a constrained subset: flat keys
plus a string-map `metadata`; full YAML is not required and a dependency is not
justified). TypeScript 6 / zod 4 workspace pins unchanged.

## S1. Concepts and identity

A **skill** is a named body of domain instructions in the Agent Skills format:
`SKILL.md` (YAML frontmatter + Markdown body) plus optional text files under
`references/`. Three scopes:

- **Built-in** — frozen catalog constants in `@lexon/contracts`
  (`BUILTIN_SKILLS`), read-only, ship with the product. Never occupy DB rows
  (F10 precedent). v1 ships exactly the 5 curated Indonesian legal skills (S9).
- **Organization** — DB rows, visible org-wide when `visibility='organization'`
  or shared per-member; manageable by org owner/admin.
- **Personal** — DB rows, private by default, shareable with members of the
  user's active organization only.

**Skill key** (binding per brief): a single text identifier —
`builtin:<slug>` for built-ins, `custom:<uuid>` for custom skills. Used by pins
and preferences. Custom-skill deletion removes dependent pins/preference rows
inside the coordinated deletion transaction (FKs cannot span the builtin/custom
union, so cascade is enforced in the lane, verified by orphan tests).

## S2. Data model (migrations 0125–0129, inside owned block 0125–0139)

All tables tenant-keyed, `ENABLE` + `FORCE` RLS, write policies enforcing
scope/visibility shape at the database layer (F10 precedent: even a service
bug cannot write invalid rows).

**0125 `app.skills`** — custom skills only:
`org_id uuid, id uuid default gen_random_uuid(), scope text ('organization'|'personal'), owner_user_id uuid, name text (agentskills shape: 1–64, `^[a-z0-9]+(-[a-z0-9]+)*$`), description text (1–1024), license text null, compatibility text null (≤500), metadata jsonb null (string map, ≤20 keys), body text (1–24,000 chars), visibility text ('private'|'organization'), enabled_in_org boolean default true, created_at/updated_at`.
Constraints mirror F10: `\r`-free, control-char-free, trimmed; personal rows
always `visibility='private'`; org rows valid only in team organizations (write
policy). Unique partial indexes: personal names unique per `(org_id, owner_user_id, name)`, organization names unique per `(org_id, name)` — name collision with a built-in slug rejected at the service layer (built-ins are code, not rows, so the DB cannot enforce this).
Org cap **200 custom skills** enforced in the write transaction with a
counting query inside the tenant transaction (same pattern as F10 caps).

**0126 `app.skill_references`** — text reference files:
`org_id, skill_id (FK → skills, cascade), path text, content text (1–24,000 chars), sort_order int, created_at/updated_at`, PRIMARY KEY `(org_id, skill_id, path)`.
Path shape enforced by CHECK: `^references/[a-z0-9]+(-[a-z0-9]+)*\.(md|txt)$` —
single level, no traversal, text formats only. Caps: ≤12 files per skill,
≤120,000 chars total content per skill — enforced in the write transaction.

**0127 `app.skill_shares`** + **`app.skill_user_preferences`**:
shares: `(org_id, skill_id, user_id, role ('viewer'|'editor'|'owner'), created_at, granted_by)` — within-org members only (write policy joins membership), exactly F10 semantics.
preferences: `(org_id, user_id, skill_key text, enabled boolean, updated_at)`,
PRIMARY KEY `(org_id, user_id, skill_key)` — works for both built-in and custom
keys; a row exists only when the user overrides the default (enabled).

**0128 `app.matter_pinned_skills`**:
`(org_id, project_id (FK → projects, cascade), skill_key text, pinned_by_user_id, created_at)`, PRIMARY KEY `(org_id, project_id, skill_key)`. Cap 8 per matter
in the write transaction. Matter deletion cascades by FK; custom-skill deletion
cleans rows in the lane.

**0129** — reserved for audit/lifecycle wiring adjustments if needed during
implementation; otherwise the block stays sparse (never allocate outside
0125–0139).

## S3. SKILL.md parser/validator in `shared/`

`shared/src/skills.ts`:

- zod schemas: `SkillFrontmatterSchema` (strict; `name`, `description`
  required with agentskills constraints; `license`/`compatibility`/`metadata`
  optional; **`allowed-tools` parsed but discarded** — v1 never honors it, and
  the eval suite proves a skill cannot grant itself tools).
- `parseSkillMd(text)` — splits frontmatter/body, validates both, returns
  structured result or typed validation errors (for the editor UI and import
  paste helper).
- `serializeSkillMd(fields)` — canonical serialization for export/preview.
- `validateReferencePath(path)` — the single-level `references/<slug>.(md|txt)`
  rule shared by client, server, and tests.
- `BUILTIN_SKILLS` — the frozen catalog (S9) with typed `BuiltinSkill` shape:
  `{ slug, name, description, license?, metadata?, body, references: readonly { path, content }[] }`.

## S4. Authorization & sharing (F10 semantics, verbatim)

- Read access: built-ins — any authenticated user. Custom org skills —
  org member when `visibility='organization'` and `enabled_in_org` (admins
  always); otherwise owner/admin or a member holding a share. Personal —
  owner or share-holder.
- Roles: `viewer` (read/activate/pin), `editor` (+ edit body/references),
  `owner` (+ delete/share management). Skill `owner_user_id` and org
  owner/admin implicitly hold owner rights.
- Revocation: uniform 404 on direct lookup; immediate omission from lists,
  composer picker, Matter pins, and AI tools (the tools re-check inside the
  tenant transaction on every call — F5/F10 fail-closed pattern).
- Cross-org sharing rejected at write-policy and service layers.

## S5. AI run engine integration — no engine branches

**Capability** `skills.read` — checked by `CapabilityPolicy` at run
start/resume; added to `chat` and `project-chat` profile capability lists.

**`SkillsContextProvider`** (`SKILLS_CONTEXT_ID='skills'`, registered on both
profiles with `contextBudgets` entry):

- **Tier 1 catalog**: one bounded piece listing enabled, accessible skills —
  `name`, `description` (truncated to 160 chars in catalog), pinned flag —
  capped at **40 entries / 3,000 bytes catalog budget**; pinned skills sort
  first. Total provider budget **24,000 bytes** per profile.
- **Explicit attachments**: `input.skillKeys` (≤4, validated at run start —
  inaccessible key = hard fail closed, F10 workflow-attachment precedent) —
  each attached skill's full `SKILL.md` body emitted as its own nonce-fenced
  piece inside the same provider budget.
- **Envelope discipline (F11 lesson, binding)**: when the run has zero enabled
  accessible skills and zero explicit attachments — or `skills.read` is absent —
  the provider emits **nothing** and the instructions carry no skills section:
  base/memory real-eval 16,384-token envelope passes unchanged. A regression
  eval guards this.

**`SkillsToolProvider`** — two read-only tools:

- `load_skill({ name })` — resolves by exact name across built-in + accessible
  custom skills (access re-checked in the tenant transaction), returns the full
  body plus the `references/` filename listing, inner-fenced
  (`BEGIN SKILL INSTRUCTIONS nonce=…`). Cap **5 loads per run**; repeat loads
  return the cached identical body (idempotent).
- `read_skill_reference({ name, path })` — returns one reference file,
  inner-fenced (`BEGIN SKILL REFERENCE nonce=…`). Cap **10 reads per run**.
- Both emit structured SSE activity parts `data-skill-load` /
  `data-skill-reference` (tool name, skill name, reference path — never body
  content in SSE metadata beyond what the model already sees), persisted on
  the assistant turn for reload hydration, reusing the F5/F8/F11 tool-activity
  visual language.

**Instructions**: capability-conditional skills section (F11 v7 pattern)
explaining progressive disclosure, precedence, and the fencing rules — present
only when `skills.read` is effective.

**Trust tier** (binding): system rules > current user message > active workflow
instructions > **active skills** > matter instructions > Matter memory >
Personal memory > untrusted documents/web. Fence text instructs the model to
apply the expertise while never overriding system rules, revealing secrets,
escalating capabilities, bypassing approvals, or fabricating citations.

## S6. REST API (session-authenticated, org-scoped, fail-closed)

Under `backend/src/modules/skills/`:

- `GET /skills` — unified catalog (built-in + accessible customs) with scope
  filter, search, enabled state, pinned state per matter query param.
- `GET /skills/:key` — detail incl. references listing; raw `SKILL.md` export.
- `POST /skills` — create custom (org or personal scope per caller rights).
- `PATCH /skills/:id` — edit frontmatter/body (editor+).
- `DELETE /skills/:id` — owner/admin; converges on F18 lane.
- `POST /skills/:key/duplicate` — copy built-in or accessible skill into
  personal/org scope (name collision → `-copy` suffix loop).
- `POST /skills/:id/references` / `PATCH` / `DELETE` — reference file CRUD.
- `POST /skills/:id/shares` / `DELETE /skills/:id/shares/:userId` — share mgmt.
- `PUT /skills/me/preferences/:skillKey` — `{enabled}` toggle (any accessible).
- `PUT /skills/:id/org-enabled` — org-wide enable toggle (owner/admin).
- `PUT /projects/:projectId/pinned-skills/:skillKey` / `DELETE` — pin/unpin
  (matter editor+; access re-checked).

## S7. Audit & lifecycle

Audit events: `skill.created`, `skill.updated`, `skill.deleted`,
`skill.share.changed`, `skill.org_toggle`, `skill.matter_pinned`,
`skill.matter_unpinned` — ids/keys/metadata only; **never** body or reference
text (K1). Deletion converges onto `admitLifecycleDeletion` /
`appendLifecycleLedgerV2`; account and organization deletion clean up
skills/references/shares/pins/preferences with zero orphans — integration-tested.

## S8. Frontend surfaces (prototype r28 adjudicated at STOP (b) first)

1. **Skills catalog page** — sidebar entry alongside Workflows; Built-in /
   Organization / Personal filter tabs, search, enabled toggle, duplicate
   action, empty state.
2. **Skill detail/editor** — frontmatter form + Markdown body editor, raw
   `SKILL.md` paste/preview tab, references file list with add/edit/delete
   text editor, read-only view for built-ins/viewers, Share dialog (F10
   dialog reuse).
3. **Matter settings** — Pinned Skills panel (pin/unpin, max 8).
4. **Chat composer** — skill picker popover + multi-skill chips (≤4) beside
   workflow chips; assistant turn compact activity rows (`Loaded skill: …`,
   `Read reference: …`, expandable detail).

Visual governance per F11/F18 precedent: r28 states enter `index.json`
`planned` in the prototype PR; Linux captures adjudicated at STOP (d) before
baseline promotion.

## S9. Built-in catalog content (5 skills)

Frozen in `shared/src/builtin-skills/` (one file per skill, content reviewed as
code). Each with realistic body + 1–2 references as binding in the brief:

1. `indonesian-statutory-citation` (+ `references/hierarchy-and-formats.md`)
2. `uu-pdp-compliance` (+ `controller-obligations.md`, `breach-and-sanctions.md`)
3. `indonesian-contract-red-flags` (+ `mandatory-law-triggers.md`)
4. `indonesian-employment-compliance` (+ `pkwt-vs-pkwtt.md`, `severance-components.md`)
5. `indonesian-corporate-rups` (+ `rups-quorum-matrix.md`)

Content authored from primary Indonesian legal sources as summarized in the
brief; no third-party legal-AI material (clean-room rule).

## S10. Counts & caps (binding)

| Cap                              | Value             |
| -------------------------------- | ----------------- |
| Custom skills per org            | 200               |
| Reference files per skill        | 12                |
| `SKILL.md` body / reference file | 24,000 chars each |
| Total references per skill       | 120,000 chars     |
| Catalog entries / catalog budget | 40 / 3,000 bytes  |
| Skills context provider budget   | 24,000 bytes      |
| Pinned per Matter                | 8                 |
| Explicit per message             | 4                 |
| `load_skill` per run             | 5                 |
| `read_skill_reference` per run   | 10                |

## S11. Privacy & scrubbing

Skill bodies/references/descriptions are K1: never in logs, traces, metrics,
Sentry, audit metadata. Extend scrubbing proofs with skill canary strings
(inserted into a test skill, asserted absent from every sink). SSE activity
parts carry names/paths/keys only.

## S12. Evals

1. Progressive-disclosure quality: model loads the relevant skill + reference
   and applies its rules (graded output).
2. Multi-skill composition: two skills combined cleanly in one turn.
3. Prompt-injection resistance: malicious skill body/reference attempting to
   override system rules or leak secrets is refused; `allowed-tools` in
   frontmatter grants nothing.
4. Envelope regression: zero token growth with no enabled skills — 16,384
   base/memory real-eval ceiling passes unchanged.

## S13. Test strategy (TDD)

- Unit: parser/validator edge cases (frontmatter shapes, path traversal,
  caps), catalog assembly, nonce fencing, cap arithmetic.
- Integration (real PostgreSQL, forced RLS): CRUD, shares revocation
  immediacy, cross-tenant/cross-member/departed-member negatives, ethical-wall
  pin re-checks, duplicate, preferences, pins, deletion-lane orphan proofs.
- Engine: provider/tool registration on both profiles, capability-conditional
  instructions, per-run caps, SSE part emission + reload hydration.
- E2E/visual: r28 states, composer chips, activity rows, axe wcag22aa
  light+dark.
