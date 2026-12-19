# V6 — Platform and governance parity

| Field | Value |
|---|---|
| **Depends on** | F (shared primitives, error taxonomy, tenant-scoped query keys), sweep batch S1–S4 merged, V2 (matter creation wizard and members dialog), C2 (per-chat model picker) |
| **Architecture** | [LEX-ARC-001](../specs/LEXON-02-SYSTEM-ARCHITECTURE.md) §1, §3.2 (identity, ethical wall), §6.2 (authentication, allowlist, audit), §6.3 (deletion, export); changes listed under "Spec changes required" |
| **Design system** | [LEX-DS-001](../specs/LEXON-03-DESIGN-SYSTEM.md) §5.1, §5.2 (changed here), §5.7, §5.8; `frontend/DESIGN.md` (branch `impeccable-context` until merged) |
| **Visual target** | No prototype revision. Reuse existing components; screenshots are regression evidence only |

## Goal

A firm can run Lexon as its system of record: owners invite people in bulk, require two-factor sign-in, wall people off from conflicting matters, and see exactly what happened in the audit log. When a lawyer leaves, their work goes to a successor instead of disappearing, and a deleted organization can be restored during a grace period. Today members are removed with one confirm click. Their private work has no recovery path. Settings is a cramped dialog with no search, organization deletion is immediate, export is one archive with no choice of contents, and dates and numbers are printed in mixed US and UK formats. V6 brings Lexon to par with the reference product on platform and governance, and beyond it where Lexon is already stronger (sessions, audit filters, retention, legal hold, platform console).

## Users and permissions

Roles stay as F1/F6 define them: organization owner, admin, member; matter owner, editor, viewer; platform administrator. New rules:
- Only owners change the org two-factor requirement, data controls, model policy, and feature policy, and only owners delete or restore the organization.
- Owners and admins manage former members' work, ethical walls, and invitations.
- Nobody can read a former member's private work until it is recovered to a named successor. Every recovery is audited.
- Platform administrators can reset a user's two-factor. They never gain access to content.
- Every new read path gets negative cross-tenant, cross-matter, walled-member, and former-member tests (README cross-cutting rules).

## Process for this slice

1. **Behavior first.** No prototype revision. Pixel baselines are regression-only and change only where V6 changes behavior.
2. **The gate is behavior plus side-by-side.** The golden-path scripts (Acceptance §A) run in Lexon and in the reference product, plus an exploratory bug-bash of every V6 control. Every matrix row in scope must end OK, BETTER, or documented N/A.
3. **Server first.** Every policy (step-up, two-factor requirement, data controls, walls, visibility) is enforced in the backend and tested there. The UI only explains it.
4. **Build on what exists.** Re-home existing settings components; do not rewrite them.

## In scope

### A. Sign-up, sign-in, account

1. **Invitation-aware sign-up (M4-001).** An invitation link carries its context through sign-up, email verification, and onboarding, and lands in the invited workspace. The invited email is prefilled and read-only. Password rules are shown before submit.
2. **Verification states (M4-002).** Distinct states for: waiting (resend with a 60 s visible cooldown), expired link (request a new one), already verified (continue), and a link for a different signed-in account (explain, offer sign-out). After verification the user returns to the original destination.
3. **Sign-in failures (M4-004).** Uses F's error taxonomy. Wrong password and unknown account get the same message (M4-003 regression). Too many attempts says when to retry. Unverified email offers resend. A disabled account says who can help. Service unavailable and offline each get their own message. No raw text.
4. **Reset honesty (M4-013).** After a password reset, the page states whether other sessions were signed out. If that partly failed, it says so and links to Security → Sign out everywhere.
5. **Email change (M4-018).** Requires step-up (#10). The new address is shown as pending, with resend and cancel. The change completes only after the new address confirms, and the old address gets a notice. An address that is already in use gets a generic response (no enumeration).
6. **Account deletion consequences (M4-014).** The dialog lists, for each workspace, what happens: personal content is deleted now; in each team organization, the departure rules (#25–#28) apply. Deletion is refused while the user is the only owner of a team organization; the dialog names that organization and links to its Members section. Requires step-up and a typed confirmation using `Input`.

### B. Two-factor and step-up

7. **Enrollment and management (M4-007).**
   - Keep the S3 work: QR code with manual key, and the recovery-code card (K3-51/52). Finishing enrollment requires an explicit "I have saved these codes" acknowledgement.
   - Security shows status, the date enabled, and how many recovery codes remain.
   - Regenerating codes requires step-up, shows the new codes once, and invalidates the old ones.
   - Disabling requires step-up. It is refused, with the organization named, while any team organization of the user requires two-factor.
8. **Recovery codes running out (M4-010).** With 2 or fewer codes left, Security shows a warning row. With none left, the sign-in challenge says so and explains the reset path (#9).
9. **Lost device (M4-010).** The challenge offers "Use a recovery code". With no codes left, only a platform administrator can reset two-factor, through a new action on the console account record. The reset is audited, revokes all sessions, and forces re-enrollment at next sign-in. Organization owners cannot reset a member's factor.
10. **Step-up is one product pattern (M4-008).**
    - **Server rule.** A sensitive operation needs authentication within the last 5 minutes (the existing `AUTH_REAUTH_SECONDS`); otherwise the server returns the typed reauth-required error.
    - **Client.** One shared "Confirm your identity" dialog asks for the password plus a 6-digit code or recovery code when enrolled, then retries the original request exactly once. Cancel leaves the action undone and says so.
    - **Sensitive operations** (server-enforced, one test each): email and password change; two-factor changes; signing out sessions; account deletion; requesting and downloading personal or audit exports; organization deletion and restore; removing members with a successor; promoting to owner; changing the two-factor requirement, data controls, or model and feature policy; lifting an ethical wall; deleting archived work now.
11. **Organization two-factor requirement (M4-009, K3-45).**
    - The owner control moves to Organization → Security.
    - Before switching it on, the owner sees how many members lack two-factor, and their names. An owner without two-factor cannot switch it on.
    - When it is on, affected members land on a full-page guided enrollment on their next request. The page names the organization and who required it, and offers switching to Personal instead.
    - Accepting an invitation to such an organization requires enrollment first.
    - Owners and admins see a two-factor column in Members.
    - The setting never applies to Personal. Changes are audited.
12. **Platform administrators always need two-factor** (LEX-ARC-001 §6.2). Regression test.

### C. Settings workspace

13. **Settings become routed pages (M4-020, M4-021, M4-099B, K3-48).**
    - Settings live at `/settings/<section>` inside the workspace shell, with breadcrumbs and a back link to the page the user came from.
    - Navigation is grouped. **Account:** Profile, Appearance, Security, Memory, Features, My activity, Your data, Organizations scheduled for deletion (shown only when non-empty). **Active team organization:** General, Members, Invitations, Former members, Matters, Security, Data controls, Models, Usage, Audit, Retention. Each item shows only for roles that can use it.
    - Ctrl/Cmd + , opens the last section. Old `?settings=<id>` links redirect to the route.
    - Every section uses one row/form composition and a skeleton that matches the final layout. Mobile shows the list, then the section.
    - Existing section components are re-homed, not rewritten.
14. **Settings search (M4-022).** A search field at the top of the navigation indexes sections, individual settings, and actions, with synonyms ("2FA", "MFA", "authenticator" find Two-factor; "keluar", "offboarding" find Former members). It only returns items the current role can see. Arrow keys and Enter navigate, and the target row is focused and briefly highlighted. No match shows the empty state.
15. **Permission fallback (M4-024).** Opening a section the role cannot use says which role is needed and names up to three owners or admins. It requests no other data.

### D. Organization administration

16. **Members (M4-066 regression, M4-087B).** Search by name or email. Columns: role, two-factor status (owners and admins only), joined date. Long Indonesian names and emails wrap instead of truncating. Multi-select removal feeds #24.
17. **Bulk invitations (M4-069).**
    - Paste or type up to 50 emails separated by comma, semicolon, or newline. They become chips, are de-duplicated case-insensitively, and invalid ones are marked inline. One role applies to the batch.
    - The result is shown per email: Invited / Already a member / Already invited (resend offered) / Failed (retry). Failed entries stay in the field.
    - The same control is used in Create team and onboarding.
18. **Onboarding (M4-015, K3-54 regression).** Steps: profile (name, job title, time zone #41), then workspace (accept a pending invitation, create a team with initial invitations, or continue in Personal). The flow resumes after a reload, and safe steps are skippable.
19. **Feature governance (M4-049, OB-004).** Owners set web research for the organization to "Members choose" or "Off for everyone". A member's Features row shows "Turned off by <organization>" with owner names. The Features section never renders empty: an unconfigured deployment shows one explanatory row.
20. **Model policy (M4-037, M4-033).** Owners choose the organization's default model and may switch individual models off; the list comes only from the reviewed allowlist, and owners cannot add models. C2's picker consumes this policy. A chat whose model was switched off explains why and names the owners. The server rejects disallowed models.
21. **Data controls (M4-073).**
    - Two owner switches: members may export their organization work (#36), and members may bulk-delete their own organization work. Single-item deletion and owners are never restricted.
    - New organizations default both to off. Existing organizations migrate to on, which keeps today's behavior, and the migration is recorded in the audit log.
    - Changes are audited per switch. Members see the state, with owner names, where it applies.
22. **Organization deletion with a restore window (M4-072, K3-44).**
    - Delete requires step-up and the typed organization name.
    - The organization is then **scheduled for deletion**: members lose access at once, it leaves every workspace switcher, and sessions fall back to Personal.
    - Owners see it under Account → Organizations scheduled for deletion, with the purge date and Restore (step-up), for 30 days. After that, the existing purge and key-destruction lane runs.
    - An active legal hold refuses the request up front and says how many matters are held.
    - Owners and admins get an email on scheduling and on restore. User copy describes consequences, never mechanics.

### E. Departures and work recovery

23. **Former-member display.** The label "Former member" appears exactly where the person has left (C1 #14). Their uploads stay in place under that label.
24. **Departure dialog (M4-067, M2-126).** Remove, Leave, and account deletion all open one dialog.
    - It summarizes the work by type, with counts: matters they own; matters they belong to; organization-shared workflows, skills, and reviews; standalone chats; private reviews; personal Library files in this organization; memory items.
    - It asks for a **successor**, required whenever they own shared work and defaulting to the acting owner or admin.
    - It explains the consequences in plain English.
    - Removal and successor transfer are all-or-nothing: on failure the person stays a member, and the error names the step that failed.
    - Removing several members at once uses one successor.
25. **Shared work goes to the successor.** Matters they owned get the successor as owner. Organization-shared workflows, skills, and tabular reviews change owner. Their chats inside matters stay readable to matter members as a former member's read-only chat (F6).
26. **Private work is archived for 30 days (M4-068).**
    - Standalone chats, private reviews, personal Library files in the organization, and personal memory become unreachable for 30 days.
    - **Former members** (owners and admins) lists each person with: departure date, who removed them, expiry date, counts and item titles.
    - Per item and in bulk: **Recover to <member>** (a reason is required, the action is audited, and the recipient becomes owner) or **Delete now** (step-up; uses the coordinated deletion flow and is recorded in the deletion ledger).
    - Content is never shown before recovery.
    - Items under legal hold never expire and are labeled.
    - Owners get a warning 7 days before expiry, through the retention warning channel.
27. **Rejoining.** If the person rejoins within the window, the archive stays and can be recovered to them.
28. **Walls survive departure.** Ethical-wall entries that name a former member persist, so a rejoin stays walled.

### F. Matter governance

29. **Matter visibility (M2-012, M2-013, M2-123).**
    - **Private** (the default) means explicit members only. **Organization** gives every current and future member a default role (Viewer or Editor, chosen by the matter owner). Explicit grants can raise an individual above it.
    - Set in V2's creation access step and in the Members dialog.
    - Switching from Organization to Private lists the implied members and asks which become explicit members.
    - The Matters list shows visibility.
30. **Ethical walls per matter (M2-127; extends Settings → Matters).**
    - A restriction now needs a reason. The reason is a metadata note shown only to owners and admins.
    - Walls also apply to Organization-visible matters.
    - Owners and admins can restrict from the member side: Members → row menu → Restrict from matters, with multi-select.
    - The matter page tells its owner and editors that some members are restricted, without names.
    - A walled person never sees the matter anywhere: lists, search, sidebar recents, chat history, tabular reviews, Library copy targets, audit name resolution, invitations with a pending matter grant. A direct link returns the same not-found as a nonexistent matter.
    - Restricting closes the person's open streams within the revalidation interval. Lifting requires step-up. Both are audited with the reason.
31. **Access roster with grantor (M2-125 remainder).** Each row says how the person has access: "Owner", "Added by Budi Santoso · 19 Dec 2026", or "Organization-wide (Viewer)". Restricted rows keep the F6 treatment.
32. **Grant by email (M2-124).** For an email outside the organization, owners and admins can "Invite to <organization> and add as Viewer/Editor". The pending grant is applied on acceptance unless the person is walled by then. Other users see an explanation that names the admins.
33. **Access-denied guidance (M2-128).** A non-walled member opening content of an Organization-visible matter they cannot use is told who to ask (the matter owner). Private and walled matters return not-found.

### G. Audit, usage, export

34. **Audit detail (M4-058).** Enter or click on an audit row opens a side `Sheet` showing:
    - a plain-English sentence describing what happened;
    - actor, subject person, and object (name and link only if the viewer is entitled, otherwise "Restricted item");
    - workspace, time with time zone, outcome and reason, channel or device;
    - related events (same request or run) and a copyable event ID.
    No document content (K1). Escape returns focus to the row.
35. **Governance view (M4-074).** An audit filter preset, "Governance", covers: permission and visibility changes, walls, departures and recoveries, exports of organization work, two-factor, data-control, model and feature policy changes, and organization deletion and restore. In My activity, a member sees when their archived work was recovered or deleted. The audit filters' raw `<select>` and `<button>` elements are replaced with `Select` and `Button` (DESIGN.md drift 16/18).
36. **Export breadth (M4-060).** **Your data** replaces Personal export.
    - Categories are requested independently: Account and profile (always allowed), Chats, Tabular reviews, Memory, Documents I uploaded, Workflows/skills/quick actions.
    - Each request is for one workspace: Personal or the active organization.
    - Each category has its own state: Preparing / Ready until <time> / Expired / Failed (Retry).
    - Request and download require step-up. Organization-work categories are disabled, with owner names, when data controls say no.
    - Every action is audited. The archive format follows F18.
37. **Usage breakdown (M4-053).** Owners and admins see the month's credits by feature (Chat, Tabular review, Workflows, Subagents, Web research, Background tasks), by model (display names), by member (top 10), and as a daily bar. Members see their own usage. Computed from recorded usage events, which already carry model, profile, and actor; no content.

### H. Shell, formatting, platform console

38. **Sidebar recents (M4-027, K1-28).** The sidebar adds a Reviews group: the 5 most recently opened or updated reviews, plus All reviews. It respects permissions and walls. Groups collapse, and their open state persists per user. Chats keep infinite history; Matters keeps its top 5.
39. **Workspace switching (M4-025 regression, OB-007, r4 #1).**
    - Switching shows the standard skeleton, never plain "Verifying…" text.
    - No page shows data from the previous organization afterwards (tests: matters, reviews, quick actions, member search). This uses F's tenant-key helper.
    - A team scheduled for deletion is never offered.
40. **Workspace not found (K3-43).** Offers Switch workspace, Open settings, and Create team, as the role permits.
41. **Indonesian formatting, English UI (M4-101B).**
    - **One module** (`frontend/src/lib/format.ts`, plus a backend twin for emails and exports) replaces `date-time.ts`, `relative-time.ts`, and every ad hoc `Intl` or `toLocale*` call.
    - **Dates:** day first with English month, e.g. "19 Dec 2026".
    - **Times:** 24-hour, e.g. "14:05".
    - **Time zone:** absolute times in expiry, audit, deadline, and export contexts carry the zone: "19 Dec 2026, 14:05 WIB".
    - **Relative times:** for the last 7 days ("5 minutes ago", "Yesterday, 14:05").
    - **Numbers:** Indonesian grouping and decimals: "1.250.000", "12,5", "12,5%". Money: "Rp 1.250.000" (DS §5.7).
    - **Time-zone setting:** Profile offers Automatic (device), WIB (Asia/Jakarta), WITA (Asia/Makassar), WIT (Asia/Jayapura). Zones outside Indonesia show as an offset ("GMT+9").
    - **CSV exports:** ISO 8601 with offset.
    - **Enforcement:** an ESLint rule bans direct `Intl.DateTimeFormat`, `Intl.NumberFormat`, and `toLocale*` calls outside the module.
42. **Platform console fixes (K3-55–K3-59).**
    - Table sort headers either work or lose the arrow and `aria-sort`.
    - Owner emails wrap.
    - "Provisioning" becomes "Owner invitation pending".
    - Deletion job IDs and error codes move behind a Technical details disclosure.
    - Owner replacement gets its own contract schema.
    - Adds the two-factor reset action from #9.
43. **Ledger re-checks.** OB-004 and OB-007 (Hotfix H1) are re-verified in the V6 gate and fixed here if they regressed.

## Out of scope

| Item | Owner |
|---|---|
| Per-chat model and effort picker (M4-034, M4-035); quick-action governance (M4-032) | V1/C2, V4 |
| Memory surface (M4-048) | V4 |
| Matter creation wizard steps, documents step, partial-creation recovery (M2-010, M2-014–M2-017) | V2 (V6 adds only visibility, #29) |
| Word add-in rows (M4-078–M4-091, M4-082B–M4-085B, M4-098B) | V5 |
| Connectors (M4-043–M4-046) | V10, on hold, documented N/A |
| Shared primitives, error taxonomy, support path, tenant query-key helper, content-fitting primitives (M4-084B–M4-105B except the V6 surfaces in #16/#13) | F |
| Indonesian legal-source administration, honorific handling beyond job title (M4-102B) | V8 |
| SSE streams staying open during auth-store outage (r5 #21) | V9 security review |
| Bahasa Indonesia UI copy | Not planned (owner: UI stays English) |

**Documented N/A** (spec): SSO and social sign-in (M4-005, M4-006; LEX-ARC-001 §1), personal and organization BYOK and custom endpoints (M4-038–M4-040), background-task model preferences (M4-036: background profiles are reviewed configuration under §6.2), model ID migration (M4-041), web-search provider choice (M4-042: one reviewed provider; governance is #19), notification settings (M4-050).

**Regression-only** (OK or BETTER today; the gate re-runs them): M4-003, 011, 012, 016, 017, 019, 023, 025, 026, 028–031, 047, 051, 052, 054–057, 059, 061–065, 070, 071, 075–077; M2-110, M2-122.

## User flows and edge cases

- **Step-up mid-action.** The dialog appears, the user cancels, and nothing changed. A wrong code shows an inline error. Expiry during a long form keeps the typed input.
- **Two-factor switched on while members are working.** Their next request lands on enrollment. Open streams close within the revalidation interval with a clear reason. Pending invitees are told about the requirement before they accept.
- **Departure.** A successor who is walled from a matter the departing person owns is refused for that matter; another successor is required. A successor who leaves before an archive item is recovered is not offered. Removing the last owner stays blocked (M4-071).
- **Archive expiry.** Expiry during a recovery attempt is refused cleanly. Legal hold placed after departure stops expiry.
- **Org restore.** Restore after the window is refused with the purge date. Two owners restoring at once leads to one restore, and the other sees the restored state.
- **Visibility.** Organization → Private while a walled member exists keeps them walled. A new member joining an Organization-visible matter's org gets the default role on their first request.
- **Export.** Policy switched off while a job is preparing: the download is refused with the reason. A category with no data still produces an archive whose README says so.
- **Formatting.** Unparsable dates render as "—" (never "Invalid Date"). Device zones outside Indonesia show as an offset.

## Data and contracts

All contracts live in `shared/` and are fixed in Track 0:
- **Step-up:** typed reauth-required error code; registry of sensitive operations.
- **Organization policy:** two-factor requirement; data controls (export, bulk delete); web-research policy; model default and disabled models.
- **Matter visibility:** `private` | `organization` plus the default role; wall entries gain a reason.
- **Departure:** work summary, successor transfer request and result, archive item (type, title, expiry, hold state), recover and delete commands.
- **Organization lifecycle:** state `scheduled_for_deletion` with a purge date; restore command.
- **Audit detail:** read model resolving names only for entitled viewers; the Governance preset is a server-side filter.
- **Export:** category enum and per-category job state.
- **Usage:** breakdown query response.
- **Settings:** section registry (ID, group, role predicate, search terms) shared by navigation, routing, and search.
- **Profile:** time-zone preference.

Data model:
- New tables only for: organization policy columns, departure archive, matter visibility and default role, wall reason.
- Transfers call each domain's exported service; a domain never writes another domain's tables.

## Non-functional requirements

- **Security:**
  - All policies are enforced server-side, inside the same authorization predicate (LEX-ARC-001 §3.2).
  - Negative tests: cross-tenant; walled member across every surface listed in #30; former member; non-owner policy changes; archived content unreadable before recovery; step-up required for every registry entry.
- **Privacy:** archive titles are visible only to owners and admins. Wall reasons and audit metadata are K3 only; no K1 in audit detail, logs, or emails.
- **Tenancy:** organization switching leaves no stale data (#39). The Former members and Usage member queries are scoped to the active organization.
- **Accessibility:** WCAG 2.2 AA and axe-clean on every V6 page. Settings search, departure dialog, audit sheet, and bulk-invite chips are fully keyboard-operable. Focus returns to the opener.
- **Performance:**
  - Settings search answers within 50 ms on the client.
  - Usage breakdown for 200 members and one month loads in under 1 s on the dev stack.
  - Departure transfer for 500 items finishes in under 10 s (recorded).

## UI/UX: components and impeccable passes

**Reuse:**
- **Primitives:** `Dialog`/`AlertDialog`, `Sheet`, `Field`, `Input`, `InputOTP`, `Select`, `Switch`, `Checkbox`, `RadioGroup`, `Badge`, `Tooltip`, `Collapsible`, `Skeleton`, the shadcn `Sidebar`, `Breadcrumb`, `PendingButton`.
- **Data-views kit:** `DataListPage`, `DataTable`, `DataToolbar`, `FacetFilter`, `RowMenu`, `RowSelection`, `FloatingActionBar`, `ConfirmDialog`, `DataStates`, `DetailsCard`, `RecordPage`, `StatTiles`, `PagedFooter`, identity/number/status cells.
- **States:** `ListFailure`, `StatusPage`, `WorkspaceNotFound`; F's consolidated empty/error/loading kit once merged.
- **Settings:** `SettingsHeading`, plus one new settings row composition.
- **Existing surfaces:** two-factor enrollment (QR code, recovery-code card), session list, the existing members, invitations, matters, retention, and audit components.

Follow DESIGN.md named rules: Reserved Seal, Quiet Status, One Token Set. No hex or palette colors.

**Passes required before merge:**
1. **craft-floor:** every V6 page meets DS type, spacing, and states, with skeletons matching the layout.
2. **harden:** step-up retry, partial failures, expiry races, long Indonesian names and emails, offline.
3. **clarify:** consequence copy for departure, deletion, walls, and data controls; no plumbing.
4. **polish:** focus, hover, motion under reduced-motion, dark theme.

The impeccable detector must be clean.

## Research first

- Better Auth (pinned): twoFactor plugin (TOTP, backup codes, trusted devices), organization plugin (invitations, member removal hooks), session freshness and change-email.
- Next.js 16: route groups and redirects for `/settings/*`; Base UI Dialog/Sheet focus management.
- `Intl.DateTimeFormat` `timeZone`/`timeZoneName` options; `Intl.NumberFormat('id-ID')`.
- ESLint `no-restricted-syntax` for the formatting ban.

## Skills to use

`better-auth-best-practices`, `better-auth-security-best-practices`, `two-factor-authentication-best-practices`, `organization-best-practices`, `email-and-password-best-practices`, `shadcn`, `impeccable`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`.

## Bug-bash and owner-reported items (2026-12-19)

These behaviors are acceptance requirements for V6. They describe required Lexon behavior only; no reference-product implementation material is used.

1. **bb2-003 — useful email-verification failure or success.** Expected: opening a verification link completes verification or renders a useful retryable product page, never raw service JSON. Acceptance: simulate authentication unavailability and open the link; the user sees a safe actionable page with correct status semantics and no raw `AUTH_UNAVAILABLE` payload.
2. **bb3-001 — visibly empty password fields.** Expected: an empty sign-up password field looks empty while helper text states requirements. Acceptance: open `/sign-up` without typing; no placeholder bullets make the field appear pre-filled.
3. **bb3-002 — friendly slug validation.** Expected: team-slug validation uses plain language rather than raw schema/library messages. Acceptance: submit a one- or two-character slug; the message explains the minimum length in user terms and no raw Zod text appears.
4. **bb3-003 — intentional pending-invitations empty state.** Expected: onboarding either hides the pending-invitations section when empty or explains that there are no invitations. Acceptance: reach onboarding step 2 with none; no blank labelled area remains.
5. **bb3-005 — resilient onboarding identity failure.** Expected: transient identity failure retries locally or offers recovery without losing onboarding progress. Acceptance: force one intermittent identity failure during a later onboarding step; the user remains on that step or returns to it with entered state intact.
6. **bb3-006 — truthful current-organization row.** Expected: clicking the current organization either closes the menu or the row is disabled/announced as current. Acceptance: open the switcher and activate the current workspace; the outcome is explicit rather than a dead click.
7. **bb3-007 — suggested editable team slug.** Expected: typing a team name suggests a valid editable slug. Acceptance: type `BB3 Test Team`; a slug such as `bb3-test-team` is prefilled or suggested, and editing it does not keep re-overwriting the user's choice.
8. **bb3-008 — consistent team-form guidance.** Expected: workspace Create team and onboarding use the same slug helper text, placeholders, and validation copy. Acceptance: compare both surfaces field by field; guidance and behavior are equivalent.
9. **bb3-011 — dirty-state settings saves.** Expected: clean settings forms disable Save or explain that nothing changed; Save becomes available only when meaningful edits exist. Acceptance: open Profile and click Save without changes; no no-op PATCH/success illusion occurs, then edit a field and verify Save enables.
10. **bb3-012 — non-duplicated sidebar accessible name.** Expected: the sidebar user button exposes the user's name once, followed by relevant role/email/context. Acceptance: inspect the accessible name; it does not concatenate duplicate copies of the display name.
11. **bb3-013 — applicable step-up methods only.** Expected: password-change identity confirmation shows only methods enrolled/available for the account and makes the next step clear. Acceptance: for an account without 2FA, authenticator and recovery-code inputs are absent or clearly unavailable rather than presented as usable choices.
12. **bb3-019 — idempotent personal export request.** Expected: Request export locks after first activation or treats a repeat as the same in-progress request. Acceptance: double-click quickly; no false error appears while the archive is building and duplicate conflicting requests are not user-visible.
13. **bb3-020 — explicit invitation email validation.** Expected: invalid or empty invitation email input produces specific text explaining the problem. Acceptance: submit empty and malformed values; each receives visible and programmatically associated validation, not red styling alone.
14. **bb3-021 — consistent invitation lifetime.** Expected: invitation lifetime configuration, explanatory copy, and displayed expiry date agree. Acceptance: invite a member on a known date; the stated duration and computed expiry match exactly.
15. **bb3-022 — purposeful empty organization-matters state.** Expected: Settings → Matters with zero matters explains the empty state and offers the permitted next action. Acceptance: open the page with zero matters; the table is not bare chrome and the user understands whether/how to create a matter.

### Regression checks from merged hotfixes

Do not reopen these hotfix defects as design work; keep automated and browser regression coverage green.

- **H1 PR #369 / OB-004 and bb3-014:** when no optional feature is available, Features settings is hidden or explains that state; it never renders as a completely empty panel.
- **H1 PR #369 / OB-007:** workspace switching uses the approved loading design rather than a plain isolated “Verifying…” text loader.

## Acceptance criteria

**A. Golden-path scripts (side-by-side; reference uses its equivalent screens and calls matters "projects").** Firm "Hukum Nusantara & Rekan", owner Rina Wijaya, members Budi Santoso, Citra Lestari, Dewi Anggraini.

1. **Settings search.**
   - As Citra (member), press Ctrl/Cmd + , and type `2FA`. Expected: Security › Two-factor; Enter focuses that row.
   - Type `retention`. Expected: no result for a member.
   - As Rina, type `retention`. Expected: Retention appears.
2. **Require two-factor.**
   - Rina opens Organization → Security and switches on Require two-factor. Expected: the dialog lists Budi and Citra as not enrolled; step-up is requested.
   - Citra reloads. Expected: full-page enrollment naming the firm.
   - Citra scans the QR code, enters the code, and acknowledges the recovery codes. Expected: she lands in the workspace.
3. **Bulk invite.** Rina pastes `andi@hukumnusantara.co.id; sari@hukumnusantara.co.id, ANDI@hukumnusantara.co.id, bukan-email, citra@hukumnusantara.co.id` as Member. Expected: 3 chips plus "bukan-email" marked invalid; after sending, Andi and Sari show "Invited" and Citra shows "Already a member".
4. **Ethical wall.**
   - Rina creates matter `Sengketa Merek PT Sinar Abadi vs CV Maju` with visibility Organization (Viewer).
   - Rina restricts Dewi with reason `Konflik kepentingan: pernah mewakili CV Maju`.
   - Expected for Dewi: the matter is absent from Matters, search, and sidebar; the direct URL shows not-found.
   - Expected for Budi: he sees the matter as Viewer, and the roster shows "Organization-wide (Viewer)".
5. **Departure with successor.**
   - Budi owns matter `Uji Tuntas PT Cahaya Baru` and has 2 standalone chats.
   - Rina removes Budi. Expected: the dialog shows "1 matter you will hand on, 2 private chats archived for 30 days"; successor Citra; step-up.
   - Expected after removal: Citra owns the matter; Former members lists Budi with expiry "18 Jan 2027".
   - Rina chooses Recover to Citra on one chat with reason `Lanjutan perkara`. Expected: the audit detail shows actor, subject, and reason.
6. **Data controls and export.**
   - Rina switches off "Members may export organization work".
   - Expected for Citra in Your data: Chats is disabled and names Rina; Account and profile can be requested.
   - Rina switches it on; Citra requests Chats. Expected: step-up, then Ready with an expiry time.
7. **Delete and restore.**
   - Rina deletes test organization `Kantor Uji Coba`. Expected: it is gone from the switcher, and Account shows it scheduled with Restore until a date 30 days ahead.
   - Rina chooses Restore. Expected: it returns with its members.
8. **Formatting and recents.**
   - Rina opens tabular review `Review Kontrak Sewa 2026`. Expected: it appears first under Reviews in the sidebar.
   - In Audit, times read like "19 Dec 2026, 14:05 WIB".
   - In Profile, set WITA. Expected: the same rows read "15:05 WITA". Usage shows "1.250,5 credits".

Verdict per script: comparable / better / worse, with screenshots. Script 8 is expected to be BETTER.

**B. Server tests.** Step-up enforced for each registry entry. Two-factor requirement blocks unenrolled members on API and SSE. Walls are enforced on every surface in #30. Archived items are unreadable before recovery. Transfer is atomic. Purge runs only after 30 days. Restore is refused after the window. Data controls are enforced on export and bulk delete. The model policy rejects disallowed models.

**C. Negative tests.** Cross-tenant; non-owner policy changes; admin restore attempt; platform admin cannot read content after a two-factor reset; former member's session refused.

**D. Hygiene.** No direct `Intl`/`toLocale*` calls outside the module (lint). No raw controls in V6 files. OB-004 and OB-007 verified.

**E. CI** green with no retries. axe clean. Visual baseline changes are limited to V6 screens.

## Spec changes required (PR to `main` with history rows)

1. **LEX-ARC-001 §3.2 ethical wall:** add Organization visibility with a default role; walls exclude named members on both tiers; restrictions carry a reason. This supersedes the v1.8 deferral (F6 decision 1).
2. **LEX-ARC-001 §3.2 and §6.2 authentication:** step-up rule (5-minute freshness, second factor when enrolled) and the sensitive-operation registry. Platform-admin two-factor reset path.
3. **LEX-ARC-001 §6.3 tenant deletion:** 30-day restore window before row deletion and crypto-shredding; data is unavailable during the window.
4. **LEX-ARC-001 §6.3 departure archive:** replaces F18 "minimal v1" with successor transfer, a 30-day private archive, and audited owner recovery to a named member.
5. **LEX-ARC-001 §6.3 personal export:** per-category requests; contents add tabular reviews and skills; organization-work categories follow the organization's data controls; account data is always exportable.
6. **LEX-ARC-001 §6.2 allowlist:** an organization may narrow the reviewed allowlist and set a default, never widen it.
7. **LEX-ARC-001 §1 language scope:** English UI with Indonesian date, number, and time-zone conventions.
8. **LEX-DS-001 §5.2:** the routed Settings workspace replaces the Settings dialog, and the fixed 1000×680 "Settings dialog" pattern is retired. Add settings search and section groups. Add a new "Formatting" subsection with the #41 rules.
9. **LEX-DS-001 §5.8:** Restrict access requires a reason and is available from Members; roster grantor lines; visibility control.

## Suggested tracks (lead finalizes)

0. **Track 0 (lead):** the `shared/` contracts above, the settings section registry, the `format` module API, the step-up client hook signature, and migrations for policy, visibility, and archive.
1. **Track A — Identity and security:** `frontend/src/components/auth/*`, `frontend/src/app/(auth)/*`, `backend/src/modules/identity-access/*`, `shared/src/{auth,identity,security}.ts`, platform console (`components/platform*`, `backend/src/modules/platform-console/*`). Behaviors #1–#12, #42.
2. **Track B — Settings shell, formatting, sidebar:** `frontend/src/app/(workspace)/settings/*`, `components/settings/{settings-*,profile-settings,features-settings}.tsx`, `components/shell/*`, `components/states/workspace-not-found.tsx`, `lib/format.ts` and its lint rule, plus migrating format call sites in files no other track owns. Behaviors #13–#15, #38–#41, #43.
3. **Track C — Organization administration and lifecycle:** `components/organizations/*` except the departure UI, `backend/src/modules/organizations/*`, `backend/src/modules/lifecycle/organization-deletion*`, web-research policy endpoints, model-policy endpoints. Behaviors #16–#22.
4. **Track D — Departures:** new `components/organizations/departure-*`, `components/settings/former-members*`, `backend/src/modules/lifecycle/departure-*`, one `departure-transfer.ts` per affected domain module. Behaviors #23–#28.
5. **Track E — Matter governance, audit, usage, export:** `backend/src/modules/projects/*` (except Track D's file), `components/matters/members-dialog.tsx` and the visibility field, `components/settings/{settings-matters,audit-settings,usage-settings,personal-export-settings}.tsx`, `backend/src/modules/{audit,usage}/*`, `lifecycle/personal-export*`. Behaviors #29–#37.

Each track migrates its own files to `format`. Track D depends on Track C's member list only through the Track 0 contract.

## Deferred polish (P2)

M4-089B (optimistic settings saves beyond the switches in this slice), K1-31 (mobile hit areas; listed under C2), Indonesian honorific display (M4-017 note).

## References

Matrix rows: M4-001–M4-077 and M4-087B, M4-099B, M4-101B as cited; M2-012, M2-013, M2-123–M2-128. Critiques: K3-43, K3-44, K3-45, K3-48, K3-55–K3-59; K1-28. Audits: r4 #1, DESIGN.md drift 16/18. Owner ledger: OB-004, OB-007.

## Decisions (brief generator, under owner delegation, 2026-12-19)

1. Restore window and departure archive: **30 days** each.
2. Data controls: off for new organizations, on for existing ones.
3. New matters default to **Private**.
4. Only platform administrators can reset two-factor.
5. Settings become routed pages; the dialog is retired.
6. Numbers use Indonesian grouping; month names stay English.

## Open questions

None.
```
