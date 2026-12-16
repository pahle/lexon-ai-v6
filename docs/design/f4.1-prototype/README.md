# F4.1 prototype: brand v4.1 and chat experience

**Approved by the product owner on 2026-11-18 (revision 14.9); revision 15 adds the F4.2 failure states (2026-11-19); revision 16 adds the data views kit and the F4.3 platform console (approved 2026-11-21); revision 17 adds the F5 tool, question, and approval states (approved 2026-11-24); revision 18 adds the F6 Matters, ethical-wall, and read-only shared-chat states (approved 2026-11-25); revision 19 adds the F7 document states (upload, processing, viewer, versions); revision 20 adds the F7.1 OCR and conversion states; revision 21 adds the F7.2 Library states; revision 22 adds the F8 retrieval and citation states; revision 23 adds the F9 memory states; revision 24 adds the F10 workflow and quick-action states; revision 26 adds the F17 usage, quota, activity, and audit states; revision 27 adds the F18 retention, legal-hold, deletion, and personal-export states; revision 28 adds the F21 skills states; revision 29 adds the F12 subagent delegation states; revision 31 adds the F13 tabular-review states (revision 30 is reserved for parallel F14 work).** This is the visual
target for [F4.1](../../briefs/F4.1-brand-refresh.md). Screens are built **1:1**
with it: layout, sizes, spacing, type, copy, and states. shadcn `base-nova` and
assistant-ui provide structure, behavior, and accessibility (LEX-DS-001 v3.1 §5).
The measured values are written down in LEX-DS-001 v3.1 §5.5, and the fidelity
gate is in §5.6.

- `source/prototype.html`: the clickable prototype, self-contained (fonts and
  marks embedded). Open it in a browser and pick a state; switch Desktop/Mobile
  and Light/Dark. Add `?shot=1` to hide the picker, `&m=1` for mobile,
  `&theme=dark` for dark, and `#<state>` for the state, for example
  `prototype.html?shot=1&m=1&theme=dark#chat-edit`. It is a design artifact;
  build the product from shadcn and assistant-ui, styled to match it.
- `source/prototype.src.html`: the same markup, CSS, and script as
  `prototype.html` without the embedded fonts and marks (about 110 KB instead of
  380 KB). **Read this file for values**; open `prototype.html` to view states.
- Regenerating `prototype.html` from `prototype.src.html`: the html is the src
  with nine placeholders substituted — `__FONT_INTER__`, `__FONT_GARAMOND__`,
  `__FONT_GARAMOND_IT__`, `__FONT_BONUM__`, `__FONT_BONUM_B__` (base64 woff2 in
  the `@font-face` urls), `__MONO__`, `__WM_INK__`, `__WM_WHITE__` (data urls in
  the first script line). `__DOCK__` is a runtime token of the prototype's own
  script — never substitute it. Extraction must align the committed src/html
  pair and verify the roundtrip byte-for-byte: the Garamond regular/italic
  `@font-face` blocks share a context prefix, so naive context matching grabs
  the wrong values and corrupts the script (F7.1 lesson, 2026-12-06).
- `screens/r14/<state>-<d|m>[-dark].png`: every state of the current
  revision at 1440×900 (`d`) and 390×844 (`m`), light and dark (716 files).
  The folder keeps its name; it always holds the current revision.
- `screens/fm-strip.png`, `screens/finish-strip.png`: the thinking indicator.
- The numbered PNGs in `screens/` (`00-personal.png` to `51-mobile-dark.png`)
  are revision 12, kept for history. Revision 14 supersedes them.
- Tokens: LEX-DS-001 §2.

## States

State names are the F4.1 visual capture ids. Each capture is compared with the
state of the same name. Workspace-level Library states are listed in the Shell row.

| Group     | States                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth      | `sign-in`, `sign-in-field-errors`, `sign-in-form-alert`, `sign-in-pending`, `sign-up`, `forgot-password`, `forgot-password-sent`, `reset-password`, `reset-password-invalid`, `verify-email`, `two-factor`, `accept-invitation`, `accept-invitation-declined`, `accept-invitation-unavailable`, `admin-setup`, `admin-setup-activate`, `admin-setup-unavailable`, `onboarding`, `onboarding-invitations`, `onboarding-team`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Status    | `not-found`, `organizations-not-found`, `workspace-error`, `platform-no-access`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Shell     | `shell-personal`, `shell-team`, `organization-switcher-open`, `user-menu-open`, `recent-menu`, `sidebar-collapsed`, `mobile-sheet-open`, `recent-load-failed`, `library-files`, `library-templates`, `library-firm-files`, `library-folder`, `library-folder-empty`, `library-folder-create`, `library-folder-rename`, `library-folder-delete`, `library-move-dialog`, `library-copy-matter`, `library-presets`, `library-search`, `library-upload-collision`, `library-bulk-selected`, `library-drag`, `library-depth-refused`, `workflows-catalog-populated`, `workflows-catalog-empty`, `workflow-detail-readonly`, `workflow-detail-editor`, `workflow-new`, `workflow-share-dialog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Skills    | `skills-catalog-populated`, `skills-catalog-empty`, `skill-detail-readonly`, `skill-detail-editor`, `skill-new`, `skill-share-dialog`, `matter-pinned-skills`, `chat-skill-picker`, `chat-composer-skill-chips`, `chat-skill-activity`, `chat-skill-reference-expanded`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Reviews   | `tabular-reviews-list`, `tabular-review-cost-estimate`, `tabular-review-grid-running`, `tabular-review-cell-drawer`, `tabular-review-manual-edit-confirm`, `tabular-review-chat-panel`, `tabular-review-share-dialog`, `tabular-review-export-ready`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Chat      | `chat-new`, `chat-starter-pill`, `chat-deep-thinking`, `chat-thinking`, `chat-streaming-scroll`, `chat-reasoning-collapsed`, `chat-reasoning-open`, `chat-answer-actions`, `chat-copied`, `chat-copy-failed`, `chat-feedback`, `chat-edit`, `chat-branch`, `chat-stopped`, `chat-error`, `chat-reconnecting`, `chat-composer-running`, `chat-thread-loading`, `chat-floating-menu`, `chat-rename`, `chat-delete`, `chat-tool-activity`, `chat-tool-expanded`, `chat-tool-running`, `chat-tool-failed`, `chat-question`, `chat-question-multi`, `chat-question-text`, `chat-question-select`, `chat-question-answered`, `chat-question-dismissed`, `chat-approval`, `chat-approval-approved`, `chat-approval-rejected`, `chat-approval-expired`, `chat-citation-verified`, `chat-citation-unverified`, `chat-citation-ocr-warning`, `chat-citations-multiple`, `chat-search-activity`, `chat-search-activity-expanded`, `chat-search-activity-zero-coverage`, `chat-composer-document-selected`, `chat-memory-approval-add`, `chat-memory-approval-update`, `chat-slash-menu-open`, `chat-composer-workflow-chip`, `chat-workflow-applied`, `chat-quick-actions`, `quick-actions-manage`, `chat-subagents-running`, `chat-subagents-parallel`, `chat-subagents-completed`, `chat-subagents-expanded`, `chat-subagents-partial`, `chat-subagents-failed`, `chat-subagents-cancelled`, `chat-subagents-history`, `chat-web-search-running`, `chat-web-search-activity`, `chat-web-search-expanded`, `chat-web-search-error`, `chat-web-page-reading`, `chat-web-page-read`, `chat-quota-warning`, `chat-quota-blocked` |
| Chats     | `chats-history`, `chats-search`, `chats-no-results`, `chats-empty`, `chats-loading`, `chats-load-failed`, `chats-waiting`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Matters   | `matters-list`, `matters-empty`, `matter-new`, `matter-owner`, `matter-viewer`, `matter-instructions-edit`, `matter-members`, `matter-delete`, `matter-legal-hold`, `matter-legal-hold-override`, `matter-chat`, `matter-chat-readonly`, `settings-matters`, `settings-matters-restrict`, `chat-share`, `chat-shared-readonly`, `chats-shared`, `matter-personal`, `matter-documents-empty`, `matter-documents-ready`, `matter-documents-processing`, `matter-documents-viewer`, `matter-documents-folders`, `document-upload-empty`, `document-upload-progress`, `document-upload-refusals`, `document-upload-duplicate`, `document-pdf-viewer`, `document-pdf-low-text`, `document-versions`, `document-docx-preview-unavailable`, `matter-documents-ocr`, `document-pdf-ocr-running`, `document-pdf-ocr-low-confidence`, `document-image-viewer`, `document-docx-preview`, `document-preview-preparing`, `document-delete`, `document-legal-hold`, `document-legal-hold-blocked`, `document-not-found`, `document-viewer-citation-jump`, `matter-memory-populated`, `matter-memory-readonly`, `matter-memory-empty`, `matter-memory-disabled`                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Settings  | `settings-profile`, `settings-appearance`, `settings-security`, `settings-members`, `settings-invitations`, `settings-general`, `settings-profile-save-failed`, `settings-members-load-failed`, `settings-memory-populated`, `settings-memory-empty`, `settings-memory-disabled`, `settings-memory-edit`, `settings-memory-add`, `settings-memory-clear-confirm`, `settings-usage-admin`, `settings-usage-warning`, `settings-usage-exceeded`, `settings-usage-member`, `settings-usage-unlimited`, `settings-usage-loading`, `settings-usage-error`, `settings-my-activity`, `settings-my-activity-empty`, `settings-my-activity-loading`, `settings-my-activity-error`, `settings-my-activity-export`, `settings-org-audit`, `settings-org-audit-actor`, `settings-org-audit-empty`, `settings-org-audit-loading`, `settings-org-audit-error`, `settings-audit-export-ready`, `settings-retention-admin`, `settings-retention-unlimited`, `settings-retention-warning`, `settings-retention-held`, `settings-retention-member`, `settings-retention-loading`, `settings-retention-error`, `settings-retention-execution-error`, `settings-personal-export`, `settings-personal-export-ready`, `settings-personal-export-loading`, `settings-personal-export-error`, `settings-personal-export-expired`, `settings-account-delete`, `settings-org-delete`, `settings-org-delete-running`, `settings-org-delete-error`, `toast-success`, `settings-features`, `settings-features-off`                                                                                                                               |
| Platform  | `platform-accounts`, `platform-accounts-search`, `platform-accounts-filtered`, `platform-accounts-row-menu`, `platform-accounts-no-results`, `platform-accounts-loading`, `platform-accounts-error`, `platform-accounts-invitations`, `platform-account-invite`, `platform-account-detail`, `platform-account-unverified`, `platform-account-disabled`, `platform-account-disable`, `platform-account-sign-out`, `platform-organizations`, `platform-organizations-empty`, `platform-organizations-loading`, `platform-organizations-error`, `platform-organization-provision`, `platform-organization-provisioning`, `platform-organization-active`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Indicator | `indicator` (the thinking indicator at preview and actual size)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Revision 31 (F13 tabular review): drawn for owner review, not yet approved

Eight states for [F13](../../briefs/F13-tabular-review.md), drawn from the brief
and the STOP (a) candidate design
`docs/superpowers/specs/2026-12-16-f13-tabular-review-design.md`. Revision 30
is reserved for the parallel F14 slice. The 32 views (8 states × desktop/mobile ×
light/dark) are listed in `docs/references/F4.1-visual/index.json` under
`planned` until the slice builds them; `PROTOTYPE_REVISION` in
`scripts/visual-compare-prototype.mjs` names revision 31. `docs/specs/LEXON-03-DESIGN-SYSTEM.md` v3.7 carries the matching proposed design-system amendment for this new matrix pattern.

- **Review list** (`tabular-reviews-list`): the data-views list composes
  matter, standalone, and shared reviews with scope, matrix size, status,
  updated time, role, search/facets, pagination, and mobile rows.
- **Pre-run estimate** (`tabular-review-cost-estimate`): the run confirmation
  names 50 × 20, approximately 50 calls, the cost range, quota admission,
  splitting behavior, cancellation, and manual-edit protection before anything
  is enqueued.
- **Populated live grid** (`tabular-review-grid-running`): a real 50-row ×
  20-column static matrix (1,000 cells) with the document column pinned,
  horizontal overflow, mixed `pending`/`running`/`done`/`error`/`stale` states,
  icon-plus-text status cues, citation count pills, and two visibly manual
  cells.
- **Cell detail and citations** (`tabular-review-cell-drawer`): the selected
  cell drawer shows the typed value, reviewer note, concise reasoning, manual
  edit/retry actions, verified citations, low-confidence OCR status, and an
  open-at-citation action.
- **Manual edit and stale confirmation** (`tabular-review-manual-edit-confirm`):
  re-run copy says exactly how many stale/failed cells execute, states that
  done cells are not repeated, and makes preservation of the two manual edits
  an explicit checked choice rather than a hidden default.
- **Tabular chat side panel** (`tabular-review-chat-panel`): the table-scoped
  chat answers a cross-document synthesis question with matching-cell chips,
  citation pills, verification caution, and a composer that states its bounded
  table-plus-documents context.
- **Within-organization sharing** (`tabular-review-share-dialog`): viewer and
  editor roles use the established share pattern and explicitly rule out
  cross-organization sharing.
- **XLSX export state** (`tabular-review-export-ready`): the asynchronous
  export completion card names the workbook, size, 15-minute expiry, audit
  treatment, download action, and dismiss action.

## Revision 29 (F12 subagents): drawn for owner review, not yet approved

Eight states for [F12](../../briefs/F12-subagents.md), drawn from the brief and the
approved design `docs/superpowers/specs/2026-12-14-f12-subagents-design.md`. Their
32 views (8 states × desktop/mobile × light/dark) are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds
them; `PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names
revision 29. Revision 28 is the F21 skills prototype documented below.

- **Parallel and running delegation** (`chat-subagents-running`,
  `chat-subagents-parallel`): a compact group names how many subagents started,
  with each row exposing title, effort, live step summary, and queued overflow.
- **Completed inspection** (`chat-subagents-completed`,
  `chat-subagents-expanded`): collapsed rows expose outcome and step count; the
  expanded panel exposes the exact task, bounded activity summary, and returned
  brief Markdown without implying write, question, or nested-delegation powers.
- **Honest terminal outcomes** (`chat-subagents-partial`,
  `chat-subagents-failed`, `chat-subagents-cancelled`): partial briefs say they
  stopped at the limit, failures say they could not finish, and cancellation says
  delegated work stopped rather than silently continuing.
- **Reload/history** (`chat-subagents-history`): the same canonical rows render
  after reload without live-only chrome.

## Revision 28 (F21 skills): drawn for owner review, not yet approved

Eleven new states for [F21](../../briefs/F21-skills.md), drawn from the brief
and the approved design `docs/superpowers/specs/2026-12-14-f21-skills-design.md`.
Their 44 views (11 states × desktop/mobile × light/dark) are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds
them; `PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names
revision 28.

- **Skills catalog** (`skills-catalog-populated`, `skills-catalog-empty`):
  sidebar navigation beside Workflows, scope tabs, search, per-user enabled
  toggles, built-in/organization/personal scope badges, duplicate and delete
  row actions, and the honest empty state.
- **Skill detail and editor** (`skill-detail-readonly`, `skill-detail-editor`):
  built-in read-only detail with duplicate/raw export actions; custom editor
  with frontmatter fields, Markdown body, reference file list, add/edit/delete
  affordances, save/share/duplicate/delete actions, and copy making clear that
  `allowed-tools` is ignored for safety.
- **Creation and sharing** (`skill-new`, `skill-share-dialog`): personal or
  organization visibility, exact lowercase-hyphenated name guidance, SKILL.md
  paste/create flow, organization sharing with viewer/editor roles, immediate
  revocation copy, and member-only share constraints.
- **Matter pinned skills** (`matter-pinned-skills`): a matter settings panel
  with pin/unpin, count `3 / 8`, and copy explaining that pins rank the catalog
  but do not inject skill bodies into every run.
- **Chat composer** (`chat-skill-picker`, `chat-composer-skill-chips`): skill
  picker popover with scope badges and the four-skill cap, plus multi-skill
  chips beside the workflow chip with removal affordances.
- **Assistant activity** (`chat-skill-activity`,
  `chat-skill-reference-expanded`): compact `Loaded skill` and `Read reference`
  rows, and an expanded detail that shows only metadata (name, scope, path,
  load result), never hidden skill body content.

## Revision 27 (F18 retention, deletion, legal hold, and personal export): drawn for owner review, not yet approved

Twenty-one new states for [F18](../../briefs/F18-retention-deletion-export.md), drawn
from the brief and the approved design
`docs/superpowers/specs/2026-12-13-f18-retention-deletion-export-design.md`. Their
84 views (21 states × desktop/mobile × light/dark) are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds
them; `PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names
revision 27. Revision 25 remains reserved for the parallel F11 prototype work.

- **Organization Retention** (`settings-retention-admin`,
  `settings-retention-unlimited`, `settings-retention-warning`,
  `settings-retention-held`, `settings-retention-member`,
  `settings-retention-loading`, `settings-retention-error`,
  `settings-retention-execution-error`): independent conversation, document, and
  AI-result periods with unlimited as the honest default, owner/admin editing,
  member read-only presentation, loading/error states, the seven-day itemized
  deletion warning, held-but-visible items, and an idempotent execution-failure
  state that does not claim partial cleanup was impossible.
- **Legal hold** (`matter-legal-hold`, `matter-legal-hold-override`,
  `document-legal-hold`, `document-legal-hold-blocked`): matter and document hold
  creation with an optional product-visible basis note, organization owner/admin
  override copy that explicitly promises metadata-only audit treatment, and an
  honest blocked-delete dialog naming who can lift the hold.
- **Personal data export** (`settings-personal-export`,
  `settings-personal-export-ready`, `settings-personal-export-loading`,
  `settings-personal-export-error`, `settings-personal-export-expired`):
  account-scoped export copy that excludes foreign organization content and key
  material, asynchronous build state, authenticated ZIP download, audit-download
  disclosure, and the 15-minute completion-anchored expiry.
- **Account and organization deletion** (`settings-account-delete`,
  `settings-org-delete`, `settings-org-delete-running`,
  `settings-org-delete-error`): immediate account deletion copy that preserves
  organization work; organization deletion with export-first choice, typed-name
  confirmation, irreversible acknowledgment, crypto-shredding progress, and a
  fail-closed verification-error state.

## Revision 26 (F17 usage, quotas, activity, and audit): approved by the owner

Twenty new states for [F17](../../briefs/F17-usage-quotas-audit.md), drawn from the
brief and the approved design `docs/superpowers/specs/2026-12-12-f17-usage-quotas-audit-design.md`
on top of revision 24. Revision 25 is reserved for the parallel F11 prototype work. Their 80
views (20 states × desktop/mobile × light/dark) are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds them;
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names revision 27.

- **Organization Usage** (`settings-usage-admin`, `settings-usage-warning`,
  `settings-usage-exceeded`, `settings-usage-member`, `settings-usage-unlimited`,
  `settings-usage-loading`, `settings-usage-error`): a settings section with the
  exact current-month credit total, an explicit 80% warning and 100% block scale,
  owner/admin monthly-budget editing, member read-only copy, unlimited state, and
  loading/error states. Copy states that usage is exact provider cost metadata and
  that no prompts, documents, or message content enter the usage ledger.
- **My activity** (`settings-my-activity`, `settings-my-activity-empty`,
  `settings-my-activity-loading`, `settings-my-activity-error`,
  `settings-my-activity-export`): a personal cross-organization audit list with
  type/outcome/date filters, cursor-style load-more pagination, ids-plus-metadata
  rows, empty/loading/error states, and asynchronous export request/download-ready
  cards with the 15-minute expiry made visible.
- **Organization Audit** (`settings-org-audit`, `settings-org-audit-actor`,
  `settings-org-audit-empty`, `settings-org-audit-loading`,
  `settings-org-audit-error`, `settings-audit-export-ready`): owner/admin audit
  search with actor selection constrained to organizations the caller administers,
  append-only/content-free explanatory copy, filters, pagination, and asynchronous
  CSV export status.
- **Run admission quota UX** (`chat-quota-warning`, `chat-quota-blocked`): an
  80–99% warning is a non-blocking status panel above a usable composer; at 100%+
  the typed blocking state explains that only new runs are blocked, in-flight runs
  finish, and the remedy is an owner/admin budget increase or the next UTC month.
  The blocked composer is disabled rather than hiding the reason.

## Revision 17 (F5 tools and approvals): approved by the owner on 2026-11-24

Fifteen new states for [F5](../../briefs/F5-tools-approvals.md), drawn from the
brief's contracts on top of revision 16 (two added on 2026-11-24 with F5 decision 8). Their 60 views are listed in
`docs/references/F4.1-visual/index.json` `pending`. The lead line above and
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` name revision 17
as current.

- **Interaction model** (F5 brief decision 7): tool rows follow the
  assistant's text; pending questions and approvals are panels docked above
  the composer; decided ones leave a compact record in the thread; the
  composer stays usable.
- **Tool activity row** (`chat-tool-activity`, `chat-tool-expanded`,
  `chat-tool-running`, `chat-tool-failed`): one muted line after the text,
  with the tool icon, what the tool did with its key result, and a chevron;
  no border. Expanded, it shows Input and Result as fields on `muted`
  blocks. Running shows a shimmering present-tense label while the header
  keeps the live mark; failed shows the alert icon and "Couldn’t calculate
  the deadline", and the answer continues.
- **Question panel** (`chat-question`): docked above the composer: the
  question, numbered option rows with a one-line description, a "Write
  another answer" row, the expiry time, and "Answer in chat instead" (also
  the close button). The composer placeholder reads "Or reply in your own
  words…". With several questions (`chat-question-multi`), the top right
  shows Previous, "2 of 3", Next and the close button, the chosen option
  carries a check, and the footer adds "Skip this question". Answered and
  dismissed (`chat-question-answered`, `chat-question-dismissed`) leave a
  small bordered record: each question, then its answer, "Skipped", or
  "Answered in chat".
- **Question kinds** (F5 decision 8, `chat-question-text`,
  `chat-question-select`): a text-only question shows one text field under
  the question; a select-all-that-apply question shows "Select all that
  apply" under the question and checkbox rows (checked rows use `red-text`)
  instead of numbered rows, plus the "Write another answer" row. Neither
  answers on one click: the footer adds a primary Next (Send on the last
  question), and Enter in the text field acts as Next. On mobile the footer
  drops "Answer in chat instead" (the close button does the same), so Skip
  and Next fit. The example is a five-question NDA intake.
- **Approval panel** (`chat-approval`): "Lexon wants to rename this chat",
  the current and new title on a `muted` block, then the expiry time on the left and Reject (Esc) and Approve (Ctrl+Enter) side by side on the right. Approved, rejected and expired
  (`chat-approval-approved`, `chat-approval-rejected`,
  `chat-approval-expired`) leave one line like a tool row; Approved is
  muted and also renames the chat in the header and in Recent. Rejected,
  expired and a failed tool row use `red-text`, so a non-outcome is easy to
  spot.
- **Waiting for you** (`chat-question`, `chat-approval`, `chats-waiting`):
  a `tint` pill with a dot after the assistant's text, a dot on the chat in
  Recent, and the same pill on the chat's row in Chats.

## Revision 18 (F6 Matters and the ethical wall): approved by the owner on 2026-11-25

Sixteen new states for [F6](../../briefs/F6-projects-ethical-wall.md), drawn
from the brief on top of revision 17. Their 64 views are listed in
`docs/references/F4.1-visual/index.json` `planned`.

- **Matters in the sidebar** (all F6 states): a Matters group (briefcase
  icon) between the Assistant and Platform groups and Recent, listing the
  most recent matters, then "All matters". It appears only in the F6
  states; earlier states keep the old sidebar.
- **Matters list** (`matters-list`, `matters-empty`, `matter-new`): the
  data views kit list with the All / Owned by me / Shared with me filter,
  the kit empty state, and the New matter dialog (name, client/matter
  number, practice area).
- **Matter page** (`matter-owner`, `matter-viewer`,
  `matter-instructions-edit`, `matter-personal`): the matter name as page
  title with its number and practice area, an avatar stack with a Members
  button, the project composer, a Chats list, and an Instructions card that
  holds the matter instructions (edit mode shows the 8,000-character
  counter). A viewer (`matter-viewer`) sees a muted note instead of the
  composer and no management actions; the personal workspace
  (`matter-personal`) shows the same page without Members. On mobile the
  instructions stack above the chats, collapsed to three lines.
- **Members and restriction** (`matter-members`, `settings-matters`,
  `settings-matters-restrict`): the members dialog with an add row, role
  selects, and a row for a member restricted by the organization (muted
  name plus "Access restricted by your organization", see revision 18.1);
  the organization settings Matters section listing every matter with its
  restricted count; and the restrict-access dialog that warns that only
  owners and admins can lift a restriction.
- **Matter chats** (`matter-chat`, `matter-chat-readonly`): the chat keeps
  its normal thread but the header shows the matter as a link chip before
  the chat title; a viewer gets the muted read-only composer bar.
- **Chat sharing** (`chat-share`, `chat-shared-readonly`,
  `chats-shared`): the Share chat dialog explaining that recipients can
  only read, the read-only thread view for a recipient, and the Shared with
  me filter on the Chats page.
- **Delete** (`matter-delete`): the alert dialog naming the matter and how
  many chats are deleted with it.

## Revision 18.1 (2026-11-27): owner rulings from the F6 implementation review

Two owner decisions made while comparing the F6 captures with revision 18.
No state was added or renamed.

- **Restricted member row** (`matter-members`): the row is no longer dimmed
  as a whole. Dimming the whole row put the name, the secondary line and the
  avatar below the 4.5:1 contrast minimum. The name now uses the muted text
  color, and the secondary line "Access restricted by your organization"
  carries the meaning.
- **Last activity dates** (`matters-list`, the matter page states,
  `matter-delete`, `matter-new`): the matter tables use the same absolute
  format as the Chats page and Recent: the time for today, "Yesterday", then
  the date ("Nov 12"). Relative times ("2 hours ago") are no longer used in
  these tables.

## Fixtures shown

- User: Ayu Wardani, Senior Associate, `ayu@hukum-nusantara.co.id`.
- Team: Hukum Nusantara (`HN`, 3 members: Ayu Wardani as owner, Rizky Pratama
  as admin, Sari Wibowo as member); other organization: Pro Bono Clinic.
- Chat: "Syarat sah perjanjian (Pasal 1320)" with the question and answer shown
  in the states; Recent lists the six chats in `chats-history`.
- Platform administrator: Dimas Prasetyo; provisioning organizations Harbor
  Legal Partners, Sinar Hukum, and Kantor Hukum Wibowo.
- F6: organization Kantor Hukum Adil (`KA`, 6 members): Dewi Lestari as
  admin; Andi Wijaya, Rina Kusuma, Budi Santoso, and Citra Ayu as members;
  Eko Prasetyo restricted from the first matter. Five matters under
  Matters; the personal workspace shows "Kontrak sewa ruko Tebet".

## Decisions in revision 14 (owner review round 4)

- One wordmark on auth pages, in the form column; the Night cover has the rule,
  tagline, statement, and domain only. No icon tile above auth titles.
- Every page uses a pattern: auth frame, status page, list page, settings
  dialog, platform page (LEX-DS-001 §5.5).
- Chat header shows the full chat title next to the sidebar trigger, on
  desktop and mobile.
- Sidebar: the team tile, the Assistant icon, and the user avatar keep the same
  position when the sidebar collapses. No "Tools" label; "Recent" is the only labeled group. Platform shows
  only to platform administrators.
- Answer actions are icon-only; stopped and reconnecting are status lines; a
  failure is one error row; edit Cancel and Save sit below the box.
- Toasts appear at the top right, never over the composer.
- Platform pages keep today's functions (provisioning, account status) in the
  platform page pattern; F4.3 replaces them with Accounts and Organizations.

## Revision 14.3 (2026-11-18): auth flows as F4 delivered them

Revision 14 drew four auth flows that Lexon does not have. They now show
today's behavior (the brief: behavior stays as F4 delivered it):

- Onboarding has three steps: display name, pending invitations, then create a
  team or start on your own (`onboarding-team`).
- Reset password has one New password field.
- Accept invitation shows Accept and Decline with no organization details, and
  Sign in or create an account for the wrong account; `accept-invitation-declined`
  added.
- Administrator setup is sign in or create the setup account, then email and
  two-step verification, then `admin-setup-activate`.

## Revision 14.5 (2026-11-18): owner decisions during round 4

Drawn from the round-4 code on `f4.1-brand-refresh`, not from memory:

- Settings → Security: Password ("Last changed …"), Email with Change email,
  Two-step verification with Recovery codes and Manage, "Where you are signed
  in" with Sign out other sessions; each session shows the device, "This
  device", and "Active now" or "Signed in N days ago". No location.
- Settings → Members: a Leave organization button below the list.
- Chats: date groups Today, Yesterday, Previous 7 days, Previous 30 days, then
  months; the Nov 4 chats sit under Previous 30 days, and search shows the same
  dates.
- Composer: grows with its text up to 200px (mobile 144px), then scrolls inside.
- Mobile: Copy and Edit under a user message stay visible (no hover on touch).
- Editing a message keeps the action row under the muted answer.

## Revision 14.6–14.9 (2026-11-19)

- chat-error: the answer header keeps "Thought for N seconds" when the
  thinking duration was measured before the failure (owner); with no measured
  duration, the mark stays alone.

- Sidebar on one grid (owner): content runs x 16–240; tile, icons, titles and
  avatar share the left edge; chevron glyphs, the shortcut and ⋯ share the
  right edge. The collapsed rail is 64px so the tile and avatar never move.

- Auth wordmark 96px on desktop and 88px on mobile, down from 128px (owner).

- Mobile auth: the wordmark stays at the top and the form block is centered
  vertically in the remaining height (owner).
- User message Copy and Edit are hidden while an answer is thinking, streaming,
  or reconnecting, as the app already does.

## Revision 15 (2026-11-19): F4.2 failure states

The product owner approved these states in the F4.2 spec review. LEX-DS-001 v3.2 records their values.

- `chat-copy-failed`: Copy shows the alert icon and the tooltip "Could not copy". The next click tries again.
- `chat-composer-running`: the user tried to send while an answer was arriving. The disclaimer line reads "Wait for the answer to finish, or stop it."
- `chat-thread-loading` (changed): the disclaimer line reads "Loading this chat…".
- `recent-load-failed`: Recent shows "We could not load recent chats." with a Try again link.
- `chats-load-failed`: the error row replaces the list.
- `settings-members-load-failed`: the error row replaces the member rows. Invitations, sessions, and platform lists use the same pattern; platform already has `platform-provisioning-error`.
- `settings-profile-save-failed`: the form alert sits above the fields. The typed value ("Partner") is kept, and Save stays enabled. Organization General uses the same pattern. Appearance is saved on the device only (`next-themes`), so it cannot fail to save.
- `chat-streaming-scroll` and `chat-reconnecting` (changed): scroll-to-latest now sits 12px above the composer box. In revision 14 it covered the top of the composer on mobile and touched it on desktop. This fixes a revision 14 defect.
- On mobile, the tooltip of the first answer action aligns with the button's left edge.

## Revision 16 (2026-11-21): data views kit and the F4.3 platform console

Revision 16 adds the **data views kit** (LEX-DS-001 v3.3 §5.7): one list page and one record page that every list and record in Lexon reuses. The **kit pages** show every part, one page per family, under a Kit group in the sidebar: `#kit-table`, `#kit-detail`, `#kit-states`, and `#kit-overlays` (`#kit` opens Table). They are references, not capture states. A new family of shared parts (for example forms) gets its own kit page when it is approved.

- **List page:**
  - tabs with counts;
  - table card with title and count;
  - toolbar with search, facet filters, Reset, Columns, and a primary action;
  - sortable headers;
  - typed cells: identity, text, number and money, status badge, on/off dot, tag, and row menu;
  - selection with a floating action bar;
  - paged footer;
  - empty, no-results, loading, and failure states;
  - mobile rows.
- **Record page:**
  - header with icon actions;
  - stat tiles;
  - related tables;
  - Details aside with copyable ids.
- Every action button carries an icon.

The platform console uses the kit. Every value shown is a field of the F4.3 brief's API contracts. It replaces the revision 14 platform states.

- **Accounts:**
  - tabs for Accounts and Invitations;
  - list with Status and Two-step facets and Joined sorting;
  - search, filtered (facet open), row menu, no results, loading, and failure;
  - Invite account dialog and the Invitations tab;
  - record pages for active, unverified, and disabled accounts;
  - Disable and Sign out everywhere dialogs.
- **Organizations:**
  - list with a State facet;
  - empty, loading, and failure;
  - Provision dialog;
  - provisioning and active record pages; the active page shows members, with the audit note.

## Thinking indicator

One continuous morphing mark, about 20px in the message header, drawn in SVG
with a small amount of script; LEX-DS-001 §5.4 describes it, and the
`indicator` state shows it.

## Revision 23 (F9 Memory): drawn for owner review, not yet approved

Twelve new states for [F9](../../superpowers/specs/2026-12-10-f9-memory-design.md),
drawn from settlement S10 on top of revision 22. Their 48 views are listed in
`docs/references/F4.1-visual/index.json` `planned`.

- **Settings memory management** (`settings-memory-populated`,
  `settings-memory-empty`, `settings-memory-disabled`,
  `settings-memory-edit`, `settings-memory-add`,
  `settings-memory-clear-confirm`): Memory sits in the Account group after
  Security. The heading copy is organization-aware and explicit: personal
  memory is private to the user, and organization owners and admins cannot
  see it. An enable switch controls use and proposals without hiding the
  saved items. Populated rows carry the provenance label and updated date;
  manual items say "Added by you" and chat-approved items say "Approved
  from chat" with the chat title. Add and inline edit use a 500-character
  textarea with a live counter. Clear all is destructive and opens an
  alert dialog that names the exact count.
- **Matter memory card** (`matter-memory-populated`,
  `matter-memory-readonly`, `matter-memory-empty`,
  `matter-memory-disabled`): the card sits with Instructions on the matter
  page, before Instructions so the memory surface is visible in the first
  viewport. It states that matter memory is shared with matter members,
  carries the enable control, count against the 100-item cap, provenance,
  and edit/delete icon actions for owners and editors. A viewer sees the
  same memory content without management controls. Empty and disabled
  states use explanatory copy rather than hiding the surface.
- **Memory approval** (`chat-memory-approval-add`,
  `chat-memory-approval-update`): the F5 docked approval language says
  "Lexon wants to save a memory" or "Lexon wants to update a memory". The
  muted field list names the scope ("Personal memory" in the add state,
  the matter name in the update state), the proposed memory, the optional
  reason, and for updates the struck-through current memory beside the new
  text. Expiry stays left; Reject (Esc) and Approve (Ctrl+Enter) stay
  right. Enter alone never approves. Mobile hides expiry and keyboard
  hints and stacks the fields. Both states keep the composer usable and
  carry the waiting indicator in the thread and sidebar.
- **Decision records**: settlement S10 names only the two pending memory
  approval states. Approved, rejected, and expired memory decisions reuse
  the compact F5 decision-record row language and are not separate r23
  states; this avoids expanding the adjudication matrix beyond the
  settlement while preserving the established record pattern.

## Revision 22 (F8 retrieval and citations): drawn for owner review, not yet approved

Nine new states for [F8](../../briefs/F8-retrieval-citations.md), drawn from the
brief and the approved design
`docs/superpowers/specs/2026-12-09-f8-retrieval-citations-design.md` on top of
revision 21. Their 36 views (9 states ×
desktop/mobile × light/dark) are listed in `docs/references/F4.1-visual/index.json`
under `planned` until the slice builds them. A planned id is still an indexed
view entry — the `planned` list alone is not a valid index — but it has no review
capture, comparison, or approval until the slice builds it.
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names revision 22.
New states carry distinguishing DOM markers (`data-citation-pill`,
`data-citation-unverified`, `data-citation-popover`, `data-citation-verified`,
`data-citation-unverified-note`, `data-citation-ocr-warning`,
`data-search-activity`, `data-search-activity-detail`, `data-coverage-warning`,
`data-citation-page`, `data-citation-highlight`, `data-composer-document-state`,
`data-composer-document`, `data-composer-attach`) so captures can prove the
product really renders them.

The fixture world is one matter chat about the seller warranties in Perjanjian
Jual Beli Tanah. Citation 1 is verified against the agreement; citation 2 is the
hallucination the verification pass catches (the deed says two installments,
never three) and draws its unverified flag in every state, because verification
status is a property of the citation, not of which popover is open; citation 3
is verified against a low-confidence OCR scan of the 2009 deed.

- **Inline citation pills** (`chat-citation-verified`, `chat-citation-unverified`,
  `chat-citation-ocr-warning`, `chat-citations-multiple`): compact numbered
  markers on tint, ink numbers, always `<button>` so they are focusable and
  keyboard-operable. A pill sits directly after the claim it supports and before
  the punctuation, which is glued to the pill so it can never orphan at a line
  start; mid-sentence, end-of-sentence, and adjacent positions share one spacing
  language. The unverified pill never looks verified: red-text number, a small
  alert glyph, and a hairline inset ring in red — red stays reserved for what
  Lexon flags for checking.
- **Citation popover** (`chat-citation-verified`, `chat-citation-unverified`,
  `chat-citation-ocr-warning`): document title row (opens the viewer at the
  citation), page/pasal reference, the quoted passage set in the document font,
  then the verdict. Verified is a quiet positive line in the success tone with a
  check; unverified is red-text with a check-the-source note; a verified citation
  into a low-confidence OCR page adds the amber scan warning line. Never a JSON
  dump. The open pill carries the system focus ring — the keyboard-visible
  control the brief asks for. Popover placement in this static artifact mimics
  floating-ui: centered under the pill, clamped horizontally per viewport, and
  flipped upward on mobile when space runs out; the implementation uses real
  floating-ui behavior.
- **Search activity** (`chat-search-activity`, `chat-search-activity-expanded`):
  the collapsed row is exactly the F5.3 tool-row language — one plain muted line,
  15px search icon, "Searched matter documents" with the key result "12 matches"
  in foreground weight 500, chevron, no border or background. The expanded detail
  is field lists on muted blocks with radius 12: scope, the query and how it was
  interpreted (keywords, article references, abbreviation widening), per-arm match
  statistics with the merged-duplicate total, and coverage counts (indexed, still
  indexing, failed, OCR-incomplete). Never raw SQL, never JSON, never retrieved
  chunk content.
- **Zero-coverage honesty** (`chat-search-activity-zero-coverage`): with zero
  matches and part of the corpus unindexed, a warning-toned coverage note rides
  under the row — "3 of 14 documents are not yet searchable — 2 still indexing,
  1 failed." — and the answer prose carries the interpretation: "This is not
  proof the clause is absent", with a path forward (search again, or attach one
  document). The note is a separate line rather than row-label text so it never
  truncates away on mobile.
- **Viewer citation jump** (`document-viewer-citation-jump`): the F7 viewer
  chrome scrolled so the cited page sits in the frame with the quoted passage
  flashed — the bounding-box highlight is a tint wash with a red ring on the
  white paper, the same in both themes because PDF pages render as the original
  document (owner ruling). The base style is the settled highlight; the flash
  animation pulses and settles (off under reduced motion and in captures). For
  this state the pages keep their natural aspect height so the stage can scroll —
  the compressed fit-to-viewport pages of the other viewer fixtures have no
  scroll position to demonstrate. The scroll target (highlight at the upper
  third) is part of the state definition, applied by `render()`.
- **Composer document chip** (`chat-composer-document-selected`): the selected
  document rides inside the composer box above the text — file glyph, document
  name, remove action — with a quiet note that the full document text is included
  with the message (hidden on mobile, where the chip alone carries it), and a
  paperclip attach action beside the Deep thinking pill. This is the
  single-document full-context path trigger.

## Revision 21 (F7.2 Library): drawn for brief-generator review, not yet approved

Seventeen new states for [F7.2](../../briefs/F7.2-library.md), drawn from the
brief and the design spec on top of revision 20. Their 68 views (17 states ×
desktop/mobile × light/dark) are listed in `docs/references/F4.1-visual/index.json`
under `planned` until the slice builds them. A planned id is still an indexed
view entry — the `planned` list alone is not a valid index — but it has no review
capture, comparison, or approval until the slice builds it.
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names revision 21.

- **Library shell** (`library-files`, `library-templates`, `library-firm-files`):
  the Library sits in the sidebar with Files and Templates. In an organization,
  a segmented Personal / Firm library control uses the established avatar and
  organization-tile ownership language; Personal reads "Private to you", while
  Firm reads as shared with everyone at Kantor Hukum Adil.
- **Folder-aware document table** (`library-files`, `library-folder`,
  `library-folder-empty`, `matter-documents-folders`): the data-views table keeps
  the documents-card columns and row language. Folder rows use the same 32px
  identity tile, a folder glyph, an open chevron, and a second line with the
  direct-child document count; empty folder segments say "No documents yet".
  Breadcrumbs own the depth (`Files / Precedents / Termination`) and folder rows
  precede the documents in that folder. The matter Documents card reuses the
  same rows, with New folder beside Upload documents.
- **Inline folder editing** (`library-folder-create`, `library-folder-rename`):
  create/rename happen in a focused input row in the table, with check and close
  icon actions inline rather than a dialog.
- **Destructive folder delete** (`library-folder-delete`): the confirmation names
  the folder, says there is no trash or restore, and gives the exact impact in a
  red-tinted count block: "3 folders, 17 documents". The confirm action reads
  "Delete permanently".
- **Move and copy** (`library-move-dialog`, `library-copy-matter`): the Move to…
  dialog has a keyboard-operable filterable tree picker, inline New folder, the
  current location disabled, and a destination breadcrumb preview. The copy
  dialog combines matter search, target-folder selection, and the copy contract:
  the original stays in the library and the matter receives an independent v1
  copy through the normal upload pipeline.
- **Presets and retrieval** (`library-presets`, `library-search`): the preset
  catalog is a Templates child page with publisher browsing, preview, download and
  import actions, and independent-copy copy. Filename search is flat across all folders,
  keeps the type facet open with its selected value, and shows each result's
  folder path on the identity second line.
- **Upload, bulk, drag, and depth** (`library-upload-collision`,
  `library-bulk-selected`, `library-drag`, `library-depth-refused`): a top-level
  directory collision offers the exact automatic name `Precedents (2)` or cancel;
  multi-select uses the kit floating action bar with Move to…, Remove from
  folder, and Delete; drag-in-progress highlights the target folder row and names
  it in the drag pill; the depth refusal says plainly that folders can nest up to
  10 levels and that nothing was uploaded.

## Revision 20 (F7.1 OCR and conversion): drawn for owner review, not yet approved

Six new states and five revised states on top of revision 19, drawn from the
[F7.1 brief](../../briefs/F7.1-ocr-conversion.md) and the approved design
`docs/superpowers/specs/2026-12-06-f7.1-ocr-conversion-design.md`. Their 60 views
(15 states × desktop/mobile × light/dark) are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds them;
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names revision 20.
New and revised states carry distinguishing DOM markers (`data-ocr-progress`,
`data-ocr-notread`, `data-ocr-lowconf-notice`, `data-lowconf-page`, `data-image-page`,
`data-rendition-notice`, `data-preview-preparing`, `data-preview-unavailable`,
`data-retry-preview`) so captures can prove the product really renders them.

- **Per-state setup is part of the state definition** (new mechanism in revision 20):
  `render()` applies recorded per-state adjustments after building the screen, and app
  captures replicate them exactly. `matter-documents-ocr` opens scrolled so the
  Documents card sits at the top of the frame — the scroll targets the card's real
  scrollable ancestor and the capture must apply the same before shooting.
- **Documents table with OCR rows** (`matter-documents-ocr`): OCR runs after the
  document is already usable — rows show post-Ready OCR states: reading with page
  progress ("Reading scanned pages — 7 of 20"), waiting for capacity, done with
  low-confidence pages named, stopped at the 500-page limit ("500 of 640 pages
  read"), failed with an editor Retry, and preview-unavailable for a failed Word
  rendition. New input types (PNG, JPEG, TIFF, legacy DOC) appear in the type
  column.
- **Viewer OCR states** (`document-pdf-ocr-running`, `document-pdf-ocr-low-confidence`):
  the document stays open and usable while OCR runs — the running state carries a
  progress notice in the viewer; the low-confidence state names the affected pages
  in the notice and flags the page itself with a verify-against-the-scan marker.
- **Image viewer** (`document-image-viewer`): images view directly in the same
  viewer chrome (single-image page geometry, portrait photo aspect) — zoom and
  fit-width apply; OCR'd image text is searchable.
- **Word preview** (`document-docx-preview`, `document-preview-preparing`): DOCX/DOC
  files view through the PDF rendition with the fidelity notice ("layout may differ
  slightly — download gives you the original"); the preparing state shows conversion
  in progress while the document is already downloadable.
- **Revised r19 states**: `matter-documents-processing` gains the Converting
  pipeline stage for Word files; the upload dialog accepts PNG, JPEG, TIFF, and
  legacy DOC in the drop zone and refusal copy; `document-pdf-low-text` becomes
  the pages-not-read state — the notice names unreadable pages with an editor
  Retry OCR action; `document-docx-preview-unavailable` becomes the failed-rendition
  state with corrected copy and a Retry preview action.
- **Zoom adjudication (approved 2026-12-06)**: the zoom percentage and the page width
  drawn in viewer states are illustrative. The app keeps its F7 zoom behavior (desktop
  opens at the F7 default; mobile opens at fit width per #161/#172); the capture
  comparison treats a zoom-percentage/page-width difference inside the column as the
  existing interactive-zoom category, not as a defect.
- **Owner-ruling alignment (2026-12-04 round)**: PDF pages render as the original
  document — white paper in both light and dark mode; the versions pager is hidden
  on a single page; the upload dialog carries a close X in the header; the
  duplicate-name segmented control defaults to Keep both pressed (already correct
  in r19 — verified, unchanged).

## Revision 19 (F7 documents in matters): drawn for owner review, not yet approved

Fourteen states on top of revision 18. Their 56 views are listed in
`docs/references/F4.1-visual/index.json` under `planned` until the slice builds them;
`PROTOTYPE_REVISION` in `scripts/visual-compare-prototype.mjs` names revision 19.

- **Documents card on the matter page** (`matter-documents-empty`,
  `matter-documents-ready`, `matter-documents-processing`, `matter-documents-viewer`):
  a full-width data table below the chats/instructions split — Name, Type, Size,
  Uploaded by, Uploaded, Version, Status, row menu. Empty state explains the malware
  scan before the first upload. Processing rows carry a spinner with the pipeline
  stage (scanning, validating, extracting); a failed row names its reason with an
  editor Retry action; a blocked row shows the shield and "Malware detected" and
  offers no open/download/retry path. The viewer variant drops the upload action
  and all row menus.
- **Upload dialog** (`document-upload-empty`, `document-upload-progress`,
  `document-upload-refusals`, `document-upload-duplicate`): drop zone with the
  batch limits in the footer (PDF or DOCX, 50 MB per file, 20 files, 500 MB per
  batch); per-file progress bars; refusals name their reason inline (over the
  size limit, unsupported type) without failing the batch; a duplicate name
  offers Keep both or Upload as new version per file.
- **Document viewer** (`document-pdf-viewer`, `document-pdf-low-text`): toolbar
  with first/previous/page-of/next/last navigation and zoom out/percent/zoom
  in/fit-width; the low-text variant carries the "No text on 3 pages" notice and
  shows a scanned-image page.
- **Versions and fallbacks** (`document-versions`,
  `document-docx-preview-unavailable`, `document-delete`, `document-legal-hold`, `document-legal-hold-blocked`, `document-not-found`):
  versions table with the current version tagged; DOCX preview-unavailable panel
  with Download; delete confirmation naming the document; a not-found panel for
  deleted or inaccessible documents.
