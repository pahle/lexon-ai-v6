# Feature briefs

Each brief is the clean input for one superpowers cycle:
`brainstorming` → spec in `docs/superpowers/specs/` → `writing-plans` → plan in
`docs/superpowers/plans/` → TDD execution → review.

A brief states **what** the slice must do and how we will know it is done. It
does not prescribe implementation beyond what `docs/specs/` already fixes.
Briefs are written in English and contain no material copied from any
third-party product.

## Slices (approved 2026-10-31)

| ID   | Slice                                                                                                                                                                                                                                                                                                                                                          | Depends on | Spike            | Brief                                  |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------- | -------------------------------------- |
| F0   | Foundation: pnpm monorepo, `shared/`, frontend + backend scaffolds, four backend entrypoints, config/logging/health, local Docker Compose (Postgres, Valkey, SeaweedFS), DB roles + schemas, `withTenant` + fail-closed RLS, ESLint boundary rules, Vitest/Playwright/Stryker, CI                                                                              | —          | S6               | [F0](F0-foundation.md)                 |
| F1   | Identity & Organizations: Better Auth (email/password, verification, password reset, 2FA, sessions and revocation), transactional email, onboarding, user profile, organizations, members, invitations, org roles, member offboarding, platform admin, `proxy.ts` redirects                                                                                    | F0         | S6 (b)           | [F1](F1-identity-organizations.md)     |
| F2   | App shell & design system: tokens from LEX-DS-001 (light and dark), layout (sidebar / main / right panel), navigation, empty/error/loading states, user settings (profile, security, appearance), org settings, assistant-ui chat scaffold on Home, a11y checks                                                                                                | F1         | —                | [F2](F2-app-shell-design-system.md)    |
| F2.1 | Visual rework: rebuild F1/F2 presentation 1:1 from shadcn `login-02`, `signup-02`, `sidebar-07` and the assistant-ui example; apply the Lexon brand (LEX-DS-001 v2.0); visual acceptance gate                                                                                                                                                                  | F2         | —                | [F2.1](F2.1-visual-rework.md)          |
| F3   | AI Run Engine (headless): run state machine, AI worker job processing, model/tool loop, run profiles, context providers, tool providers, capability policy, untrusted-data fencing, model allowlist + OpenRouter routing policy, usage events, checkpoints, cancel, approval pause/resume, events to Valkey Streams, first `evals/` harness (LEX-ARC-001 §4.7) | F0         | S2 (worker side) | [F3](F3-ai-run-engine.md)              |
| F4   | Chat: conversations and messages, run endpoints via outbox, SSE stream hub with `Last-Event-ID` replay, `ChatTransport` + assistant-ui, Deep thinking (reasoning effort), AI titles, regenerate and edit with branches, feedback, Chats page with search, rename, and delete                                                                                   | F2, F3     | S2               | [F4](F4-chat.md)                       |
| F4.1 | Brand refresh: rebuild the interface on brand v4.1 (LEX-DS-001 v3.0) from the approved F4.1 prototype, inset shell, new chat experience and morphing thinking indicator, Job title, lock Linux visual goldens (F4 Task 20)                                                                                                                                     | F4         | —                | [F4.1](F4.1-brand-refresh.md)          |
| F4.2 | Hardening: remove retired design sets and their code paths, audit 1 fixes (slug conflict, safe statuses, trusted proxies, stream revalidation), chat client polling and leaf state, behavior gaps G1–G7, deterministic flaky tests, S2 re-qualification, CI E2E sharding                                                                                       | F4.1       | —                | [F4.2](F4.2-hardening.md)              |
| F4.3 | Platform admin console: Accounts (search, detail, disable, sign out everywhere, resend verification) and Organizations (all team organizations, detail with members, provisioning actions); prototype revision 16 drawn from the API contracts first                                                                                                           | F4.2       | —                | [F4.3](F4.3-platform-admin-console.md) |
| F4.4 | Hardening 2: dependency upgrades for the 16 OSV-Scanner findings (first), audit 2 fixes (cross-actor chat tests, exact rejections, RLS and `ops` privilege pins, error contract, config, logging), chat poll (conditional tree requests) and stream costs for F5; no UI                                                                                        | F4.3       | —                | [F4.4](F4.4-hardening-2.md)            |
| F4.5 | Flakes: root-cause and fix three intermittent tests (TOTP enrollment E2E, open sign-up setup E2E navigation race, AI cancel integration) and the intermittent S2 ramp peak (complete close counters first), with RED evidence and Linux proof; no UI                                                                                                           | F4.4       | —                | [F4.5](F4.5-flakes.md)                 |
| F5   | Tools & approvals: ask-the-user questions, a deadline calculator on the Indonesian working-day calendar, and a rename-chat write tool behind an approval panel above the composer; 24-hour expiry, tool audit, injection evals; prototype revision 17 before planning                                                                                          | F4.5       | —                | [F5](F5-tools-approvals.md)            |
| F6   | Projects & ethical wall: projects (shown as Matters) with instructions and project-scoped chats, viewer/editor members, organization-level deny list, read-only sharing of standalone chats                                                                                                                                                                    | F5         | —                | [F6](F6-projects-ethical-wall.md)      |
| F7   | Documents in Matters: upload sessions, quarantine, ClamAV, validation, PDF/DOCX extraction, chunking and indexes, object encryption, versions, PDF viewer, downloads, delete; prototype revision 19                                                                                                                                                            | F6         | S5               | [F7](F7-documents.md)                  |
| F7.1 | OCR and conversion: OCRmyPDF + Tesseract (`eng+ind`) for pages without text and for images (PNG, JPEG, TIFF), legacy Word (DOC) through the LibreOffice sandbox, PDF rendition for DOCX viewing, per-page OCR confidence, OCR limits; prototype revision 20                                                                                                    | F7         | S3 (OCR)         | [F7.1](F7.1-ocr-conversion.md)         |
| F7.2 | Library: personal and organization files outside matters, folders (Library and Matters), document templates and presets, moving documents                                                                                                                                                                                                                      | F7         | —                | [F7.2](F7.2-library.md)                |
| F8   | Retrieval & citations: FTS + trigram with RRF, full-context path, structured citations, server-side verification, citation UI that opens the source                                                                                                                                                                                                            | F7, F5     | S3               | [F8](F8-retrieval-citations.md)        |
| F9   | Memory: user and project memory, AI-proposed memories with approval, editing, injection into context                                                                                                                                                                                                                                                           | F5, F6     | —                | [F9](F9-memory.md)                     |
| F10  | Workflows & Quick Actions: built-in, org, and personal workflows, sharing, running a workflow in chat, quick actions                                                                                                                                                                                                                                           | F5, F6     | —                | [F10](F10-workflows-quick-actions.md)  |
| F11  | Web research: web search and page fetch as AI tools via the validated HTTP client, source citations                                                                                                                                                                                                                                                            | F5         | —                | [F11](F11-web-research.md)              |
| F21  | Skills: modular composable expertise (`SKILL.md` + text `references/`), three-tier progressive disclosure, Built-in/Organization/Personal scopes with within-org sharing, Matter pinning, automatic + explicit multi-skill activation                                                                                                                            | F10, F11   | —                | [F21](F21-skills.md)                    |
| F12  | Subagents: delegated read-only child runs with depth=1, concurrency, effort presets (Quick/Standard/Deep), document scoping, capability intersection, and live child progress streaming                                                                                                                                                                        | F5, F11    | —                | [F12](F12-subagents.md)                 |
| F13  | Tabular Review: review / columns / cells, per-document jobs, cell states, citations per cell, live grid, chat over a table, sharing a review, XLSX export                                                                                                                                                                                                      | F8         | S4               | [F13](F13-tabular-review.md)           |
| F14  | DOCX Editor: EigenPal behind `EditorPort`, versions, soft lock, tracked changes and comments, AI suggestions as tracked changes, export                                                                                                                                                                                                                        | F7, F5     | S1               | [F14](F14-docx-editor.md)              |
| F17  | Usage, quotas & audit: per-org quotas and rate limits, cost estimates, audit log views (org admin and "my activity"), audit export                                                                                                                                                                                                                             | F3         | —                | [F17](F17-usage-quotas-audit.md)        |
| F18  | Retention, deletion & personal data export: retention policies, hard delete with deletion ledger, legal hold, account deletion, organization archive and deletion, personal data export                                                                                                                                                                        | F17        | —                | [F18](F18-retention-deletion-export.md)  |
| F19  | Word add-in: Office.js task pane, Bearer login via Dialog API (web-to-add-in sign-in handoff), chat in Word, attributed OOXML suggestions                                                                                                                                                                                                                      | F14        | S1               | [F19](F19-word-addin.md)               |
| F20  | Production operations: Caddy, production Compose, sandbox hardening, backups and restore drill, OTel Collector, Sentry Relay                                                                                                                                                                                                                                   | F0         | S5               | [F20](F20-production-operations.md)    |

## Deferred slices (product owner, 2026-12-06)

Built after F20, not in numeric order: they are not planned for development yet. Their IDs stay unchanged so existing references remain valid; nothing in F7.2–F20 depends on them.

| ID  | Slice                                                                                                       | Depends on | Spike | Brief |
| --- | ----------------------------------------------------------------------------------------------------------- | ---------- | ----- | ----- |
| F15 | Playbooks: contract review rules, import, applying a playbook to a document review                          | F13, F14   | —     | —     |
| F16 | MCP connectors: connector management, OAuth / bearer / headers, tool discovery and policies, write approval | F5         | —     | —     |

## Parity program (product owner, 2026-12-19)

After the full audit, new breadth is frozen and work proceeds as vertical feature slices that close the parity gaps end to end (behavior, backend, UI/UX, known bugs). Each slice is gated by side-by-side golden-path scripts, not by prototypes or pixel baselines; baselines are regression-only.

| ID  | Slice | Depends on | Brief |
| --- | ----- | ---------- | ----- |
| C1  | Documents in chat: upload from composer and Library, model read tools, any-term search with coverage, extraction fixes, no plumbing text, server error fix | F8 | [C1](C1-documents-in-chat.md) |
| F   | Foundation: CI stability (root-cause flakes), shared primitives (share dialog, scope badge, states kit, status tokens), error taxonomy, global design drift | — | [F](F-foundation.md) |
| C2  | Chat parity: DOCX/XLSX generation with cards, citation and document side panel, informed diff and per-change review, excerpts, side chats, model and effort choice, rich copy, per-tool activity, document requests, composer accessibility | C1, F14 | [C2](C2-chat-parity.md) |
| C2.1 | Legal artifact views: clause comparison, chronology, due-diligence checklist, statute summary as typed artifacts | C2 | — |
| V2  | Matters, documents and Library parity (three-panel matter workspace, creation, viewer, versions, folders, uploads) | C1, C2 | [V2](V2-matters-documents-library.md) |
| V3  | Tabular review parity | V2 | [V3](V3-tabular-review.md) |
| V4  | Workflows, skills, quick actions, memory | C2 | [V4](V4-workflows-skills-memory.md) |
| V5  | Word add-in made real | C2 | [V5](V5-word-addin.md) |
| V6  | Platform and governance | F | [V6](V6-platform-governance.md) |
| V7  | Playbooks (former F15) | V3 | [V7](V7-playbooks.md) |
| V8  | Indonesian legal sources (V8a MVP: curated corpus, viewer, assistant tools, verification) | C2 | [V8](V8-indonesian-legal-sources.md) |
| V9  | Production readiness and launch (former F20 + security review + performance) | all | [V9](V9-production-readiness.md) |
| V10 | MCP connectors (former F16) — on hold by the product owner | — | — |

## Cross-cutting rules (apply to every slice, not deferred to F17/F20)

- **Tenancy and permissions:** every read path gets negative cross-tenant and
  cross-project tests in the slice that adds it (LEX-ARC-001 §3.2).
- **Audit events:** each slice emits its own audit events from day one; F17
  only adds views, quotas, and export.
- **Usage:** every model call records usage from F3 onward.
- **AI features plug into the engine:** every AI-facing slice adds behavior by
  registering a run profile, context provider, or tool provider (LEX-ARC-001
  §4.7). It never adds parameters or branches inside the engine.
- **Evals:** every AI-facing slice (F3–F5, F8–F13, and F15 when it is built) adds eval cases to
  `evals/` for its behavior, including prompt-injection cases.
- **Privacy:** no K1 content in logs, traces, or errors (LEX-ARC-001 §6).
- **Accessibility:** every new page passes the axe check (LEX-DS-001 §6).
- **Visual acceptance:** every slice that adds or changes UI starts from the
  closest published shadcn block/component or assistant-ui example, commits
  screenshots (light/dark, desktop/mobile) for product-owner approval before
  merge, and then locks them as Playwright screenshot baselines.
- **Research first:** see `AGENTS.md`.

Out of scope for the MVP: user-supplied API keys (BYOK), desktop app,
third-party foreign case-law databases, organization-level model provider keys.

## Brief template

```markdown
# F<n> — <Slice name>

## Goal

One paragraph: the user or system outcome and why it matters.

## Users and permissions

Who uses it, under which role, and what they must not be able to do.

## In scope

Numbered behaviors, each observable and testable.

## Out of scope

What is deliberately left to later slices (with slice IDs).

## User flows

Step-by-step flows, including empty, error, and edge cases.

## Data and contracts

Entities and states at the level of meaning (not schema); API and event
contracts that must exist in `shared/`.

## Non-functional requirements

Security, tenancy, privacy (K1/K2/K3), performance, accessibility.

## Research first

Official documentation links (pinned versions) the implementer must read
before brainstorming and planning this slice.

## Skills to use

Skills in `.agents/skills/` relevant to this slice, and any new vendor skill
to add before the slice starts.

## Acceptance criteria

Checklist used to verify the slice, including negative tests
(cross-tenant, cross-project, unauthorized).

## References

Sections of LEX-TS-001, LEX-ARC-001, LEX-DS-001 this slice implements.

## Open questions

Decisions the brainstorming session must settle with the product owner.
```
