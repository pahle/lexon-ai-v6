# Lexon K3 design critique and technical audit

**Scope:** tabular reviews list/new/detail, workflows, skills, organizations/settings, sign-in/sign-up/onboarding/two-factor, platform administration, plus a cross-cutting consistency census of `frontend/src`.

**Mode:** Operate. I weighted precision, consistency, scanability, state coverage, keyboard operation, and conformance to LEX-DS-001 over novelty.

**Evidence:** static inspection of the implementation and five supplied desktop screenshots: `reviews.png`, `reviews-new.png`, `workflows.png`, `skills.png`, `organizations.png`. Counts were independently recomputed; they are not copied from the prior audit.

---

## 1. Executive verdict

Lexon’s structured-work surfaces have a solid architectural foundation: the data-views kit, tokenized shell, honest loading/error separation, URL-driven settings, and platform record pages are substantially better than ordinary early-stage product UI.

The weakness is not visual taste. It is **operational completeness**:

1. The review matrix — the most important structured-work surface — is not keyboard-operable at cell level and relies on inaccessible hand-built modal/panel patterns.
2. Workflows and reviews advertise pagination, filtering, and state that are partly derived from only the currently loaded page.
3. Skills expose machine identifiers as primary object names and let users toggle enablement with no pending state, confirmation, or undo.
4. Several flows expose implementation or error plumbing directly.
5. The design system exists, but product surfaces repeatedly bypass it: raw inputs/buttons/selects, hard-coded emerald/amber status colors, duplicated share dialogs, duplicated scope badges, and multiple state implementations.
6. Auth is visually close to the intended system but has surprising interaction regressions: disabled buttons intentionally remain fully opaque, two-factor enrollment has no QR affordance, and recovery codes are nearly unstyled.

The app feels **architecturally serious but unevenly finished**. Alex can use the tables if everything works; Sam cannot reliably operate the review matrix or custom overlays; Jordan is given too little explanation at important decision points; Riley will quickly find stale filters, silent stream failure, and wrong export copy.

---

## 2. Heuristic scores

Scale: 0 absent/broken, 1 poor, 2 weak, 3 acceptable, 4 strong. Total out of 40.

Abbreviations:

- **Vis** visibility of system status
- **Match** match with user language/mental model
- **Ctrl** user control and freedom
- **Cons** consistency and standards
- **Prev** error prevention
- **Recog** recognition rather than recall
- **Flex** flexibility/efficiency
- **Aest** aesthetic and minimalist design
- **Err** error diagnosis/recovery
- **Help** help and documentation

| Surface | Vis | Match | Ctrl | Cons | Prev | Recog | Flex | Aest | Err | Help | Total | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Tabular reviews | 2 | 2 | 2 | 1 | 2 | 2 | 1 | 2 | 1 | 1 | **16/40** | Critical |
| Workflows | 2 | 3 | 3 | 3 | 3 | 3 | 2 | 3 | 2 | 1 | **25/40** | Fair |
| Skills | 2 | 2 | 3 | 3 | 2 | 3 | 2 | 3 | 2 | 1 | **23/40** | Fair/weak |
| Organizations/settings | 2 | 3 | 3 | 3 | 3 | 3 | 2 | 3 | 2 | 1 | **25/40** | Fair |
| Auth/onboarding | 3 | 3 | 3 | 3 | 3 | 3 | 2 | 4 | 2 | 2 | **28/40** | Strongest flow |
| Platform admin | 2 | 3 | 3 | 4 | 3 | 3 | 2 | 3 | 2 | 1 | **26/40** | Fair/strong |

### Cognitive-load read

| Surface | Cognitive-load failures | Level |
|---|---:|---|
| Tabular review detail | 5/8: too many simultaneous actions, hidden state, weak differentiation, excessive scan paths, inconsistent controls | Critical |
| Review list/new | 3/8 | Moderate |
| Workflows list/detail | 2/8 | Moderate |
| Skills list/detail | 3/8 | Moderate |
| Settings/security | 2/8 | Moderate |
| Auth | 1/8 | Low |
| Platform admin | 2/8 | Moderate |

Primary personas: **Alex** and **Sam**. Alex is slowed by truncation, fake paging, and missing bulk/keyboard operation. Sam is blocked by the grid and custom overlays. Jordan suffers most in review creation, skills, and two-factor enrollment.

---

## 3. Technical-audit summary

| Dimension | Score | Rationale |
|---|---:|---|
| Accessibility | **1/4** | Real tables and labels are often good, but the grid has no cell-level keyboard model, tabular overlays lack dialog semantics/focus containment, and several controls are undersized or raw. |
| Performance | **2/4** | Virtualized matrix and React Query are positives; broad invalidation, full-list refetches, fake infinite pagination, SSE merge gaps, and unmeasured large forms remain. No runtime profiling was possible. |
| Theming/tokens | **2/4** | Strong token foundation, but product surfaces use hard-coded emerald/amber/green/hex values and arbitrary dimensions. |
| Responsive behavior | **2/4** | DataTable has a considered mobile transformation, but it switches at 640px while the spec’s single breakpoint is 768px; matrix/detail overlays were not verified on mobile screenshots. |
| Implementation integrity | **1/4** | Systemic primitive bypass and duplicated product components. |

**Overall technical implementation: 8/20 — below the bar expected by PRODUCT.md and LEX-DS-001.**

---

## 4. Findings

Severity:

- **P0** blocks task completion or a required accessibility path.
- **P1** causes incorrect interpretation, major friction, silent failure, or systemic inconsistency.
- **P2** polish/copy/localized inconsistency.

| ID | Surface | Finding — what the user sees | Evidence | Severity | Command | Fix sketch |
|---|---|---|---|---|---|---|
| K3-01 | Review detail | Keyboard users cannot move cell-to-cell, inspect citations, or edit cells with a predictable spreadsheet model. Rows answer Enter/Space, but there is no roving cell focus, arrow-key navigation, or documented edit shortcut. | `components/tabular/tabular-grid.tsx:342-381` | **P0** | harden | Implement a roving `tabIndex` gridcell model with arrows, Enter/F2 edit, Escape cancel, and a visible keyboard-help popover. |
| K3-02 | Review detail | Every matrix row is a tab stop, so a keyboard user must tab through every row before reaching later controls. | `tabular-grid.tsx:342` | P1 | harden | Use one tab stop for the grid plus internal roving focus. |
| K3-03 | Review detail | The edit-column affordance is a 16×16px icon target, below WCAG 2.5.8’s 24px minimum. | `tabular-grid.tsx:374-381` | P1 | adapt | Use `Button size="icon-sm"` or a 28–32px hit area while keeping the 16px glyph. |
| K3-04 | Review detail | “Modals” are floating fixed-position boxes without a Dialog primitive, overlay, focus trap, Escape behavior, or focus restoration. Keyboard and screen-reader users can fall through to the page behind them. | `tabular-share-dialog.tsx:47-56`; `tabular-column-dialog.tsx:38-49`; `tabular-document-picker.tsx:61-72` | **P0** | harden | Rebuild all three on the shared `Dialog` primitive. |
| K3-05 | Review detail | Share/column/picker controls are hand-written raw inputs/selects/textareas with inconsistent heights and focus styling. | `tabular-share-dialog.tsx:122,132`; `tabular-column-dialog.tsx:59,71,92`; `tabular-cell-drawer.tsx:147,160` | P1 | extract | Replace with `Input`, `Select`, `Textarea`, and shared form-field patterns. |
| K3-06 | Review list | Draft status uses ad-hoc amber translucent styling, not the spec’s neutral/red-text/muted badge vocabulary. | `reviews.png`; `tabular-reviews-page.tsx:58-61` | P2 | polish | Map review statuses onto the shared `StatusBadge` tone system. |
| K3-07 | Review list | “Matrix 0 × 1” is machine construction language; the user is not told whether this means no documents, one question, or an incomplete setup. | `reviews.png`; `tabular-reviews-page.tsx:166-171` | P2 | clarify | Use “0 documents · 1 question” and flag missing prerequisites. |
| K3-08 | Review list | “Updated 00:44” is ambiguous: no date, no relative phrasing, no timezone context. | `reviews.png`; `tabular-reviews-page.tsx:141-158` | P2 | clarify | Use “Today 00:44” or a relative label with full date in `title`. |
| K3-09 | Review list | The footer says “Page 1 of 1” but pagination is fake: the total is only currently loaded rows, page is hard-coded, `onPage` is a no-op, and no later infinite page is fetched. | `tabular-reviews-page.tsx:241-276` | P1 | harden | Either implement server/infinite pagination truthfully or remove the pager and use explicit “Load more”. |
| K3-10 | Review list | Status filter options are derived only from currently loaded rows; statuses on unloaded pages cannot be selected and counts/options can change after loading. | `tabular-reviews-page.tsx:45-55` | P1 | harden | Use fixed domain facets or server-provided facet metadata. |
| K3-11 | Review list | The API/scope model includes standalone and matter reviews, but also organization/personal ownership; only Standalone/Matter tabs are exposed. Users cannot find or manage personal-vs-organization copies from this surface. | `tabular-reviews-page.tsx:39-42` | P1 | clarify | Align tabs with the actual ownership model or explain why reviews are workspace-global. |
| K3-12 | New review | The page title is `text-xl font-medium`, not the required EB Garamond page/record title recipe. Visually it reads as a small modal heading floating in a large blank page. | `reviews-new.png`; `tabular-new-review-page.tsx:16` | P2 | typeset | Apply the spec’s serif page-title style and add a proper back/context header. |
| K3-13 | New review | The only field is a raw `<input>` with hand-written focus/border styles. | `tabular-new-review-page.tsx:48-56` | P1 | extract | Use the `Input` primitive and shared invalid/focus treatment. |
| K3-14 | New review | Pressing Enter or clicking create with an empty title silently does nothing; no validation message explains why. | `tabular-new-review-page.tsx:87-96` | P2 | clarify | Show inline validation and keep submit enabled until validated client-side. |
| K3-15 | New review | Every new review is hard-coded `matterId: 'standalone'`; the user cannot choose a matter or understand where the review will live. | `tabular-new-review-page.tsx:73` | P1 | clarify | Add a matter/scope selector or explicit copy confirming the destination. |
| K3-16 | New review | Server errors are rendered directly as `error.message`, exposing raw plumbing rather than a stable user-facing explanation. | `tabular-new-review-page.tsx:86-96` | P1 | harden | Map known API errors to copy; use a generic fallback with retry/support path. |
| K3-17 | Review detail | The title is 24px although the spec requires a 30px EB Garamond record title. | `tabular-review-page.tsx:321` | P2 | typeset | Correct to the spec type recipe. |
| K3-18 | Review detail | The header can carry Share, Export, Chat, cancel run, re-run, add documents, add column, and run review at once — up to eight competing decisions above the data. | `tabular-review-page.tsx:332-428` | P1 | distill | Keep one primary action and group secondary/destructive actions in a menu with clear state labels. |
| K3-19 | Review detail | A review can have every cell “settled” yet remain `draft` because no successful value was extracted; the UI gives no explanation of this surprising state. | `tabular-review-page.tsx:197-205` | P1 | clarify | Add a persistent “Run finished with no extracted answers” state and recovery action. |
| K3-20 | Review detail | The SSE connection has no error handler. If the stream drops, the UI can sit indefinitely in a stale running state with no reconnect/offline notice. | `tabular-review-page.tsx:75-127` | P1 | harden | Handle `EventSource.onerror`, expose reconnecting/offline status, and retry/back off. |
| K3-21 | Review detail | `cell_status` events update only status/version, not the extracted value; the matrix can stay blank or stale until a later refetch/final merge. | `tabular-review-page.tsx:45-59,283-315` | P1 | harden | Include extracted value/citation metadata in the event merge or invalidate the affected row immediately. |
| K3-22 | Review detail | The export success toast hard-codes `vendor-agreement-risk-matrix.xlsx`, even when exporting a differently named review. | `tabular-review-page.tsx:581-586` | P2 | polish | Use the actual filename/review title. |
| K3-23 | Review detail | Export failure is silently swallowed unless the detail query is already loaded; otherwise `catch {}` discards it. | `tabular-review-page.tsx:568-592` | P1 | harden | Always surface a retryable error toast/alert. |
| K3-24 | Review detail | Action errors appear as a tiny one-line `text-xs` message near the bottom of a tall page, far from the button that caused them. | `tabular-review-page.tsx:701-705` | P1 | clarify | Use an inline alert near the action cluster and announce it with `role="alert"`. |
| K3-25 | Review detail | Citation confidence is multiplied by 100 in one place while the drawer uses percent math differently; users can see inconsistent or over-100% confidence semantics. | `tabular-review-page.tsx:57-62`; `tabular-cell-drawer.tsx:220-248` | P2 | polish | Centralize confidence normalization and unit tests for boundary values. |
| K3-26 | Review detail | Emerald/amber citation/status colors bypass design tokens and introduce traffic-light colors outside the specified restrained vocabulary. | `tabular-grid.tsx:69,84,277`; `tabular-cell-drawer.tsx:228-244`; `tabular-review-page.tsx:442-447` | P1 | polish | Add semantic verification tokens and use them consistently. |
| K3-27 | Review detail | The cell drawer is a fixed 380px aside rather than a responsive overlay/panel pattern; narrow screens are not explicitly handled. | `tabular-cell-drawer.tsx:78-113` | P1 | adapt | Define mobile behavior: bottom sheet, full-screen dialog, or responsive side sheet. |
| K3-28 | Workflows | Names and descriptions are heavily truncated (“Somasi & Dispute Postur…”), with no visible tooltip or expansion path, making similar workflows hard to distinguish. | `workflows.png`; `workflows-page.tsx:295-313` | P2 | clarify | Use wrapping/two-line clamp, tooltip, or wider semantic columns. |
| K3-29 | Workflows | The run-state facet is computed from loaded rows; if only drafts are loaded, the filter implies Draft is the only state in the system. | `workflows.png`; `workflows-page.tsx:71-73` | P1 | harden | Use fixed/server facets. |
| K3-30 | Workflows | The same false pagination pattern as reviews: footer acts as if the loaded subset is the complete result set. | `workflows-page.tsx:246-279` | P1 | harden | Implement truthful pagination/loading. |
| K3-31 | Workflow detail | Editing fields auto-saves on blur but provides no stable “Saving/Saved/Failed” state in context. Users must infer durability or notice a toast. | `workflow-detail-page.tsx:110-158,241-335` | P1 | clarify | Add a persistent save status and per-field failure recovery. |
| K3-32 | Workflow detail | Read-only users see disabled inputs with no explanation of why editing is unavailable or who can edit. | `workflow-detail-page.tsx:80-91,241-335` | P1 | clarify | Replace editable-looking disabled inputs with read-only text plus a permission note. |
| K3-33 | Workflow detail | The detail error boundary can expose `error.message` directly. | `workflow-detail-page.tsx:63-91` | P1 | harden | Normalize failure copy. |
| K3-34 | Skills | Machine keys such as `indonesian-statu…` are the primary visible object names. This violates the product’s “never exposes internal plumbing” principle. | `skills.png`; `skills-page.tsx:210-238` | P1 | clarify | Display human names/titles; demote keys to secondary metadata. |
| K3-35 | Skills | Every row has an always-on enable switch. There is no pending state, disable-during-mutation, undo, or contextual confirmation; accidental clicks are easy in a dense table. | `skills.png`; `skills-page.tsx:168-174,246-251` | P1 | harden | Lock while saving, show failure inline, and consider undo/confirmation for consequential disables. |
| K3-36 | Skills | The list has no pagination footer or count even though rows can be numerous; users cannot tell whether the catalog is complete. | `skills.png`; `skills-page.tsx:253-263` | P1 | harden | Add count/pagination or explicit all-loaded copy. |
| K3-37 | Skills | Description text truncates into near-meaningless fragments; scope and enabled state are easier to scan than what the skill actually does. | `skills.png`; `skills-page.tsx:224-238` | P2 | clarify | Reprioritize column widths and allow two-line descriptions. |
| K3-38 | Skill detail | Non-owners get disabled form controls that look editable but are inert, with no inline permission explanation. | `skill-detail-page.tsx:303-369` | P1 | clarify | Separate read and edit presentations. |
| K3-39 | Skill detail | Generic list/detail error handling can expose raw exception text rather than stable user copy. | `skill-detail-page.tsx:63-91` | P1 | harden | Normalize failures and add retry. |
| K3-40 | Workflows/skills | Workflow and skill share dialogs are near-duplicates with separate implementations and separate raw/select control choices. | `workflow-share-dialog.tsx`; `skill-share-dialog.tsx`; `tabular-share-dialog.tsx` | P1 | extract | Create one ownership/share dialog with resource-specific labels. |
| K3-41 | Workflows/skills | `WorkflowScopeBadge` and `SkillScopeBadge` are duplicate implementations with separate data attributes and types. | `workflow-scope-badge.tsx`; `skill-scope-badge.tsx` | P2 | extract | Replace with one scope badge parameterized by scope/type. |
| K3-42 | Organizations | `/organizations` is intentionally a hard not-found route, so the supplied screen is a dead end. The copy says the organization may not exist even though the actual cause is that the route is unimplemented/moved. | `organizations.png`; `app/(workspace)/organizations/page.tsx`; `workspace-not-found.tsx:11-18` | P2 | clarify | Redirect to the correct settings/workspace destination or explain that organization management moved. |
| K3-43 | Organizations | The “Workspace not found” page uses a users icon and only one generic action; it neither offers team creation nor settings, so recovery is weak. | `organizations.png`; `workspace-not-found.tsx:11-18` | P2 | onboard | Add context-aware secondary actions: create team/open settings/switch organization. |
| K3-44 | Organization settings | Destructive deletion copy exposes “encryption-key destruction” and “crypto-shredding” plumbing to end users. | `organization-settings.tsx:334-351` | P1 | clarify | Say what data is unavailable/erased and what remains; keep cryptographic mechanics in audit details. |
| K3-45 | Organization settings | A raw checkbox implements the two-factor requirement with hand-written styling instead of the system Switch/Checkbox. | `organization-settings.tsx:364-379` | P1 | extract | Use the design-system control with label/help/error semantics. |
| K3-46 | Account security | The DELETE confirmation uses a raw input rather than `Input`. | `account-security.tsx:335-343` | P2 | extract | Use the shared primitive and invalid state. |
| K3-47 | Account security | “Verify your sign-in” is rendered as a bare unstyled anchor, visually disconnected from the security row pattern. | `account-security.tsx:392-396` | P1 | polish | Render as a proper warning row/action with explanatory copy. |
| K3-48 | Settings | Settings is comparatively strong, but sections mix several row/form systems: settings rows, data tables, ad-hoc cards, and platform fields. Users experience subtle spacing/type shifts between adjacent sections. | `settings-dialog.tsx`; `settings-section.tsx`; `organization-settings.tsx`; `account-security.tsx` | P2 | extract | Define one settings row/form composition and migrate all sections to it. |
| K3-49 | Auth | Disabled auth buttons are explicitly forced to full opacity (`disabled:opacity-100`), making an unavailable primary action look ready. | `auth-parts.tsx:86`; login/signup/recovery submit usage | P1 | polish | Preserve contrast but add a clear disabled visual state and explanatory validation. |
| K3-50 | Auth | Inputs are disabled until client hydration, creating a first-render interaction dead zone and potential layout/availability confusion. | `login-form.tsx:46,144` | P2 | harden | Render functional server markup or use skeleton/hydration-safe gating. |
| K3-51 | Two-factor enrollment | There is no QR code. Users must manually interpret issuer/account/setup key and a hidden `otpauth` URI, a poor first-time security onboarding experience. | `two-factor-enrollment.tsx:65-78` | P1 | onboard | Render a QR code with manual-key fallback. |
| K3-52 | Recovery codes | Recovery codes are a nearly unstyled `<ul>/<code>` list with no copy, download, print, or “saved” acknowledgement. | `recovery-codes.tsx:23-31` | P1 | onboard | Present as a secure code card with copy/download/print and confirmation. |
| K3-53 | Two-factor challenge | A raw hand-styled button is used in a security-critical flow. | `two-factor-challenge.tsx:40` | P2 | extract | Use `Button`/shared text-button pattern. |
| K3-54 | Onboarding | Pending organization invitations are not given an empty/error/loading design as strong as the team-creation path; the decision point depends heavily on understanding invitations without explanatory empty copy. | `onboarding.tsx` | P2 | onboard | Add explicit invitation loading/empty/error states and explain accept-vs-create. |
| K3-55 | Platform admin | Tables display a hard-coded sort arrow/`aria-sort` for Created/Joined, but the header is not interactive and users cannot change sort direction. | `data-table.tsx:236-275`; `accounts-page.tsx:335`; `organizations-page.tsx:224` | P1 | clarify | Either implement sorting or remove the affordance/ARIA claim. |
| K3-56 | Platform admin | Platform tables use accurate data-views structure, but 13px dense text plus truncation of owner emails makes scanability poor at the default width. | `accounts-page.tsx:216-277`; `organizations-page.tsx:129-170` | P2 | layout | Rebalance fixed widths and wrap secondary identity text. |
| K3-57 | Platform admin | “Provisioning” is system terminology shown without a plain-language explanation in the list. | `organizations-page.tsx:38-39,146` | P2 | clarify | Use “Owner invitation pending” or add a tooltip/help copy. |
| K3-58 | Platform record | The organization record exposes internal deletion job IDs/error codes directly in a details row. | `organization-record.tsx:213-216` | P1 | clarify | Show user-safe state and move job diagnostics behind copyable technical details. |
| K3-59 | Platform record | The replace-owner form uses a password-reset input schema (`PasswordResetRequestInputSchema`) for owner replacement; even if technically compatible, it signals leaky abstraction and risks wrong validation/copy drift. | `organization-record.tsx:234-237` | P2 | harden | Define a dedicated owner-replacement contract/schema. |
| K3-60 | Cross-cutting | Data-table mobile transformation triggers below 640px, while LEX-DS-001 specifies a single 768px breakpoint. Phones/small tablets can receive inconsistent layouts across surfaces. | `data-table.tsx:63,134`; spec § breakpoints | P1 | adapt | Align the container breakpoint strategy with the 768px spec or explicitly revise the spec. |
| K3-61 | Cross-cutting | The data kit uses raw `<button>` for tabs/reset/open cells even when behavior is button-like; this is sometimes intentional composition, but it fragments focus/hover/disabled semantics. | `data-list-page.tsx:37`; `data-toolbar.tsx:76`; `cells.tsx:159` | P2 | extract | Add design-system text/icon-button variants or document sanctioned raw composite exceptions. |
| K3-62 | Cross-cutting | Empty-state copy differs in capitalization, punctuation, icon use, width, and action placement across `ui/empty`, `page-states`, `DataStates`, `StatusPage`, and one-off cards. | census below | P1 | extract | Consolidate to one empty-state primitive with page/list/card variants. |
| K3-63 | Cross-cutting | Loading copy appears in 34 files despite the spec saying no visible loading text in some contexts; implementations mix skeletons, spinners, sr-only messages, and visible custom labels. | census below | P1 | extract | Codify loading patterns by context and remove ad-hoc visible labels. |
| K3-64 | Cross-cutting | Error copy is implemented in at least 28 files using several formats: `ListFailure`, `ErrorState`, raw alerts, toasts, tiny inline messages, and raw exception text. | census below | P1 | extract | Centralize error mapping/presentation by page/list/inline/action contexts. |
| K3-65 | Cross-cutting | Hard-coded product colors persist despite semantic tokens: emerald/amber/green statuses and several hex fills. | census below; `cells.tsx:120`; `tabular-grid.tsx:69,84`; `settings-dialog.tsx:44` | P1 | polish | Add missing semantic tokens and lint ban palette/hex colors outside `ui`/token files. |
| K3-66 | Cross-cutting | Arbitrary spacing/type values are pervasive — 804 occurrences in 136 files — including product screens, not just primitives. This makes spec-level rhythm difficult to enforce. | census below | P2 | polish | Introduce semantic layout/type classes or a lint budget for arbitrary values outside primitives. |

---

## 5. Cross-cutting consistency census

Method: static JSX scan of `frontend/src/**/*.tsx`. Counts below **exclude `components/ui/` internals** so that primitive implementations do not distort product usage. These are syntax counts, not automatic violations; some raw elements are legitimate composite controls. The important signal is how often product code hand-styles controls that already exist in the design system.

### 5.1 Native elements vs primitives

| Element/primitive | Raw native usage | Primitive usage | Interpretation |
|---|---:|---:|---|
| button / `Button` | **83 uses in 46 files** | **265 uses in 91 files** | Good primitive adoption overall, but raw usage is broad enough to fragment focus, sizing, disabled, and hover behavior. |
| input / `Input` | **19 uses in 16 files** | **45 uses in 26 files** | Nearly one raw input per three primitive uses; concentrated in dialogs/editors and security/destructive flows. |
| select / `Select` | **9 uses in 7 files** | **5 uses in 4 files** | Native selects outnumber primitive uses; most visible in share/column/audit controls. |
| textarea / `Textarea` | **3 uses in 3 files** | **15 uses in 10 files** | Mostly primitive adoption, but tabular editing bypasses it. |
| dialog / `Dialog` | **0 native `<dialog>`** | **30 uses in 25 files** | No native `<dialog>`, but several tabular “dialogs” are plain fixed divs and therefore do not appear in either count. |

#### Raw `<button>` files — 46

`modules/docx-editor/editor-shell.tsx`; `components/settings/audit-settings.tsx`; `components/settings/settings-matters.tsx`; `components/memory/memory-item-row.tsx`; `components/chat/document-edit-card.tsx`; `components/chat/composer-workflow.tsx`; `components/chat/composer-skill.tsx`; `components/chat/chat-tool-row.tsx`; `components/chat/skill-activity.tsx`; `components/chat/web-read-activity.tsx`; `components/chat/chat-search.tsx`; `components/chat/chat-floating-actions.tsx`; `components/chat/subagent-activity.tsx`; `components/chat/citation-markdown.tsx`; `components/chat/quick-actions-manage.tsx`; `components/chat/chat-operation-panel.tsx`; `components/chat/quick-actions-pills.tsx`; `components/chat/composer-document.tsx`; `components/chat/web-search-activity.tsx`; `components/chat/chat-share-dialog.tsx`; `components/chat/search-activity.tsx`; `components/auth/two-factor-challenge.tsx`; `components/tabular/tabular-grid.tsx`; `components/tabular/tabular-review-page.tsx`; `components/tabular/tabular-cell-drawer.tsx`; `components/tabular/tabular-document-picker.tsx`; `components/tabular/tabular-share-dialog.tsx`; `components/workflows/workflow-share-dialog.tsx`; `components/workflows/new-workflow-dialog.tsx`; `components/library/preset-catalog.tsx`; `components/library/copy-matter-dialog.tsx`; `components/library/library-page.tsx`; `components/data-views/cells.tsx`; `components/data-views/data-toolbar.tsx`; `components/data-views/floating-action-bar.tsx`; `components/data-views/data-list-page.tsx`; `components/states/list-failure.tsx`; `components/skills/new-skill-dialog.tsx`; `components/skills/skill-share-dialog.tsx`; `components/skills/matter-pinned-skills-card.tsx`; `components/matters/matter-page.tsx`; `components/matters/members-dialog.tsx`; `components/matters/documents/upload-dialog.tsx`; `components/matters/documents/document-status.tsx`; `components/matters/documents/documents-card.tsx`; `components/matters/documents/pdf-viewer.tsx`.

#### Raw `<input>` files — 16

`modules/docx-editor/comments-pane.tsx`; `components/organizations/organization-settings.tsx`; `components/chat/quick-actions-manage.tsx`; `components/chat/chat-operation-panel.tsx`; `components/auth/account-security.tsx`; `components/tabular/tabular-column-dialog.tsx`; `components/tabular/tabular-new-review-page.tsx`; `components/tabular/tabular-cell-drawer.tsx`; `components/tabular/tabular-share-dialog.tsx`; `components/tabular/tabular-rerun-dialog.tsx`; `components/library/preset-catalog.tsx`; `components/library/copy-matter-dialog.tsx`; `components/library/library-page.tsx`; `components/folders/move-to-dialog.tsx`; `components/matters/documents/upload-dialog.tsx`; `components/matters/documents/pdf-viewer.tsx`.

#### Raw `<select>` files — 7

`modules/docx-editor/editor-shell.tsx`; `components/settings/audit-settings.tsx`; `components/chat/quick-actions-manage.tsx`; `components/tabular/tabular-column-dialog.tsx`; `components/tabular/tabular-share-dialog.tsx`; `components/workflows/workflow-share-dialog.tsx`; `components/skills/skill-share-dialog.tsx`.

#### Raw `<textarea>` files — 3

`modules/docx-editor/comments-pane.tsx`; `components/tabular/tabular-column-dialog.tsx`; `components/tabular/tabular-cell-drawer.tsx`.

#### Primitive file lists

- `Input` — 26 files: `components/organizations/organization-settings.tsx`; `components/organizations/invitations.tsx`; `components/settings/retention-settings.tsx`; `components/settings/audit-settings.tsx`; `components/settings/profile-settings.tsx`; `components/settings/settings-matters.tsx`; `components/settings/usage-settings.tsx`; `components/chat/chat-search.tsx`; `components/chat/chat-rename-dialog.tsx`; `components/chat/quick-actions-manage.tsx`; `components/chat/chat-share-dialog.tsx`; `components/auth/form-input.tsx`; `components/platform/platform-field.tsx`; `components/workflows/workflow-detail-page.tsx`; `components/workflows/workflow-share-dialog.tsx`; `components/workflows/new-workflow-dialog.tsx`; `components/skills/new-skill-dialog.tsx`; `components/skills/skill-share-dialog.tsx`; `components/skills/skill-detail-page.tsx`; `components/skills/matter-pinned-skills-card.tsx`; `components/matters/new-matter-dialog.tsx`; `components/matters/members-dialog.tsx`; `components/matters/matter-settings-dialog.tsx`; `components/matters/documents/document-action-dialogs.tsx`; `components/matters/documents/version-action-dialogs.tsx`; `components/matters/documents/documents-card.tsx`.
- `Select` — 4 files: `components/organizations/members.tsx`; `components/organizations/invitations.tsx`; `components/data-views/paged-footer.tsx`; `components/matters/members-dialog.tsx`.
- `Textarea` — 10 files: `components/settings/memory-settings.tsx`; `components/memory/memory-form.tsx`; `components/chat/chat-view.tsx`; `components/chat/placeholder-highlight-textarea.tsx`; `components/workflows/workflow-detail-page.tsx`; `components/workflows/new-workflow-dialog.tsx`; `components/skills/new-skill-dialog.tsx`; `components/skills/skill-detail-page.tsx`; `components/matters/matter-page.tsx`; `components/matters/documents/documents-card.tsx`.
- `Dialog` — 25 files: `components/settings/settings-matters.tsx`; `components/settings/settings-dialog.tsx`; `components/chat/chat-rename-dialog.tsx`; `components/chat/quick-actions-manage.tsx`; `components/chat/chat-share-dialog.tsx`; `components/shell/organization-menu.tsx`; `components/tabular/tabular-cost-dialog.tsx`; `components/tabular/tabular-rerun-dialog.tsx`; `components/workflows/workflow-share-dialog.tsx`; `components/workflows/new-workflow-dialog.tsx`; `components/library/preset-catalog.tsx`; `components/library/copy-matter-dialog.tsx`; `components/platform-console/provision-dialog.tsx`; `components/platform-console/invite-dialog.tsx`; `components/folders/move-to-dialog.tsx`; `components/skills/new-skill-dialog.tsx`; `components/skills/skill-share-dialog.tsx`; `components/matters/matter-page.tsx`; `components/matters/new-matter-dialog.tsx`; `components/matters/members-dialog.tsx`; `components/matters/matter-settings-dialog.tsx`; `components/matters/documents/upload-dialog.tsx`; `components/matters/documents/document-action-dialogs.tsx`; `components/matters/documents/version-action-dialogs.tsx`; `components/matters/documents/documents-card.tsx`.
- `Button` — 91 files; effectively the standard control across most of the app, including all K3 surfaces. The full list is dominated by the same product directories shown above and confirms the issue is not absence of a primitive, but inconsistent use of it.

### 5.2 Empty, loading, and error implementations

| Pattern | Files | Assessment |
|---|---:|---|
| `ui/empty` imports | 7 | Good primitive but only lightly adopted directly. |
| `page-states` (`LoadingState`, `EmptyState`, `ErrorState`, `NoAccessState`) | 28 | Broad but older/flatter visual language. |
| `DataStates` | 13 | Best list-level implementation; follows “failure is not empty.” |
| `ListFailure` | 11 | Strong shared failure row; adoption is incomplete. |
| Skeleton usage | 18 | Good overall direction. |
| Spinner usage | 17 | Used both as progress and inline pending indicator; needs rules. |
| Custom visible/screen-reader “Loading …” text | 34 | Too many ad-hoc formulations. |
| Custom “could not load/unable/failed” copy | 28 | Error language and recovery behavior are fragmented. |

### 5.3 Token and spacing drift

- **Hex literals:** 135 occurrences in 9 files. Many are legitimate token definitions in `globals.css`, but product/component literals include:
  - `components/ui/badge.tsx:15`
  - `components/settings/settings-dialog.tsx:44`
  - `components/chat/markdown-text.tsx:60`
  - `components/chat/chat-search.tsx:294`
  - `components/data-views/cells.tsx:120`
  - `components/data-views/floating-action-bar.tsx:50`
  - `components/matters/documents/pdf-viewer.tsx:502`
- **Tailwind palette colors:** 31 occurrences in 7 files, concentrated in tabular status/citation treatment, usage warnings, document status, and quota messaging.
- **Arbitrary spacing/type values:** 804 occurrences in 136 files. Some are expected in primitives and the data-views kit, but the breadth means product composition is not governed by a small set of semantic layout recipes.
- **Non-`md` responsive variants:** 30 occurrences in 12 files, despite the design system’s single-breakpoint 768px model. Some are primitive internals; product examples include tabular chat panel and upload dialog.

### 5.4 Duplicated components/concepts

Strong dedupe candidates:

1. **Share dialogs:** tabular, workflow, skill, and chat all implement similar recipient/scope/copy/remove concepts separately.
2. **Scope badges:** workflow and skill implementations are nearly identical.
3. **Empty states:** `ui/empty`, `EmptyState`, `DataStates`, `StatusPage`, memory empty, and one-off record not-found states.
4. **Error states:** `ListFailure`, `ErrorState`, raw alerts, toasts, inline microcopy.
5. **Pending buttons:** `PendingButton` is strong, but many async controls still use ad-hoc spinners or no pending treatment.
6. **Identity/member rows:** platform, organization members, invitations, and share pickers implement overlapping identity presentation.
7. **Confirmation/destructive flows:** `ConfirmDialog` and alert dialogs are strong but not universal; organization deletion/account deletion use bespoke patterns.

---

## 6. Positive findings worth preserving

These are real strengths and should not be flattened during remediation:

1. The data-views kit is a serious foundation: semantic tables, mobile row transformation, row labels, count pills, pagination structure, and honest empty/error separation.
2. `DataStates` correctly distinguishes loading, no-results, empty, and failure.
3. Settings uses a deep-linkable dialog model and has a coherent section/navigation architecture.
4. Platform admin record pages are much closer to the intended product standard than the tabular surfaces.
5. Auth’s visual frame, typography, validation, and pending-button mechanics are generally strong.
6. The matrix is virtualized and uses semantic ARIA table roles rather than an unlabeled div soup.
7. Destructive account/organization flows generally include explicit confirmation rather than one-click deletion.
8. Focus restoration is consciously handled in several shell/dialog paths.
9. The product mostly avoids gratuitous colorfulness; red is generally restrained.
10. The codebase contains many thoughtful accessibility comments, showing intent. The problem is incomplete execution, not lack of awareness.

---

## 7. Top 10 fixes, ranked

1. **Implement a real keyboard-operable review grid.** Roving focus, arrow navigation, Enter/F2 edit, Escape, screen-reader labels, and visible shortcut help. This is the largest product/accessibility gap.
2. **Replace all fixed-div tabular overlays with the shared Dialog primitive.** Share, column, picker, and any similar panels must trap focus, close predictably, restore focus, and use an overlay.
3. **Make pagination/filtering truthful in reviews and workflows.** Server totals, real page changes or explicit infinite loading, fixed/server facets, and no fake disabled pager.
4. **Normalize async failure behavior for the review detail stream and export actions.** SSE reconnect/error state, extracted-value merge, visible export failure, and action errors near their controls.
5. **Extract one share-dialog system and one scope badge.** Remove triplicated interaction logic and divergent controls across tabular/workflow/skill.
6. **Replace raw form controls in K3 flows.** Especially tabular new/column/share/cell editing, organization two-factor checkbox, and account deletion confirmation.
7. **Redesign Skills identity and enablement.** Human-readable names as primary labels; safe switch behavior with pending/failure/undo; clear ownership/read-only messaging.
8. **Fix auth disabled states and two-factor onboarding.** Disabled actions must look unavailable while remaining legible; enrollment needs QR-first presentation and recovery codes need a proper save/copy/download flow.
9. **Create semantic verification/status tokens and remove emerald/amber/green hard-coding.** Centralize confidence/status meaning instead of per-surface color improvisation.
10. **Clarify destructive organization/account language.** Replace “crypto-shredding,” job IDs, raw error codes, and exception messages with user-facing consequences and recovery paths, while preserving technical details in an audit/details disclosure.

---

## 8. What I could not verify

1. **Runtime behavior.** I did not run the app, click through it, measure performance, test axe rules, or validate actual screen-reader output. All behavioral findings are code-backed but not runtime-confirmed.
2. **Missing screenshots.** No screenshots were supplied for review detail, sign-in, sign-up, onboarding, two-factor, settings dialog, or platform admin. Findings on those surfaces are code-only.
3. **Dark mode and mobile.** No K3 `-dark` or `-mobile` screenshots were available for these surfaces. Responsive findings are inferred from implementation, not visual evidence.
4. **Actual keyboard behavior in a browser.** The absence of gridcell keyboard handling is clear from the inspected implementation, but focus behavior inside Base UI menus/dialogs and hydration edge cases still needs browser verification.
5. **SSE timing/failure behavior.** I verified missing error handling and incomplete event merging in code, but not the exact user-visible stale states under network interruption.
6. **Backend contract correctness.** I did not verify whether APIs can provide server totals, facet metadata, extracted values in cell events, human-readable skill names, or QR provisioning payloads. Some fixes may require contract work.
7. **Visual contrast.** I did not compute contrast ratios with the final rendered CSS. Token choices generally look intentional, but amber/emerald/hex product overrides need measurement.
8. **Whether every raw element is a violation.** Some raw buttons in composite patterns may be deliberate and acceptable. The census shows consistency risk; each occurrence still needs classification before conversion.
9. **The prior audit’s runtime/test claims.** I independently recomputed the primitive counts and inspected current code. Several prior findings remain valid in this copy — notably raw-control counts, fake pagination, custom tabular dialogs, SSE error handling, cell merge gaps, and hard-coded export copy — but I did not repeat any claim unless corroborated by current source.
10. **Production-readiness of accessibility beyond implementation inspection.** Keyboard operability, focus order, zoom/reflow, motion, reduced-motion behavior, and screen-reader naming need a dedicated runtime audit.
