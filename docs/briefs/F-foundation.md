# F — Foundation

| Field | Value |
|---|---|
| **Depends on** | Current `main`; runs in parallel with C2 and the vertical parity slices |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §3.2 (authorization), §3.4 (module boundaries), error/HTTP contracts |
| **Stack** | [LEX-TS-001](../specs/LEXON-01-TECHNOLOGY-STACK.md): no new runtime dependency without owner approval |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §2, §3, §5.1, §5.5, §5.7, §6 |
| **Visual target** | No prototype revision. Reuse and repair existing primitives; visual evidence is regression-only |

## Goal

A lawyer in a firm workspace can share a chat, workflow, skill, or tabular
review through the same trustworthy dialog; can tell whether a list is empty,
still loading, filtered to nothing, unavailable because of permission, or
failed; sees one consistent action to recover; and never sees raw backend,
provider, network, or programming machinery. Statuses and page foundations
mean the same thing everywhere.

At the same time, CI becomes evidence the team can trust. The currently
normalized flakes are reproduced, root-caused, and fixed — including the
chat retry/cancel browser test, the retrieval-citations readiness stall, and
the real-evaluation edit-document lane. A failed attempt is never hidden by
adding retries.

F is horizontal infrastructure for the vertical slices. It builds the shared
primitives once, migrates the existing duplicates that would otherwise be
copied further, and leaves feature-specific behavior to its owning slice.

## Users and permissions

All authenticated users benefit. Resource owners and editors can manage
sharing only where the existing resource contract allows it; viewers see
truthful read-only affordances. Chat shares remain read-only. Tabular,
workflow, and skill shares keep their existing viewer/editor semantics.
Organization membership and restriction rules remain authoritative; the
dialog explains restrictions but never bypasses them. No cross-organization
sharing is added.

## Process for this slice (changed after the 2026-12-19 audit)

1. **Behavior first.** No new prototype revision and no new pixel baselines.
   Existing baselines change only where F corrects primitive geometry,
   breakpoint, typography, or status color behavior.
2. **Golden-path gate is blocking.** The scripted flows in acceptance §A are
   run side by side with the reference product. The owner records whether
   Lexon is comparable, with notes, in the integration PR.
3. **Root causes, not masking.** Repeating a test is evidence gathering or
   post-fix verification, never the mechanism that makes CI pass.
4. **Small foundation.** Prefer consolidation and deletion. Do not invent a
   new authorization model, ACL schema, or generic backend share API beyond
   what existing resource contracts require.
5. **Impeccable passes.** Apply craft-floor and clarify before implementation
   settles; apply polish and harden before merge, including keyboard,
   narrow-width, dark-theme, long Indonesian names, and failure states.

## In scope

### CI stability and trustworthy failure evidence

1. **Flake ledger before fixes.** Produce a short root-cause ledger for the
   named instability classes: `chat-thread.spec.ts` retry/cancel, the F8
   `retrieval-citations.spec.ts` shard-2 readiness stall, the real-evaluation
   edit-document lane, the SSE-recovery compositional stall if reproduced,
   and any additional failure proven from recent GitHub Actions logs. Each
   entry classifies the cause as product race, test race, harness/setup,
   resource starvation, or external-service variance. “Unknown” is not an
   accepted terminal classification. (r5 normalized-flakiness finding)
2. **Chat retry/cancel root fix.** Fix the actual ordering or visibility race
   behind the 2026-12-19 shard failure in which the terminal-state test timed
   out waiting for a new run after the retry and hold prompts. The test must
   capture the send response, composer state, tree-poll snapshots, and worker
   hold state on failure, so a recurrence is diagnosable without guesswork.
3. **Retrieval-citations readiness root fix.** Fix the document-pipeline
   progression or test orchestration that leaves the heavyweight retrieval
   fixture waiting in malware scanning/processing until the shard budget is
   consumed. Do not merely raise the timeout or rebalance the shard unless
   measurement proves wall-clock capacity is the sole defect. Failure output
   must include document version state, queue/job progression, and worker
   liveness.
4. **Edit-document evaluation determinism.** Root-cause the real-evaluation
   edit-document failures separately as product behavior, ambiguous eval
   expectations, harness setup, or provider variance. Fixtures, visible
   version IDs, approval state, and anchors are deterministic; provider
   transport/service failure is reported separately from product assertion
   failure. The rubric is not weakened merely to make the lane pass.
5. **No retry masking.** Browser retries remain disabled. CI does not gain
   job-level, test-level, or shell-loop retries for these lanes. Repetition
   belongs in a manual diagnostic/verification lane or local systematic-debug
   evidence, with artifacts retained.

### Conditional document lists without double writes

1. **Single response ownership.** Matter-document and library-document list
   responses are written exactly once. A conditional hit returns 304 with no
   body; a miss returns 200 with the body. Both carry the explicit weak ETag
   and `Cache-Control: no-store`. Nest/Express never attempts a second write
   after `end()`.
2. **One module-neutral conditional-response pattern.** The duplicated
   If-None-Match comparison and response finalization move behind one
   backend-infrastructure boundary, or an equivalently small single-owner
   pattern chosen in brainstorming. Feature modules keep their domain body
   construction; they do not each hand-manage final response lifetime.
3. **Validator correctness.** The ETag continues to represent the exact body
   a client would receive, including resolved display names and pagination
   state. A mutation that can reach the page invalidates it; an invalid or
   mismatched cursor remains a client error, never a crash or stale 304.
4. **Regression proof.** Integration tests cover repeated conditional polls,
   mutation between polls, malformed/multiple/weak entity tags, concurrent
   requests, and API-log absence of `ERR_HTTP_HEADERS_SENT`. Chat-controller
   adoption of the same helper is coordinated with V1/C1 rather than done as
   a conflicting drive-by here.

### One share dialog and one scope badge

1. **Canonical share dialog.** One shared dialog implementation serves chat,
   workflow, skill, and tabular resources through a narrow resource adapter.
   It uses `Dialog`, `Field`, `Input`, `Select`, `Button`, `Spinner`, and the
   canonical states kit. The tabular hand-built overlay disappears. (K3-40)
2. **One interaction grammar.** The dialog has a resource-specific title and
   one plain-language access explanation, an optional visibility/scope section
   only when the resource contract exposes it, an add row with member search,
   role choice where roles exist, and Add, then one row per person with
   initials, name, email, role control, and remove. The owner is labelled;
   organization-restricted people are visible but disabled with the reason.
   This follows LEX-DS-001 §5.8 rather than four divergent layouts.
3. **Truthful mutations.** Add, role change, visibility change, and removal
   either take effect immediately with per-control busy/error recovery, or
   are explicitly staged in one atomic save. Brainstorming chooses one model
   and applies it to every resource; the current mixture of immediate tabular
   mutations, staged workflow/skill edits, and immediate chat edits is not
   retained. Failure never silently discards access or leaves local rows
   claiming a grant the server rejected.
4. **Member search is tenant-safe.** Search input is debounced/aborted,
   excludes people already listed, handles no matches and search failure, and
   includes organization/user identity in every tenant-dependent query key.
   Switching organizations can never show the previous organization’s members
   or grants. This fixes the unscoped member-search cache defect behind
   M3-105 and the global tenant-key defects in r4.
5. **One scope badge.** `WorkflowScopeBadge` and `SkillScopeBadge` collapse
   into one parameterized scope badge using `Badge variant="outline"`, the
   existing Built-in/Organization/Personal labels, stable data attributes,
   and identical geometry. The primitive is the single implementation future
   tabular/chat scope labels use; F does not invent a scope label where the
   resource contract has none. (K3-41)
6. **Duplicate implementations removed.** The four feature dialogs and two
   badge implementations are deleted or reduced to thin adapters with no
   duplicated layout, search, row, validation, focus, or error logic. Raw
   inputs, selects, and buttons inside the canonical dialog use the design-system
   primitives.

### One states kit

1. **One public states kit.** The canonical kit subsumes `ui/empty`,
   `states/page-states`, `states/list-failure`, `states/status-page`, and
   `data-views/data-states`. It provides page, list/card, inline, and
   full-route variants for loading, empty, no-results, error, and no-access.
   `DataStates` becomes a thin adapter or is removed. (K3-62, DESIGN drift
   11–12, r4 async-state finding)
2. **Failure is not empty.** Empty means the server truthfully returned no
   records. No-results means filters/search excluded existing records and
   offers reset. Error means a request failed and names what could not load.
   No-access means permission or visibility refusal. These four states are
   never visually or textually interchangeable. (M4-095B)
3. **Loading matches the outcome.** Lists and tables use skeleton rows/cards
   shaped like the final content; only a busy control contains a spinner.
   Loading copy is accessible to assistive technology but does not create a
   visual text circus. Generic one-line “Loading…” implementations in feature
   surfaces are migrated or catalogued as justified exceptions. (K3-63,
   M4-088B)
4. **Recoverable error rows.** A page/list error names the thing that failed
   and offers Try again. Inline/sidebar errors use the compact line variant.
   Retry preserves the current filters, scroll context where feasible, form
   draft, and selected rows that still exist. A repeated failure does not
   flash the empty state between attempts. (K3-64)
5. **No-access is safe and useful.** Full-route refusal uses the existing
   `StatusPage` pattern with a 24px icon, one title, one sentence, and a safe
   destination/action. Embedded refusal uses the compact no-access variant.
   Neither exposes whether a hidden object exists beyond what authorization
   policy already allows.
6. **Migration and guardrail.** `page-states.tsx` and one-off copies are
   removed, adoption is audited across frontend imports, and lint or
   architecture tests prevent a new parallel empty/error/loading/no-access
   system. Feature-specific copy remains in the feature; rendering and state
   grammar do not.

### Semantic status tokens and global design drift

1. **Semantic status mapping.** One shared status presentation map covers the
   product’s processing, ready/success, warning/attention, failed/error,
   stopped/cancelled, and neutral states. Each state uses semantic tokens,
   plus a text label and/or icon — never color alone, per LEX-DS-001 §2.
2. **Hard-coded status colors removed.** The hard-coded emerald/amber/green
   and hex status uses in data-view cells, tabular chrome, settings, badges,
   floating actions, menus, and dots are replaced with tokens. DESIGN drift
   4–7 is fixed in both light and dark themes. (K3-65, M4-086B)
3. **Token guardrail.** A lint rule or equivalent static gate forbids raw
   hex/status-palette utilities for semantic status outside the token
   definition file and explicitly allowlisted non-status artwork. Existing
   true exceptions are enumerated; new exceptions require owner review.
4. **Radius and geometry drift.** Workspace content cards, error rows,
   floating action bars, standard cards, and input groups match LEX-DS-001:
   12px where specified, 8px input radius, 36px standard input height, and no
   accidental 14px `rounded-xl` leakage caused by the derived scale. DESIGN
   drift 1–3 and 9–10 is fixed.
5. **One breakpoint.** Data views transform to mobile rows below 768px and
   remain table layout at 768px and above, matching LEX-DS-001’s single
   breakpoint. The 640px implementation breakpoint is removed. (K3-60,
   DESIGN drift 8)
6. **One page-title recipe.** Page titles use EB Garamond 32px, weight 400,
   letter-spacing −0.005em through one shared recipe in the page-header/data-view
   primitives. Skill detail, new tabular review, and other current violators
   migrate. Dense section headings remain Inter and are not misclassified as
   page titles. (DESIGN drift 13, r4 typography finding)
7. **Cheap documentation correction.** The stale token-version comment in
   `globals.css` is corrected when the token file is touched. (DESIGN drift 19)

### One actionable user-facing error taxonomy

1. **Canonical categories.** One workspace-wide taxonomy classifies validation,
   unauthenticated/session-expired, forbidden/no-access, not-found,
   conflict/state-changed, quota/budget, rate/capacity, offline/transport,
   unavailable/dependency, and unexpected failure. Categories determine whether
   the user can correct input, retry, refresh, wait, sign in again, ask an
   owner/admin, or contact support. (M4-090B, M4-104B)
2. **Stable machine contract.** Backend error responses use stable,
   redacted machine codes in the existing error envelope, with `requestId`
   where available. Domain-specific codes register in one shared contract or
   registry instead of each client string-matching exception text. Safe
   upstream failure typing remains intact. (M4-093B)
3. **One frontend mapper.** A single presenter maps `{code, status, context}`
   to title, body, and action for page, list, inline/form, action/toast, and
   full-route contexts. Feature code supplies the object being acted on, not a
   second taxonomy. Existing careful identity/chat mappings migrate into it.
4. **Actionable copy.** Copy says what happened and the next safe step. A
   transport failure is distinguished from a server refusal: for example,
   reconnect then retry; retry the failed load; refresh because the object
   changed; ask the owner for access; or contact the workspace administrator.
   Unexpected failures never expose raw backend, provider, SQL, stack, model,
   or network implementation text. (M4-103B, M4-105B)
5. **Support escalation with context.** User-unfixable unexpected failures can
   surface a support/contact action that carries a short correlation/reference
   and product area, without exposing secrets or document content. The exact
   support destination is configuration, not hard-coded per feature. (M4-091B)
6. **Diagnostic correlation without noise.** Client-visible correlation can be
   matched to redacted server/telemetry records. Expected 4xx and user-caused
   validation outcomes are not error noise; unexpected failures are deduplicated
   and operation-tagged. This supplies the user-support/error-correction half
   of M4-092B; full observability operations remain platform work.
7. **Confirmation consistency.** Non-blocking successful mutations use the
   established toast; failures that block a form or action stay inline and
   preserve the draft. Destructive operations continue through the established
   confirmation dialog. The central contract governs when each surface is
   used. (M4-094B)

## Out of scope

| Work | Owning slice |
|---|---|
| Chat runtime, answer recovery, composer focus/popovers, chat-specific rendering, and adopting the conditional-response helper in the chat controller | V1 |
| Matter/document/library ingestion, extraction, copy pipeline, document-viewer states, and feature-specific retrieval behavior | V2 |
| Tabular grid/modal architecture, extraction/run errors, project inheritance or creation-time sharing semantics, and tabular feature copy | V3 |
| Workflow/skill catalog behavior beyond adopting the canonical share dialog, scope badge, states, status, and error presenter | V4 |
| Word add-in product completeness, keyboard/static-HTML accessibility, token consumption, and Word-specific design parity — including M4-084B and M4-098B | V5 |
| Login/MFA/settings/organization/governance surfaces, including the concrete login error mapping in M4-004, settings responsive architecture in M4-099B, permission-specific settings copy, and usage-settings plumbing copy | V6 |
| Playbook-specific sharing, states, and error adoption | V7 |
| Bahasa Indonesia UI/localization, Indonesian legal-source administration, date/number/honorific framework — M4-101B and M4-102B. F only proves Unicode, long Indonesian names, and narrow-width fitting in shared primitives | V8 plus feature slices |
| Product-wide content fitting, responsive behavior, and accessibility remediation in feature surfaces — M4-087B, M4-097B, M4-099B | Owning V1–V8 slices; F makes the primitives pass |
| Deep telemetry vendor/pipeline operations and admin observability beyond correlation requirements | V6/platform hardening |
| Departed-member continuity, organization data-policy controls, connectors/MCP, model/provider autonomy, and other M4 product gaps | Their assigned parity slices |

**Deferred polish:** K3-66 arbitrary spacing/type-value normalization beyond
primitive drift; remaining raw controls in feature files listed by DESIGN
drift 15–18 that are not part of the share dialog, states kit, or data-views
kit; M4-085B primitive adoption outside shared kits; M4-089B optimistic
settings controls; M4-096B route-error polish; dark-mode cosmetic refinement
beyond semantic token correctness.

## User flows

### 1. Share a workflow with a colleague

Setup: organization **Hukum Nusantara** has owner **Sari Wijaya**, member
**Dewi Lestari**, and member **Andi Pratama**. Sari owns workflow
**Pemeriksaan Perjanjian Sewa**.

1. Sari opens the workflow and chooses **Share**.
2. In the dialog she types `Dewi`, selects **Dewi Lestari**, chooses the
   viewer/editor role offered by the workflow contract, and confirms Add.
3. Expected: one accessible dialog; Dewi appears once with name, email, role,
   and remove; the control is not lost or duplicated while busy.
4. Sari closes and reopens the dialog. Expected: exactly the server truth.
5. Dewi opens the workflow. Expected: the access her role allows, no owner
   controls she lacks, and the same scope badge wording as the catalog.
6. Sari removes Dewi. On Dewi’s next reload/open, expected: the canonical
   no-access state, not a raw 403 or blank page.

Edge cases: searching `orang-asing@example.test` reports no matching member;
a restricted member is greyed with the organization restriction reason; a
simulated save/grant failure preserves the current server truth and offers
retry.

### 2. The same grammar across resource types

1. Open sharing for workflow **Pemeriksaan Perjanjian Sewa**, skill
   **Ringkas Akta**, tabular review **Klausul Pembayaran Sewa Kantor**, and
   standalone chat **Analisis Surat Kuasa**.
2. Compare layout, member search, people rows, focus order, validation, busy
   feedback, and failure placement.
3. Expected: the same grammar everywhere. Only resource capability copy and
   role choices differ: chat explains read-only access; tabular/workflow/skill
   expose viewer/editor only where their contracts do.
4. Expected: no hand-positioned tabular overlay, no raw native inputs/selects,
   and no different empty/error presentation.

### 3. Tenant isolation

1. In organization A, open a share dialog and search `Dewi`. Confirm **Dewi
   Lestari** appears if she is a member.
2. Switch to organization B, where Dewi is not a member. Open the equivalent
   dialog and search `Dewi` again.
3. Expected: no organization-A person, email, avatar, role, or cached grant
   appears; the no-match state is truthful.
4. Switch back to organization A. Expected: fresh correct results, no
   duplicate rows, and no need for a manual browser refresh.

### 4. Empty, filtered, failed, and recovered list

Setup: matter **Sengketa Sewa Ruko** initially has no documents.

1. Open its document list. Expected: an empty state that says there are no
   documents yet and offers the permitted upload action.
2. Search/filter for `akta pendirian yang tidak ada`. Expected: a no-results
   state naming the query/filter and offering reset — not the first-use empty
   state.
3. Disable the network and reload/retry the list. Expected: an error row
   saying documents could not be loaded, with Try again; never the empty
   state or a blank card.
4. Re-enable the network and choose Try again. Expected: skeleton shaped like
   rows, then truthful content; filters remain unless the user reset them.

### 5. Access removed while a recipient is working

1. Sari shares chat **Analisis Surat Kuasa** or the nearest equivalent
   artifact with Dewi.
2. Dewi opens it in a second browser/session.
3. Sari revokes access while Dewi is still on the page.
4. Dewi reloads or follows the link again. Expected: a focused full-route
   no-access page with one safe explanation and destination; no object content,
   raw error, infinite spinner, or misleading “not found” beyond policy.

### 6. Responsive, status, and type foundation

Setup: a tabular review or document list contains long Indonesian names such
as **Siti Rahmawati Ningsih** and a resource named **Perjanjian Kerja Sama
Operasi Pembangunan dan Pengelolaan Kawasan Industri Terpadu**, with ready,
processing, warning, and failed statuses.

1. At 1440px, expected: page title uses the EB Garamond recipe; cards, error
   rows, inputs, and action bars use the specified radii; long content wraps
   or truncates only where the pattern permits and remains understandable.
2. Resize to 768px. Expected: table layout remains.
3. Resize to 767px. Expected: mobile rows/cards appear without horizontal
   scrolling or overlapped actions.
4. Toggle dark theme. Expected: success/warning/error/attention colors remain
   semantic, legible, and paired with labels/icons.
5. Run the same width and theme inspection in the reference product and note
   whether Lexon is comparable.

### 7. Keyboard-only sharing

1. Using keyboard alone, open a share dialog, search for **Dewi Lestari**,
   choose a role, add her, move through the people rows, remove her, and close.
2. Expected: visible focus at all times, correct names/roles for controls,
   focus trapped while modal, Escape closes only when safe, and focus returns
   to the Share trigger.
3. Expected the same behavior in the reference product’s nearest equivalent;
   record comparison notes.

## Data and contracts

1. No database schema change is expected.
2. Sharing remains resource-specific. The shared frontend adapter consumes
   existing list/grant/update/revoke contracts; it does not create a universal
   ACL table or imply chat supports editor roles.
3. If a resource endpoint cannot support the chosen consistent mutation
   model safely, extend that resource contract minimally and version it in
   `shared/`; do not hide the mismatch in client-side loops that can partially
   save without surfacing it.
4. Error codes added to the shared registry are stable wire values. UI copy
   is not part of the wire contract; clients map code + context.
5. Query-key tenancy is a client correctness contract, covered by tests even
   though it is not a network schema.
6. Conditional list responses remain weakly validated because body assembly
   includes post-transaction display-name resolution. No strong-validator
   claim is made.

## Non-functional requirements

1. **Security.** Membership, owner/editor/viewer, ethical-wall, and tenant
   checks stay server-side. Error copy and correlation payloads contain no
   secrets, document content, SQL, provider details, stack traces, or internal
   hostnames.
2. **Accessibility.** Changed dialogs/states pass axe with no serious or
   critical violations, are keyboard operable, preserve visible focus, use
   correct button types/names, and do not communicate status by color alone.
   (M4-097B for the foundation primitives)
3. **Performance.** Member search is debounced and cancellable; states do not
   cause layout shift beyond their skeleton shape; conditional 304 polls do
   not write response bodies. No meaningful regression in list render or CI
   wall time.
4. **Reliability.** A failed mutation/feed cannot leave optimistic access,
   empty, loading, or success UI that contradicts server truth. Correlation
   references are short-lived operational data, not user content.
5. **Indonesian content fitting.** Shared rows, menus, badges, dialogs, and
   states are tested with long Indonesian personal, organization, matter, and
   document names, including diacritics where applicable. Full Bahasa UI is
   V8 scope.
6. **No ceremony.** Pixel baselines are regression evidence only; no new
   prototype revision or approval round is created.

## Research first

Before brainstorming and again before task writing, read and record current
official documentation for the exact pinned versions of:

- NestJS response lifetime/interceptors/exception filters and Express
  `Response` ownership;
- React Query/TanStack Query key scoping, cancellation, invalidation, and
  tenant switching;
- Base UI/shadcn dialog, select, field, button, and accessible focus behavior;
- Tailwind/responsive breakpoint behavior at the pinned version;
- Playwright polling, tracing, artifacts, and project sharding;
- Vitest retry/isolation behavior for integration/evaluation lanes;
- WCAG 2.2 focus, target-size, non-color status, and modal guidance.

Record source URL, version, date read, and the decision supported in the
superpowers spec. `docs/specs/` wins if documentation conflicts.

## Skills to use

- `systematic-debugging` for every flake and the 304/double-write defect.
- `test-driven-development` for all production changes.
- `brainstorming` before choosing the canonical share mutation model, states
  API, error taxonomy shape, and conditional-response ownership pattern.
- `writing-plans` and vertical-slice execution skills as usual.
- Impeccable craft-floor, polish, harden, and clarify passes for all UI work.

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for the foundation slice. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb1-012 — deduplicated chat and identity fetching.** Expected: chat polling/refetching is budgeted, uses at most one meaningful request in flight, and consumes shared identity/session state rather than bursting duplicate requests. Acceptance: open any chat and record network traffic for several seconds; repeated identical chat GETs and `/api/identity` bursts do not occur.
2. **bb2-043 — shared identity/session caching.** Expected: identity/session data is cached, deduplicated, and refetched only on meaningful transitions or expiry. Acceptance: perform ordinary matter/document navigation; one user action never triggers 8+ identical `/api/identity` calls.
3. **bb3-004 — onboarding polling budget.** Expected: onboarding uses the same shared identity rule rather than large bursts or unnecessary periodic polling. Acceptance: remain on onboarding and record network traffic; identity fetches follow the documented cache/polling budget and stop when no longer needed.
4. **bb3-032 — format validation before membership validation.** Expected: share dialogs validate email syntax locally before applying organization-membership rules. Acceptance: enter `not-an-email`; the error says the email format is invalid and does not misreport the input as a non-member person.
5. **bb3-033 — required share recipient.** Expected: Share submit is disabled or required-field validation appears when the recipient field is empty. Acceptance: open Share and activate submit with no input; the product gives explicit feedback and sends no mutation request.
6. **bb3-034 — non-blank People section.** Expected: the People section lists current access/owner state or is hidden until shares exist. Acceptance: open Share as the owner before adding anyone; no empty heading with blank content is rendered.

### Regression checks from merged hotfixes

No H1/H2 hotfix item is assigned to the foundation slice. The shared caching, sharing, validation, and error-taxonomy rules above are the regression mechanism that vertical slices consume.

## Acceptance criteria

**A. Golden path (blocking, run by the product owner).** Flows 1–7 pass on a
fresh dev stack using the named Indonesian examples. The owner runs the
nearest equivalent steps in the reference product and records “F comparable:
yes/no” with notes. Comparable means the user can understand access, recover
from failure, and complete the task — not pixel identity.

**B. CI truth.**

1. The flake ledger exists in the integration PR/spec evidence, with root
   cause and proof for each named class.
2. The fixed chat retry/cancel test, retrieval-citations spec, and edit-document
   lane pass repeated verification on the exact head without changing
   assertions to weaker ones. Use the existing manual/flake-round mechanism
   or a temporary diagnostic lane; normal CI remains first-attempt evidence.
3. Playwright/test retries are not increased; no workflow rerun is required
   for the merge evidence.
4. Failure artifacts for the fixed lanes contain the state needed to diagnose
   recurrence.
5. The full required matrix is green on the exact integration head.

**C. Sharing.**

1. Chat, workflow, skill, and tabular sharing render through one canonical
   implementation; old duplicate layout implementations are gone.
2. Add, role, visibility, and revoke behavior is consistent with the chosen
   mutation model and survives failure/concurrency tests without silent
   partial state.
3. Tenant-switch tests prove no cross-organization member/cache leakage.
4. Keyboard, screen-reader naming, narrow width, long names, and no-match/
   restricted/error states pass.
5. One scope badge implementation remains; workflow and skill visual output
   is unchanged except corrected primitive geometry.

**D. States and errors.**

1. `page-states` as a parallel system is removed; canonical kit adoption is
   demonstrated for page, list/card, inline, and full-route states.
2. Automated tests prove failure never renders as empty, no-results offers
   reset, retry preserves context, and no-access has the correct role/focus.
3. The shared registry covers the canonical categories; representative 400,
   401, 403, 404, 409, quota/capacity, offline, 503, and malformed-response
   cases map to distinct safe actions.
4. Raw exception/provider/backend text does not appear in rendered output or
   snapshots. Correlation support is demonstrated without leaking content.
5. Success toast vs blocking inline-error behavior follows the central rule.

**E. Tokens and design drift.**

1. Static gates show no unapproved hard-coded semantic status color in
   frontend feature/shared-primitive code.
2. Data views are table at 768px and mobile rows below 768px.
3. Radius/input/card/error-row/floating-bar geometry and page-title type match
   LEX-DS-001 in light and dark themes.
4. Statuses include text/icon as well as color and retain measured contrast.
5. Visual diffs are limited to the intended corrected primitives and are
   owner-approved as regression evidence.

**F. Conditional responses.**

1. Matter and library list conditional requests return correct 200/304 pairs;
   304 has no body and preserves explicit ETag/no-store.
2. Concurrent mutation/poll tests never produce a stale 304, duplicate write,
   or `ERR_HTTP_HEADERS_SENT`.
3. A 15-minute scripted browse of documents/library/chats has zero
   `ERR_HTTP_HEADERS_SENT` in API logs.

**G. Craft gate.** The impeccable craft-floor, polish, harden, and clarify
findings for touched primitives are closed or explicitly accepted by the
owner. No new ceremony, prototype revision, or baseline expansion.

## Spec changes required

1. **LEX-DS-001 revision:** add the canonical share-dialog/scope-badge
   pattern as a shared primitive, including capability-specific labels,
   restricted members, mutation feedback, and keyboard/focus behavior. Add
   the consolidated states-kit variants and semantic status presentation map.
   Clarify that mobile data views begin strictly below 768px. No breakpoint
   behavior change is intended; this records the existing rule precisely.
2. **LEX-ARC-001 revision:** document the stable user-actionable error-code
   registry, redaction/correlation expectations, tenant-aware client cache-key
   rule, and single-owner conditional-response lifetime pattern.
3. **LEX-TS-001:** no change expected. Any new dependency proposed during
   brainstorming requires explicit owner approval and a stack revision.

## Implementation tracks (lead finalizes ownership)

1. **Track A — CI truth and conditional responses.** Owns `.github/workflows`,
   flake/diagnostic test harnesses, targeted backend/evals tests, document
   controllers/services/ETag helpers, and module-neutral backend HTTP support.
2. **Track B — Sharing and tenant-safe access.** Owns the canonical share
   components, the four existing share-dialog call sites/adapters, scope-badge
   consolidation, member-search client/query-key logic, and their tests.
3. **Track C — States and error taxonomy.** Owns `components/states`,
   `ui/empty`, `data-views/data-states`, frontend error-presenter code,
   shared error-registry contracts, and state/error adoption in shared shell
   primitives.
4. **Track D — Tokens and global geometry.** Owns `globals.css` token/status
   definitions, badge/card/input/sidebar/dropdown primitive geometry,
   data-view status/table/floating-action primitives, breakpoint behavior,
   page-title recipe, and design-lint guardrails.

Tracks B–D coordinate through contracts but do not edit the same files. The
lead owns integration conflicts, final lint/architecture rules, and migration
of leftovers not clearly assigned to a vertical slice.

## References

LEX-DS-001 §2, §3, §5.1, §5.5, §5.7–5.9, §6. LEX-ARC-001 §3.2 and §3.4.
Audit evidence: M3-105; M4-004; M4-084B through M4-105B; K3-40, K3-41,
K3-60 through K3-66; r4 frontend findings on tenant query keys, async states,
semantic colors, and page-title consistency; r5 backend findings on normalized
flakiness and the manual conditional-response/double-write pattern. DESIGN
drift items 1–13 and 19 on `origin/impeccable-context`.

## Decisions (brief generator, under owner delegation)

1. One mutation model is chosen for all share resources; the current mixture
   is not acceptable. Immediate truthful mutation is the starting proposal
   because it matches the canonical Add/row grammar and makes revocation
   immediate, but brainstorming may select one atomic staged save if backend
   atomicity evidence is stronger.
2. Mobile data views begin below 768px; LEX-DS-001 is not revised to 640px.
3. F defines foundation primitives and migrates existing duplicates; vertical
   slices complete feature-surface adoption rather than each inventing local
   variants.
4. Chat-controller conditional-response adoption is coordinated with the chat
   owner slice instead of racing C1/C2 file ownership.

## Open questions

None.
