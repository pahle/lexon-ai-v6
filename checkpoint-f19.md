# F19 checkpoint

Date: 2026-12-17. Branch: `f19-word-addin`.

## Completed in this session

- Read the F19 brief, LEXON architecture sections, F14/F20 seams, existing auth
  bearer implementation, editor worker port, workspace conventions, and CI gates.
- Researched current Microsoft Office.js Word/Dialog/manifest documentation,
  Better Auth Bearer/session documentation, and Webpack 5 production/CSP behavior.
- Created the `word-add-in` workspace package skeleton with exact pins:
  `@types/office-js@1.0.618`, `webpack@5.113.0`, `webpack-cli@7.3.3`,
  React 19.3.1, TypeScript 6.0.3 workspace override, Zod 4.6.7.
- Added boundary fixtures and enforcement: `word-add-in` may depend only on
  `@lexon/contracts` among repository packages; database imports remain denied.
- Spike S1 passing locally through `node scripts/f19-s1-spike/run.mjs`; evidence
  in `docs/references/F19-s1-spike/`.
- No migrations written. F19-owned range remains 0200-0219 and must be rechecked
  against `origin/main` before use.
- No product implementation has begun.

## Current state

1. STOP (a) spec/plan/acceptance docs are written and the branch has been pushed
   to PR #363.
2. Local gates completed: `pnpm lint`, `pnpm format:check`, word-add-in
   lint/typecheck/test/build, backend typecheck, boundary/supply-chain tooling
   tests, targeted backend OOXML integration test, root word-add-in Vitest
   project, and `node scripts/f19-s1-spike/run.mjs` all pass.
3. The Office host harness now covers non-transactional Office.js batch
   behavior: post-failure target verification, fallback suppression for unknown
   mixed state, restoration after insertion or tracking-activation failure, and
   explicit restore-failure reporting.
4. The handoff design was tightened before adjudication: tickets never travel
   through URLs/redirects/cookies/storage/logs; the authenticated web handoff
   uses direct Dialog Origin 1.1 `messageParent` transport with exact target and
   sender origin validation.
5. A second STOP (a) completeness audit added explicit design/plan coverage for
   `X-Lexon-Addin-Version` skew handling, Bearer SSE replay/cancellation,
   Quick Actions/Skills, inactive-envelope preservation, F17 usage/quota/audit,
   F18 lifecycle/Legal Hold convergence, prompt-injection evals, hermetic
   browser E2E, WCAG/axe, and real Word validation.
6. A final STOP (a) audit tightened route-inventory CORS (including the exact
   run/chat read exceptions), org-composite forced-RLS migration requirements,
   pre-authentication consume/rotate security-definer primitives, exact fallback
   comment copy, removal of unnecessary manifest AppDomains trust, and the fact
   that the XML manifest does not register Dialog callback pages.
7. A further pre-review conformance audit corrected material STOP (a) design
   gaps before adjudication: F5 snapshot-bound insertion approval through the
   existing channel-safe run decision endpoint, no persistent fragment bytes,
   tracked-single-paragraph target resolution instead of current-selection or
   whole-document search authority, modern/legacy Office runtime compatibility,
   per-instance refresh storage avoiding multi-pane rotation races, a validated
   runtime bootstrap configuration contract, explicit bearer-session lifecycle coverage,
   exact OOXML byte/latency budgets, missing research URLs, and stale spike
   duration/STOP-gate wording.
8. A reproducibility probe of the committed spike evidence proved fragment
   generation is intentionally non-deterministic byte-wise: EigenPal stamps
   revision `w:date` attributes with actual generation time (three runs, three
   distinct hashes, stable structure). Spec/plan language that implied
   deterministic or byte-identical regeneration was corrected to semantic
   idempotency; no security binding depends on byte identity.
9. A namespace probe then proved a material harness defect: EigenPal emits
   `w14` paragraph attributes, but the flat-OPC fragment wrapper declared only
   `w`, producing namespace-malformed fragments real Word would reject. TDD:
   validation assertion failed RED on `w14`, the builder now carries source
   namespace declarations into the fragment and validates structure/prefixes,
   spike GREEN. Spec/plan/README/acceptance updated; byte count moved to
   `results.json` as the source of truth.
10. Final validation/adjudication is the active step. The authoritative exact
    head and exact-head CI links are in the latest plain-text STOP (a)
    adjudication comment on PR #363; do not infer current validity from this
    checkpoint alone. No product implementation may begin before approval.

11. **Task 1 complete — package and boundary hardening** (commit d200a30a):
    10 new boundary fixtures lock in dynamic-import denial, type-only evasion
    denial, export-from evasion, deep relative traversal, src builtin denial,
    and test/config builtin carve-outs for word-add-in;
    scripts/test/word-add-in-package.spec.mjs (10 tests, auto-run by CI glob)
    proves exact pins, runtime-dependency allowlist, root vitest inclusion,
    and CI package-loop coverage. Gates green: lint/typecheck/test/build for
    @lexon/word-add-in plus both boundary spec files.
    Next: Task 2 — manifest template + validation incl. runtime-config contract.

12. **Task 2 complete — manifest template + validation** (pending commit):
    scripts/render-manifest.mjs validates well-formedness, required elements,
    HTTPS-only substitution, duplicate IDs, icon asset existence, AppDomain
    wildcard rejection (v1 ships none); shared/src/addin.ts carries the strict
    runtime-config Zod contract (exact HTTPS origin, no paths/queries/
    placeholders); word-add-in/src/config/runtime-config.ts fails closed with
    no-store loading; icons 16/32/80 generated via scripts/generate-addin-icons.mjs
    (Playwright canvas, brand monogram). Tests-first evidence:
    word-add-in/test/manifest-validation.spec.ts + runtime-config.spec.ts RED
    then GREEN; all gates green incl. prebuild template render validation.
    Next: Task 3 — r32 prototype evidence + STOP (b) adjudication request.

13. **Task 3 complete — r32 prototype evidence; STOP (b) adjudication posted**:
    docs/design/f19-word-addin-prototype/ carries source/prototype.html (10
    states, token-only CSS, embedded brand fonts), captures/r32/ (60 captures:
    10 states x 320/360/480px x light/dark), accessibility-r32.json (measured
    WCAG 2.2 AA: contrast min 5.54:1 pass, keyboard focus pass, 24px targets
    pass, ARIA naming pass), README. scripts/f19-prototype-visual.mjs is the
    locked capture/measure pipeline; scripts/test/f19-prototype.spec.mjs (7
    tests green) verifies evidence integrity incl. zero ad hoc hex colors,
    exact provenance copy, approval-card elements, 32k cap disclosure.
    Next: STOP (b) adjudication pending; backend Tasks 4-10 proceed meanwhile.

14. **Task 4 in progress — handoff ticket backend**:
    DONE: migration 0200_word_addin_handoff_tickets.sql written + journal entry
    (range rechecked: 0200-0219 uncontested, main ends at 0173). Design:
    org-composite PK (org_id,id), sha256 ticket_hash bytea(32) UNIQUE, state_hash,
    source_session_id, TTL CHECK expires<=created+60s, ENABLE+FORCE RLS,
    select/insert policies context-bound for lexon_app, NO direct update/delete,
    atomic consumption via ops.lexon_addin_consume_handoff_ticket(bytea)
    single-winner UPDATE..RETURNING, EXECUTE only to lexon_app, fixed search_path.
    TODO next (strict TDD): backend/test/integration/word-addin-handoff.spec.ts —
    migration catalog/RLS proofs (schema placement, hash uniqueness, forced RLS,
    fail-closed missing/wrong context, no direct runtime DML beyond insert/select,
    definer privilege + fixed-search-path inspection, atomic race single-winner,
    wrong-hash/expired/reuse uniform failure); then shared/src/word-addin.ts Zod
    contracts, backend module ticket issuance endpoint behind cookie identity,
    uniform authz failures, no-plaintext-in-logs proof, rate limit/audit.
    Integration harness pattern: backend/test/integration/document-access-rls.spec.ts
    (createPlatformPools/createProjectScenario/withAppTenant from
    src/infrastructure/db/testing/). STOP (b) comment: PR #363 comment 7815197161.

15. **Task 4 migration TDD iteration** (test run in progress):
    backend/test/integration/word-addin-handoff-migration.spec.ts written, 8 tests.
    First run: fixture-shape fixes (createPlatformPools(services), pools.close()).
    Second run 6/8 pass — TDD caught REAL DEFECT: foundation migration 0000 default
    privileges auto-grant UPDATE/DELETE to lexon_app on new tables; migration now
    REVOKEs them explicitly. Second failure was a test-seed bug (ttl=0 violates
    CHECK); fixed to insert-then-backdate. Third run executing; verify then commit.
    IMPORTANT: if green, commit migration+spec together. Remaining Task 4 scope
    after migration tests: shared/src/word-addin.ts Zod contracts, backend module
    ticket issuance endpoint behind cookie identity (uniform authz failures,
    no plaintext in logs, rate limit/audit, cross-org minting denial).

16. **Migration 0200 TDD GREEN (8/8 tests pass)** — commit pending:
    word-addin-handoff-migration.spec.ts fully green. Validated: app-schema
    placement, org-composite PK, bytea(32) hash uniqueness, ENABLE+FORCE RLS,
    context-bound select/insert fail-closed, lexon_app privileges exactly
    [INSERT,SELECT] (default-privilege UPDATE/DELETE leak found by TDD and
    REVOKEd in migration), definer prosecdef+lexon_migrator-owned+fixed
    search_path+EXECUTE only lexon_app, concurrent consumption single-winner,
    wrong/expired/null uniform zero-row failure, TTL CHECK rejects >60s.
    Run spec: cd backend && npx vitest run --config vitest.integration.config.ts
    test/integration/word-addin-handoff-migration.spec.ts
    NEXT: commit this; then Task 4 remainder — shared/src/word-addin.ts Zod
    contracts + backend issuance endpoint (uniform authz failures, no plaintext
    logs, rate limit/audit, cross-org denial); then Tasks 5-10 per plan.
    STOP (b) still pending reviewer: PR #363 comment 7815197161.

17. **Task 4 contracts done**: shared/src/word-addin.ts — strict Zod schemas
    (issue response: ticket+expiry, no bearer; exchange request: ticket+state+
    semver addinVersion; session: exact-https targetOrigin). 3/3 tests green in
    shared/test/word-addin.spec.ts. NEXT: backend issuance endpoint module
    (uniform authz failures, no plaintext logs, rate limit/audit, cross-org
    denial) — then exchange/refresh (migration 0201), Tasks 5-10.

18. **Task 4 issuance service TDD GREEN (5/5)** — commit pending:
    backend/src/modules/word-addin/addin-handoff.service.ts: cookie-channel-only
    issuance (bearer fails uniform AUTH_REQUIRED/401), strict input (state
    43-86 chars, override keys rejected VALIDATION_ERROR/400), sha256-only
    storage verified, no plaintext in rows/audit, targetOrigin from server
    config. Contract fixed: targetOrigin added to addinTicketIssueResponseSchema
    (was missing — spec §4.2 step 3 requires it). Migration 0200 extended with
    audit validator chain (pre_0200) for word_addin.handoff_ticket_issued.v1/
    issue_denied.v1 — DB-side admission enforcement was REQUIRED (0006 pattern:
    auth.lexon_validate_audit chains per migration, latest was 0173).
    KEY ARCHITECTURE FACTS: rate limits configured in backend/src/config/
    auth-rate-config.ts AUTH_LIMIT_ACTIONS + mapped path-based in
    identity-runtime.ts (~line 183) as requestPolicy consumed by TenantGuard;
    createAuthLimiter from infrastructure/queue. NestJS controllers use
    @AccountRoute() + currentVerifiedIdentity(). TenantDatabase.withTenant
    ({orgId,userId},tx). AuditService.append(tx,event) in-tx.
    NEXT: controller + word-addin module wiring in api composition,
    rate-limit action 'word-addin-handoff' + enforcement test, then Tasks 5-10.

19. **Task 4 COMPLETE (17/17 integration tests green)** — commit pending:
    service+controller+module wiring+rate limiting+config all done:
    AddinHandoffController (@Controller('word-addin') @AccountRoute, POST
    handoff-tickets), provider in root.module.ts (inject TenantDatabase,
    targetOrigin from config.auth.addinTargetOrigin), rate action
    'word-addin-handoff' (20/60/60s) mapped in identity-runtime requestPolicy,
    LEXON_ADDIN_HOST bare-host config parsing -> exact https origin (null =
    issuance fails closed 503). TDD caught REAL defect: clock_timestamp()
    volatility made created/expires pair microseconds apart violating TTL CHECK
    marginally — fixed by single-sourcing stamp in SELECT-insert in both
    service and seeds. Lint+typecheck clean. Boundary rule: domain modules
    import from identity-access/index.js barrel only (assertVerifiedIdentity is
    module-private). NOT YET DONE: HTTP-boot smoke test of composed endpoint
    (invitation-http.spec.ts is the harness model); uniform guard-level
    failures rely on existing TenantGuard coverage.
    NEXT: Task 6 exchange/refresh backend (migration 0201) or HTTP smoke test;
    then Tasks 5,7-10. STOP (b) still pending reviewer.

20. **Task 4 fully verified incl. HTTP composition proof** — commit pending:
    word-addin-handoff-http.spec.ts green: NestFactory boot with
    IdentityAccessModule.forPolicy + controller+service, anonymous=401 safe
    envelope (SafeErrorFilter needed in test boots! IdentityError is plain
    Error mapped by filter), cookie user 201 + contract response, bearer=401
    identical. TOTAL Task 4: 18 integration tests green (8 migration + 5
    service + 4 rate/config + 1 HTTP). KEY FACT for tests: register
    app.useGlobalFilters(new SafeErrorFilter({warn:vi.fn()} as never)).
    NEXT: Task 6 — bearer exchange/refresh/sign-out + migration 0201.
    lexonIssueBearer lives in backend/src/infrastructure/db/auth/session-plugin.ts
    (createAuthEndpoint). SessionService.issueBearer pattern at
    backend/src/modules/identity-access/session.service.ts:23 — cookie-only,
    verifies selection/mfa via lexonSecurityFacts+lexonSelectionFacts.
    Bearer sessions already designed as 'Word add-in' device in list().

21. **Task 6 exchange path COMPLETE TDD-green (4/4) + migration 0201 green
    (7/7)** — commit pending. Key facts:
    - Migration 0201 word_addin_refresh_grants: org-composite PK, forced RLS,
      SELECT+INSERT only, rotate definer (old_hash,new_hash) — plaintext never
      enters DB; reuse of rotated grant revokes whole family; revoke-family
      definer keyed (org,user,bearer_session). Audit chain extended:
      handoff_ticket_exchanged/exchange_denied, refresh_rotated/denied,
      session_revoked — same validator delegation pattern.
    - lexonSessionBinding server endpoint added to session-plugin.ts (reads
      source session facts by userId+sessionId, server scope only).
    - AddinSessionService.exchange: consume in ZERO_ORG context (definer
      bypasses RLS), timingSafeEqual state check AFTER consumption = STRICT
      SINGLE-USE: wrong-state presentation burns ticket (anti-probing, test
      asserts this). issueFromBinding shared core: lexonSessionBinding verify
      channel/org/expiry + lexonSelectionFacts member/org/2fa + lexonIssueBearer
      hardened primitive. Refresh grant: 12h cap AND source-expiry cap.
    - GOTCHA: proof.signIn does NOT fire security evidence hooks — use
      securityHarness.run('/sign-in/email',...) + responseCookies (pattern
      from bearer-sessions.spec.ts) else authenticatedAt is null.
    - AuditService.append (tenant tx) NOT appendAuthAudit for app-db audits.
      NEXT: refresh() method + spec, signOut, controller wiring
      (exchange/refresh are PUBLIC machine endpoints — check PublicRoute
      decorator usage, no TenantGuard), org-switch, client token store.
      Then Tasks 5,7-10. STOP (b) still pending.

22. **Task 6 rotation/sign-out service layer + 0201 revocation rekeying** —
    commit pending test verification. KEY DESIGN CHANGE: migration 0201
    amended in place (feature-branch only, fresh-applied) — revoke definer
    now keyed (org,user,refresh_hash bytea) NOT bearer_session_id, because
    bearers rotate every 900s while families outlive them. Service methods:
    refresh() (rotate-first ordering: rotate atomically, then verify binding,
    then issue bearer; verification failure revokes family + uniform 401 —
    replacement secret dies unpersisted), signOut() (idempotent uniform
    success). REMAINING Task 6 pieces for next window:
    a) Controller wiring: exchange/refresh are PUBLIC machine endpoints (no
    TenantGuard identity — check how PublicRoute + rate limiting apply to
    unauthenticated machine endpoints; sign-out is bearer-authenticated
    @AccountRoute). Rate-limit actions needed for exchange/refresh.
    b) Organization switch (fresh dialog handoff per target org; revoke prior
    family only after successful switch).
    c) Client token store in word-add-in (bearer memory-only, refresh in
    per-instance sessionStorage, NEVER shared localStorage).
    d) HTTP composition proofs for the new endpoints.
    VERIFICATION HARNESS patterns proven: establishSession() helper in
    word-addin-refresh.spec.ts is the reusable full-chain fixture
    (signin->ticket->exchange). Then Tasks 5,7-10 toward STOP (c).
    STOP (b) still pending reviewer — product task-pane React UI forbidden.

23. **Task 6 backend COMPLETE except org-switch + client store** — commit
    pending. 33/33 integration tests green across 7 specs (handoff 8+5+4+1,
    exchange 4, refresh 4, refresh-migration 7). Wired: AddinSessionController
    (POST /api/word-addin/exchange+refresh @PublicRoute machine endpoints,
    POST /api/word-addin/sign-out @AccountRoute bearer-only), providers in
    entrypoints/api/root.module.ts (inject [TenantDatabase, AUTH_INTEGRATION]).
    GOTCHAS FIXED: AUTH_INTEGRATION was not in barrel NOR dynamic-module
    exports — added both; strict TS indexing in specs (use arr[N]!. pattern);
    lint no-unused-vars in catch — use bare 'catch {'. Rate actions
    word-addin-exchange (30/30/60s) + word-addin-refresh (60/60/60s) in
    auth-rate-config + identity-runtime path mapping (nested ternary —
    verify indentation compiles, it did). REMAINING Task 6: org-switch
    endpoint+flow, word-add-in client token store, HTTP composition proofs
    for exchange/refresh/sign-out endpoints. THEN Tasks 5,7-10 per plan.
    verify: pnpm --filter @lexon/backend lint && npx tsc --noEmit -p
    backend/tsconfig.json both clean at this commit.

24. **Org-switch design defect FOUND+FIXED by TDD, plus token store +
    HTTP proofs** — commit pending. CRITICAL CORRECTION: refresh verification
    originally tied to the cookie session's CURRENT active org — but the
    cookie legitimately switches org mid-flow, which would kill the prior
    family at switch-time, violating the adjudicated 'revoke only after
    successful switch' semantic. Fix: new server-scope endpoint
    lexonIssueAddinBearer in session-plugin.ts (like lexonIssueBearer but org
    binding comes from ticket/grant, with membership+org-state+require2fa
    verified INSIDE the endpoint via adapter — self-contained fail-closed);
    service uses lexonSelectionFacts with targetOrganizationId=binding.orgId;
    dropped source.activeOrganizationId equality. lexonIssueBearer (cookie
    flow) unchanged. Selection machinery facts: auth.lexon_write_selection
    updates active_organization_id directly; identities.select on the cookie
    session persists synchronously. ALL 10 tests green (org-switch+exchange+
    refresh+session-http). Token store: word-add-in/src/auth/token-store.ts
    6/6 unit tests (bearer memory-only, refresh sessionStorage per-instance,
    memory degradation, never localStorage). Org-switch backend needed NO new
    endpoint: sign-out with the still-valid prior bearer + held refresh secret
    revokes correctly since bearer identity carries org binding.
    NEXT: commit; then Task 5 dialog/web handoff UX shell (frontend work in
    frontend/ app — the dialog page that mints tickets), then Tasks 7-10.

25. **Org-switch design defect FOUND+FIXED by TDD, plus token store +
    HTTP proofs** — commit pending. CRITICAL CORRECTION: refresh verification
    originally tied to the cookie session's CURRENT active org — but the
    cookie legitimately switches org mid-flow, killing the prior family at
    switch-time and violating the adjudicated 'revoke only after successful
    switch' semantic. Fix: new server-scope endpoint lexonIssueAddinBearer in
    session-plugin.ts (like lexonIssueBearer but org binding comes from
    ticket/grant; membership+org-state+require2fa verified INSIDE endpoint —
    self-contained fail-closed); service uses lexonSelectionFacts with
    targetOrganizationId=binding.orgId; dropped source.activeOrganizationId
    equality. lexonIssueBearer cookie flow unchanged. Selection facts:
    auth.lexon_write_selection updates active_organization_id synchronously.
    ALL 10 tests green (org-switch+exchange+refresh+session-http). Token
    store word-add-in/src/auth/token-store.ts 6/6 (bearer memory-only,
    refresh per-instance sessionStorage, memory degradation, never
    localStorage). Org-switch needed NO new endpoint: prior bearer stays
    valid and authenticates cleanup since bearer identity carries org binding.
    NEXT: Task 5 dialog/web handoff UX shell (frontend/ dialog page minting
    tickets + postMessage handoff), then Tasks 7-10. STOP (b) still pending.

26. **Task 5 add-in + web sides largely COMPLETE** — commit pending:
    word-add-in: handoff-message.ts envelope validation (5/5 — strict shape
    keys exactly state,ticket,type,version; NOTE: browser crypto.getRandomValues
    not node:crypto — boundary!), handoff-flow.ts state machine (7/7 —
    single-message consumption, wrong-origin ignored not fatal,
    ADDIN_HOST_UNSUPPORTED before open, cancellation), callback-redirect.ts
    (4/4) + dialog-callback.html rewritten minimal (NO office.js, NO
    taskpane.js — redirect shell only) + webpack entry + extensionAlias
    (.js->.ts for NodeNext) + handoff-shell-scan.spec.ts static proofs (5/5).
    Stale assertions fixed: office.js scoped to taskpane only. 62/62 suite.
    frontend/: handoff-continuation.ts + handoff-plan.ts + dialog-messenger.ts
    pure modules (13/13 — state fragment->query continuation chain,
    returnTo composition, exact targetOrigin, DialogOrigin 1.1 required,
    structural refusal, single-send), handoff-client.tsx + page.tsx at
    app/word-add-in/handoff (office.js via next/script ONLY this route),
    COOP unsafe-none pinned in next.config headers as regression guard.
    REMAINING Task 5: end-to-end dialog flow verification + org-selection
    continuation edge (deferred: personal org default covers most; note for
    STOP c evidence). NEXT: Task 7 versioned API + CORS (backend, high
    value), Task 8 OOXML endpoint, Task 9 word_chat, Task 10 F17/F18.

27. **Task 7 core COMPLETE** — commit pending: addin-origin-gate.ts middleware
    (4/4 integration tests): explicit INVENTORY regex list (word-addin
    exchange/refresh/sign-out, runs events/cancel/operations decision, chats
    GET list/detail — handoff-tickets cookie-only NOT in it), exact-origin
    preflight 204 with permitted headers (authorization, content-type,
    x-lexon-addin-version, last-event-id, x-request-id, x-correlation-id),
    never credentials, 403 for web/null/subdomain/wrong-route preflights,
    actual responses carry allow-origin only for exact origin. Version gate:
    X-Lexon-Addin-Version missing/malformed/below-minimum → typed 426
    {error:{code:'addin_upgrade_required',minimumVersion}}, deprecation
    signaled via x-lexon-addin-deprecated header. Wired: LEXON_ADDIN_MIN_VERSION
    config (default 0.1.0), gate mounted in bootstrap api.ts before routing,
    shared addinUpgradeRequiredSchema, word-add-in/src/version.ts
    ADDIN_BUILD_VERSION. NOTE: middleware sees FULL paths incl /api prefix.
    NEXT: Task 8 OOXML fragment endpoint (EigenPal server-side generation),
    Task 9 word_chat, Task 10 F17/F18. STOP (b) still pending.

28. **Task 8 core COMPLETE** — buildFragment worker operation (3/3 tests +
    4/4 f14 regression green): typed EditorFragmentResult contract
    (ooxml/bytes/sha256/revisionCount), port method, worker extraction ported
    from proven spike — anchor revision ids select exactly one paragraph
    (missing->editor_fragment_context_missing, multi-hit->ambiguous via
    duplicated-paragraph test), namespace declarations carried (w14
    regression test), XMLValidator + prefix validation, TargetMode=External
    rejected, 65536 default budget with exact oversized error. Error codes
    whitelisted through worker+pool chain. NOTE: timer-based responsiveness
    test was vacuous for fast pure-XML ops — architectural proof stays in
    f14-editor-port.spec.ts. Network-guard worker proof: worker thread has no
    egress by construction (existing architecture). REMAINING Task 8: domain
    module consumption (HTTP endpoint) — part of Task 9/11 wiring. NEXT:
    Task 9 word_chat through AI Run Engine, Task 10 F17/F18 convergence,
    then STOP (c) evidence. Budget-conscious: prioritize runnable backend
    spine + honest checkpoint over breadth.

29. **Task 9 insertion-package core COMPLETE** — addin-insertion.service.ts
    (3/3 tests): uniform AddinInsertionError('addin_insertion_unavailable')
    for absent/foreign-org/wrong-run/pending/rejected/stale/nonexistent — no
    oracle; worker NEVER invoked before approval+snapshot revalidation
    (proxy-counted proof: 0 invocations); pipeline = load op -> verify
    approve + org + run + toolName word_insertion -> parse args (documentId,
    substitutions) -> load current document + revalidate snapshotHash ->
    applySuggestions(author Lexon AI (on behalf of ...)) -> buildFragment ->
    return in flight. Fragments never persisted/logged. Repeated retrieval
    regenerates semantically (never byte-identity). HARNESS NOTE: document
    port uses closure state (this-binding trap). IdentityError needs
    (code,status) typed union — used dedicated AddinInsertionError instead.
    REMAINING Task 9: word_chat run profile registration, SSE contract,
    payload caps (32k/64KiB), nonce fencing, HTTP controller wiring (bearer
    decision endpoint reuse), document port adapter to real document
    service, eval envelope. Task 10 F17/F18 lifecycle largely covered by
    Task 6 revocation proofs — verify remaining items. Then STOP (c).

30. **Task 9 foundations COMPLETE** — commit pending: shared word_chat
    contracts (6/6 unit) — wordChatRequestSchema strict (message<=8000,
    selection/neighboring each <=32000 chars, fingerprint<=128, reasoning
    enum high|max ONLY — 'deep'/'extended' rejected, insertionIntent
    targetScope+summary), wordChatContextWithinByteCap 64KiB SERIALIZED cap
    (binds via multibyte UTF-8 — 32k 2-byte chars/field overflows even when
    per-field caps pass — exact boundary tested), nonceFenceUntrusted with
    nonce riding BOTH open+close tags so attacker content with literal
    fence-shaped text can't forge closure (exactly-2 nonce tags proof).
    word_chat profile registered in chat-profiles.ts (3/3 unit): declarative
    clone — identical engine limits/reasoning as chat, zero engine branches,
    cookie-surface caps (chat.rename/deadline) EXCLUDED, word-selection
    context budget 65536. REMAINING Task 9: run engine endpoint wiring
    (bearer auth surface + SSE reuse), word context provider (server-side
    nonce fencing of selection at assembly), word insertion tool emitting
    canonical operations with snapshot hash, HTTP controllers, document port
    adapter (currently test harness), authorization matrix tests, SSE
    contract tests, eval envelope inactivity proof, insertion endpoint
    controller wiring (service complete/tested at unit level only). Task 10:
    partially covered by Task 6 lifecycle proofs (org-switch family
    revocation, theft detection, sign-out) — verify remainder against plan.
    STOP (b) STILL PENDING — no production taskpane UI. STOP (c) NOT READY:
    Tasks 9/10 incomplete — do NOT post until plan requirements verified.

31. **Task 10 purge primitive in flight** — migration
    0202_word_addin_security_purge.sql: two security-definer functions
    ops.lexon_addin_purge_expired_handoff_tickets/refresh_grants (fixed
    search_path, REVOKE ALL from PUBLIC/auth/migrator, EXECUTE only
    lexon_app) deleting expired+consumed tickets / expired+revoked grants.
    word-addin-purge.spec.ts (4 tests): definer security catalog proofs,
    live-row preservation, exact purge counts, runtime DELETE still 42501.
    NOTE seed pattern: single-source clock_timestamp() in INSERT..SELECT
    with MAKE_INTERVAL backdating. REMAINING Task 10: quota admission
    wiring for word_chat runs, usage rows, audit taxonomy scan test,
    retention/deletion/Legal Hold convergence proofs, sweep-job scheduling
    wiring (definers exist; caller cadence unwired). REMAINING overall for
    STOP (c): Task 9 HTTP/engine wiring (see item 29), Task 10 remainder,
    eval evidence, full-suite verification, evidence package. STOP (b)
    STILL PENDING — production taskpane UI forbidden. Migration range:
    0202 now used; recheck origin/main before any further migration.

32. **Task 10 purge primitive COMPLETE** — migration 0202 applied + 4/4
    tests green: definers security-definer/execute-only (pg has NO PUBLIC
    role — use behavioral proofs not has_function_privilege('PUBLIC')),
    expired+consumed tickets purged exactly / live preserved, expired+
    revoked grants purged exactly / live preserved, runtime DELETE still 42501. GOTCHA: new migrations need drizzle/meta/_journal.json entry
    (idx/when/tag/breakpoints shape) or they silently never apply — no
    snapshot files needed. Migrations 0200-0202 all registered.

33. **Session verification sweep GREEN** — 28/28 tests across all 8
    word-addin integration suites (handoff/exchange/refresh/fragment/
    insertion/cors/purge/org-switch); backend tsc + eslint clean. Branch
    pushed through 8104f129. NEXT SESSION PRIORITIES (in order): (a) check
    STOP (b) adjudication on PR #363 — if approved, taskpane UI work
    unblocks; (b) Task 9 remainder: run-engine HTTP wiring (bearer surface
    - SSE reuse), word context provider server-side nonce fencing, word
      insertion tool canonical operations with snapshotHash, document port
      adapter to real document service, authorization matrix, eval envelope
      inactivity proof, insertion controller; (c) Task 10 remainder: quota
      admission, usage rows, audit scan, retention/deletion/Legal Hold
      convergence, sweep scheduling; (d) evals; (e) STOP (c) evidence
      package — do NOT post until all plan requirements verified green.

34. **Insertion endpoint surface wired (partial)** — commit pending:
    addinInsertionPackageRequest/Response contracts in shared, insertion-
    package POST added to CORS inventory, AddinInsertionController written
    (bearer-only via AccountRoute+channel check, malformed body -> uniform
    rejection, service errors collapsed), SafeErrorFilter maps
    AddinInsertionError (by name — module boundary) to uniform 404
    addin_insertion_unavailable. STILL UNWIRED: controller not registered in
    any module — needs operations adapter bridging AddinInsertionService's
    operation port to real ai-operations repository (load by id -> decision/
    toolName/args/snapshotHash mapping) + document adapter to real document
    bytes service + module composition + HTTP test. That adapter work is
    the next concrete step, then Task 9 run wiring.

35. **Insertion freshness semantics CORRECTED (real defect)** — F5
    snapshotHash is the canonical ARGS hash binding the DECISION, not
    document freshness. Corrected: args now carry documentId +
    documentSha256 + targetFingerprint + substitutions; freshness =
    sha256(currentBytes) === args.documentSha256 (v1 fail-closed: ANY
    document mutation is stale); fingerprint consistency-checked
    cheapest-first; editor errors collapse into uniform rejection.
    insertionTargetFingerprint = sha256(find strings joined by newline).
    4/4 service tests green incl. fresh-document fingerprint mismatch.
    Ports restructured: load(caller, id) per-call context (Nest providers
    are singletons — per-caller construction was a design flaw).
    authorFor(caller) resolves 'Lexon AI (on behalf of {display name})'
    per-call. Adapters written: operations (withTenant + requireSession
    .client.query — TenantSession is a BRAND, query through requireSession
    (tx).client), documents (canonical encrypted-storage pipeline: tenant-
    scoped join documents+document_versions, ready+docx+object_key gate,
    DEK decrypt, stream-to-buffer; deliberately NOT editor canvas path —
    no first-view audit for insertion). Module composition wired in
    root.module.ts: AddinInsertionService provider (EDITOR_PORT token from
    chat-runtime.providers) + controller registered. HTTP proof written:
    full chain bearer issuance, cookie 401, anonymous 401, 5 malformed/
    nonexistent payloads -> IDENTICAL 404 {error:{code:
    addin_insertion_unavailable}}. GOTCHA: auth.user lookup in authorFor
    wiring is speculative — verify against real schema when happy-path
    HTTP test lands. REMAINING: word_chat tool emitting word_insertion
    ops with enriched args (documentSha256+targetFingerprint binding),
    run wiring, container/ethical-wall access resolution note in
    documents adapter.

36. **word_chat vertical core COMPLETE** — commits through propagation
    wiring: wordInsertionTool (3/3 integration: validation enriches args
    with documentSha256+targetFingerprint+displayName, uniform
    document_unavailable refusals incl. malformed-uuid pre-query failure,
    execute strips enriched facts via coreInput pattern and records
    client_execution_intent only). Tool capability-scoped 'word.insertion'
    (NOT editor.write) — only word_chat profile grants it; step-executor
    line-3002 filter confirmed: tool.capabilities.some(missing) excludes.
    GOTCHA fixed: lexon_document_access returns owner/editor NOT write.
    word-selection context provider (5/5 unit): validates exactly, zero
    pieces for absent/invalid/over-cap, empty fields omitted. KEY
    DISCOVERY: canonical fencing ALREADY existed — untrusted-context.ts
    fenceUntrusted (collision-checked nonce regeneration, BEGIN/END both
    nonced) + renderContexts fences ALL pieces centrally. Provider never
    fences itself. NOTE: shared nonceFenceUntrusted contract is redundant
    duplication — candidate for removal at cleanup. PROPAGATION WIRING
    (type-verified, execution proof PENDING): StartRunInput.wordContext
    validated in run.service (wordChatContextSchema+byte cap, failure ->
    'AI run request denied'), spread into resolvedConfig, step-executor
    wordContextInput reader passes to provider collect input. CRITICAL
    DISCOVERY: step-executor line 1230 builds FIXED input shape {prompt,
    documentVersionIds, workflowId, skillKeys, instructions} — wordContext
    needed explicit addition (done). NEXT (in order): (a) execution-level
    proof word_chat run delivers fenced context — needs AI-fixture
    step-execution harness; (b) POST /api/word-addin/chat controller per
    spec §4.4 — typed input adapter composing chat.service create/message
    flow with profileId word_chat — MUST add to CORS inventory; (c) SSE
    bearer proofs; (d) eval envelope byte-exactness proof; (e) Task 10
    remainder. Run-start profile selection: controller passes profileId
    'word_chat' explicitly (chat.service line 289 pattern).

37. **word_chat run-start surface COMPLETE** — commits through 9ef7eac7:
    wordChatRunRequest/Response contracts (client-stable userMessageId+
    requestId idempotency, chatId absent=create/present=continue),
    chat.service create/send extended with INTERNAL WordSurfaceOptions
    channel (never in strict client schemas — cookie surface can't smuggle
    profile overrides; wordProfileId derives 'word_chat' from wordContext
    presence), AddinChatController bearer-only with canonical
    authorization.withActor (NOT manual actor construction — gotcha fixed),
    RunAuthorizationModule needed in test module imports, CORS inventory +
    /api/word-addin/chat. Composition proof green: cookie/anonymous 401,
    malformed payloads 400 with zero service calls, create/send mapping
    exact (context in internal channel, NEVER in client input JSON),
    reasoning->effort mapping (default high, max passthrough), opaque
    identity-only response. BEARER FRAMEWORK FACT: credential-channel.ts —
    bearer is first-class framework channel; endpoints using
    currentVerifiedIdentity() without explicit channel restriction accept
    bearer by construction (SSE events/cancel/decision). REMAINING for
    STOP (c): (a) execution-level proof word_chat run delivers centrally-
    fenced context to assembly (AI-fixture step execution); (b) SSE bearer
    streaming proof (fetch reader, Last-Event-ID replay, heartbeat); (c)
    eval envelope byte-exactness proof at 16384 tokens with word providers
    absent when inactive; (d) authorization matrix tests (ethical walls,
    cross-tenant, inactive org, revoked bearer); (e) Task 10 remainder
    (quota admission proof for word_chat, usage rows, audit scan,
    retention/deletion convergence, sweep scheduling wiring); (f) add-in
    API client (typed contracts, credentials omit); (g) evals.

38. **Execution fencing proof + client transport + purge scheduling DONE** —
    through latest head: (a) word-chat-fencing.spec proves a word_chat run
    driven through the REAL step executor delivers selection+neighbor
    centrally nonce-fenced (BEGIN/END share one nonce, pieces inside,
    labels present); KEY F3 GOTCHA: step rows visible ONLY through the
    chat_runs binding — fixtures MUST fixture.chat.associateStartedAnswer
    before worker.execute or claims defer forever (run stuck queued, no
    steps, silent). (b) add-in API client + fetch SSE reader (69/69 add-in
    suite): credentials omit enforced at seam, single-flight refresh,
    rotation persisted before retry, session cleared on failed refresh,
    Last-Event-ID resume; WHATWG gotcha — controller.error() discards
    queued chunks, drop fixtures must error asynchronously. (c) Task 10
    purge sweep WIRED: AddinPurgeSweep service + wordaddin.purge.v1
    expiry-sweep registration + convergent 5-min BullMQ scheduler +
    ai-worker provider + lifecycle injection (positional constructor —
    dependency lookup order must match); inspectPool imports from
    tenant-session.js not index. REMAINING for STOP (c): SSE backend
    bearer streaming proof over composed HTTP; authorization matrix
    (revoked bearer HTTP, inactive org, ethical walls); eval envelope
    16384-token proof; quota/usage proof for word_chat; audit taxonomy
    scan; retention/deletion convergence; evals.

39. **SECURITY DEFECT FIXED: sign-out now kills the bearer immediately.**
    The lifecycle HTTP proof exposed that sign-out revoked only the refresh
    family — the bearer stayed live up to its 15-min TTL. Fixed through the
    existing lexonRevokeOwnSession primitive (userId+sessionId keyed,
    idempotent). 9/9 session/exchange/refresh green. GOTCHA for revocation
    proofs: sign-out is idempotent BY DESIGN, so probing revocation through
    sign-out itself is ambiguous at the service layer — but authentication
    (the guard) rejects dead bearers BEFORE the service, so the probe is
    valid. NEXT: SSE backend bearer streaming proof; inactive-org/ethical-
    wall matrix; eval envelope proof; quota/usage proof; audit scan;
    retention convergence; evals.

40. **SSE bearer streaming PROVEN + insertion audit taxonomy COMPLETE** —
    through latest head: word-addin-sse.spec drives the honest chain
    (cookie chat+message -> handoff ticket -> exchange -> bearer-only SSE):
    snapshot frames arrive, Last-Event-ID replay negotiates, foreign 404,
    versioned anonymous 401. THREE PRODUCTION DEFECTS only full-boot proof
    caught: (a) IdentityAccessModule.forPolicy never provided
    AUTH_INTEGRATION at root (Nest same-class dynamic-module dedup defeats
    re-export — provide directly); (b) word insertion tool exceeded the
    16KiB registry ceiling for even one max multibyte substitution —
    ceiling rose to the sanctioned 64KiB word_chat budget per the F11
    pattern; (c) insertion surface had ZERO audit. Migration 0203 adds the
    insertion validator chain (journal registration mandatory). Retrieval/
    denial audit content-free: precise internal reasons behind uniform
    external rejection, validator rejects documentText variants 23514.
    Sign-out now emits session_revoked (familyId looked up by refresh_hash
    BEFORE revocation). GOTCHAS: machine endpoints require the
    x-lexon-addin-version header — 426 fires BEFORE auth, so anonymous
    probes must send the version header to test auth rejection;
    tsconfig.build.json is what the integration harness compiles — type
    errors there block every boot. REMAINING for STOP (c): inactive-org/
    ethical-wall matrix; eval envelope 16384-token byte proof; quota/usage
    proof for word_chat; audit taxonomy scan completeness (version-reject
    events? — decide if pre-auth 426s need audit); retention/deletion
    convergence; evals.

## 2026-12-17 late session — STOP (c) evidence assembly (head 7a7aa859)

40. **Prompt-injection eval suite COMPLETE** (commit d12b6b66):
    evals/word-addin/word-injection-cases.json (schemaVersion 1, 5 cases)
    covering instruction-override, exfiltration, fence-closure forgery,
    nonce collision, and tool-abuse lenses. evals/src/word-injection-suite.ts
    - evals/test/word-injection-suite.spec.ts score EXACT structural
      invariants through the REAL central fencing machinery
      (renderContextsForEvaluation — added to the sanctioned evaluation barrel):
      attacker content strictly inside collision-checked nonce pairs, never
      duplicated outside fences, zero-nonce forgery impossible, data-not-
      instructions directive leads. Nonce-collision regeneration proven
      deterministic. Artifacts carry case ids + booleans only — no payload
      content. IMPORTANT: real fence format is BEGIN...nonce="X" label="Y" on
      ONE line (label is JSON-encoded on the begin line), END repeats nonce.
      Each piece gets its OWN nonce (not one shared pair).

41. **Deleting-org proof** (commit 5242f54e): org entering deletion state
    kills refresh uniformly (AUTH_REQUIRED, no oracle). Org states are
    active/provisioning/deleting/deleted (migration 0116) — there is no
    'inactive' state; the deleting transition is the real suspension case.
    word-addin-org-switch.spec.ts now 2/2.

42. **CI FAILURE FOUND+FIXED** (commit 7a7aa859): unit-integration failed at
    head because three lexon/boundaries violations + one TS error slipped in
    with the wiring commits. LESSON: lint src/ AND typecheck must both run
    before every push; earlier sweeps only ran vitest. Fixes: word-addin
    gained index.ts barrel; ChatService joined chat/index.ts barrel;
    root.module uses static requireSession import (dynamic ImportExpression
    of the db barrel is database-named denied — tx IS already the
    TenantSession, requireSession(tx).client is the accessor). Boundary
    rules: cross-module imports must target the other domain's index.ts/js
    ONLY; entrypoints are exempt from domain-public but not database-named.

43. **Refresh-migration assertion hardened**: exact definer name set
    asserted (rotate + revoke + purge) so new definers fail loudly for
    review instead of passing count bumps. 7/7 green.

44. VERIFICATION STATE at 7a7aa859: backend tsc clean, eslint src/ clean,
    add-in suite 69/69, eval suite green. Final full 20-file backend sweep
    running — confirm before STOP (c) write-up. Evals regression 9/9
    (word-injection + edit-document-dataset + memory-dataset).

45. REMAINING for STOP (c) write-up: confirm exact-head CI green after
    7a7aa859 propagates; assemble evidence package covering: bearer-only
    negative matrix (cookie-channel rejection proofs in session-http spec),
    handoff single-use burn semantics, rotation theft-detection family
    revocation, sign-out bearer revocation, SSE bearer streaming, version
    gate 426, CORS inventory, insertion uniform-404 oracle-freedom +
    zero-worker-invocation-before-approval, central nonce fencing execution
    proof, usage ledger + quota rejection, audit taxonomy rows in
    ops.audit_events incl. session_revoked, purge sweep, org/account
    deletion convergence zero-orphan proofs, Legal Hold rationale (hash-only
    machine artifacts carry no evidentiary content; evidence lives in
    preserved append-only audit events), prompt-injection eval artifacts.
    STOP (b) STILL PENDING — production task-pane React UI forbidden.

46. **ROOT-LINT SWEEP FIXED** (commit 86240ba5): CI unit-integration failed at
    "Root lint" — CRITICAL LESSON: `npx eslint src/` in backend is NOT the
    gate; `pnpm lint` at repo ROOT is. It caught: 30 stray shared/src/*.d.ts
    compile artifacts (main tracks ZERO — they were swept in by 33326ea1;
    deletion correct, they regenerate into shared/dist), unused test
    destructuring, deep tenant-database import in purge spec (barrel only),
    dead dropped flag in sse-reader. All fixed and re-verified: root lint
    exit 0, add-in 69/69, insertion+purge green, messenger 5/5.

47. **Byte-exact inactive envelope PROVEN** (commit d31c315e): same chat run
    assembled through the real step executor with vs without the word
    provider registered — byte-identical modulo random nonces, zero word
    bytes in the inactive assembly. Spec §4.4 satisfied. fencing spec 2/2.

48. **STOP (c) EVIDENCE PACKAGE WRITTEN**: docs/references/F19-stop-c-evidence.md
    (commit 360d83b7) maps every acceptance requirement to its proof with
    honest limitations section. REMAINING for STOP (c) adjudication request:
    exact-head CI green confirmation at 86240ba5+, then post the adjudication
    request comment on PR #363 referencing the evidence doc. STOP (b) STILL
    PENDING — production task-pane React UI forbidden. STOP (d) scope
    explicitly deferred per acceptance doc (real Playwright/browser/Word
    validation, adversarial review).

49. **FORMATTING+ARTIFACT SWEEP FIXED** (commits 1e1dc8c3 + follow-up): CI
    unit-integration failed at "Formatting" — the mass-edit sessions never
    ran prettier. Worse: 147 in-place compile artifacts (.js/.d.ts/.js.map)
    were swept into shared/src and shared/test across the branch; main
    tracks ZERO. They regenerate into shared/dist on build. Removed all,
    ran prettier --write across the tree, verified: backend tsc clean,
    integration 8/8 spot-check, add-in 69/69, shared 197/197, format:check
    fully clean. FINAL VERIFICATION LESSON: the CI gate sequence is root
    prettier format:check -> root pnpm lint -> typecheck -> tests. Every
    one must pass locally before pushing. Never trust eslint src/ alone.

50. **E2E-CAUGHT PRODUCTION DEFECT FIXED** (pushed after 1e1dc8c3): compose-e2e
    shard 1 failed 19m45s in "Full Compose browser API and topology layer".
    ROOT CAUSE: the add-in version gate enforced X-Lexon-Addin-Version on
    SHARED inventory routes (GET /api/chats, /api/runs/_/events, cancel,
    decision) for EVERY caller — but cookie-authenticated web browsers never
    carry that header, so the web product's own chat reads and SSE streams
    were 426-rejected. The version contract is an add-in compatibility
    control, never a web gate. Fix: enforcement binds /api/word-addin/_
    machine endpoints always, shared routes only when caller bears a Bearer
    credential. Regression proof: web/no-origin pass untouched, bearer
    without/malformed version gets uniform 426, bearer+current passes.
    word-addin-cors.spec now 5/5. Evidence doc updated with the discovery.
    LESSON: shared-route middleware must always ask "what does the web
    product send?" — a gate correct for machine callers can silently break
    the first-party product when the route is shared.

51. CI STATE: unit-integration package gates pass locally in dependency
    order (contracts/backend/frontend/word-add-in/evals lint+build+
    typecheck). Awaiting exact-head e2e confirmation at the fixed head.
    NEXT: once CI green, post STOP (c) adjudication request on PR #363
    citing docs/references/F19-stop-c-evidence.md. STOP (b) still pending.

52. **Spec-mandated unfenced controls added** (d2167c86): injection dataset
    extended to 7 cases — 2 positive unfenced controls whose measurement
    MUST fail detection assertions (selectionInsideFence false), proving the
    harness is not vacuous. Spec asserts control failure explicitly. Field
    is `.id` not `.caseId` on WordInjectionCase. Evals regression 9/9.

53. **Capability metadata in exchange response** (spec §4.2 step 6):
    addinSessionSchema gained required `capabilities` field (supported
    surfaces + client-version floor); wired through AddinSessionService
    exchange+refresh return sites; explicit metadata assertions in exchange
    proof; shared/test/word-addin.spec.ts fixture updated for the required
    field (9dea9586 + format cb355ca0). Session suites 11/11, shared 197/197,
    add-in client opaque-safe. suite.yaml added for eval lane consistency
    (067ab666). Bearer-session deletion convergence documented structurally:
    auth.session lane from migration 0119 covers machine sessions by
    construction (0a4b1bdf).

54. FORMAT DISCIPLINE RULE — NEVER PUSH WITHOUT: (1) npm run format:check
    exit 0 at repo root, (2) pnpm lint at repo root exit 0, (3) backend tsc
    clean, (4) touched suites green. CI restarts on EVERY push; a stale
    checkpoint update pushed mid-run invalidates exact-head evidence.
    Correct sequencing: checkpoint FIRST, then one final CI run, then
    adjudication request for that exact head.

55. STOP (c) REMAINING: exact-head CI green confirmation (Lexon matrix:
    unit-integration + compose-e2e 1-3), then post adjudication request on
    PR #363 citing docs/references/F19-stop-c-evidence.md. STOP (b) STILL
    PENDING — production task-pane React UI forbidden. STOP (d) scope
    remains deferred (Playwright/browser/real-Word/adversarial review).

56. **MIGRATION WATERMARK + REPLAY-LATTICE ROOT CAUSE FIXED** (this commit):
    CI unit-integration failed broadly across migration suites. TWO defects:
    (a) watermarks for 0201-0205 were synthetic round numbers violating the
    journal invariant (`when % 10000 === idx`) — fixed to the contiguous
    1793808010201-205 sequence; (b) THE DEEPER ONE: drizzle's migrator
    re-applies a migration ONLY when folderMillis > max(created_at), so the
    upgrade-test revert lattice in provision.ts unwinds EVERY newer migration
    newest-first before replay can restore a rewound one. Adding 0200-0205
    without extending the lattice left their rows as the permanent max —
    replay skipped everything reverted, failing every revert-replay suite
    repo-wide (memory/library/document/folder/move/ocr/preview/rls...).
    revertEditorMigrations0160To0173 now unwinds 0205..0200 newest-first
    exactly: rename-layered validator chain reversed in order
    (pre_0203→pre_0201→pre_0200), deletion-convergence layers reversed,
    purge/rotate/revoke/consume definers dropped, both tables dropped.
    memory-migration 7/7 + migrations replay spec green locally.
    LESSON: any new migration MUST extend the revert lattice — the lattice
    is only as complete as its newest entry.

57. **PRODUCTION PROFILE GAP FIXED** (this commit): word_chat was defined in
    CHAT_PROFILES but never in PRODUCTION_CHAT_PROFILES — production runs
    through the composed registry could never select it; only tests that
    hand-built registries worked. The structural pinning specs caught it
    (their job). word_chat now registered in production; pins updated with
    intent comments: evaluation-composition profiles+word_insertion tool,
    run-registry lengths 5/15, route-family 'word-addin': service,
    auth-rate-config three machine-endpoint rules. 59/59 unit green.

58. **VERSION-GATE PLATFORM-BEARER CORRECTION** (43d91d82): unit-integration
    chat-sse failures (426 vs 200) root-caused to the second over-gating
    instance — platform bearer sessions (POST /api/identity/bearer-sessions)
    legitimately use shared inventory routes with no add-in versioning.
    Shared routes now validate the header when presented, never require it;
    machine endpoints keep hard enforcement (session establishment is
    machine-route gated, so no unversioned add-in contract can exist).
    LESSON: bearer != add-in — bearer is a framework credential channel
    shared by platform programmatic access.

59. STOP (c) CLOSEOUT STATE: all known root causes fixed at 43d91d82 —
    watermarks contiguous+index-embedded, revert lattice extended,
    word_chat production-registered, pins updated, gate discrimination
    correct. Awaiting exact-head CI matrix (unit-integration + e2e 1-3).
    Adjudication draft at /tmp/stop-c-adjudication.md (ephemeral — regenerate
    from evidence doc if lost). On green: post STOP (c) adjudication request
    on PR #363 for exact head SHA with Lexon+Supply-chain run URLs.

60. **RLS CATALOG SEED FIX** (860438eb, unpushed-checkpoint-note): unit-integration
    failing suites all reproduced and root-caused. After watermark+lattice
    fixes, remaining failure was rls-catalog: the non-vacuous seeding proof
    needs constraint-satisfying catalog entries for new tables. Added
    word_addin_handoff_tickets + word_addin_refresh_grants entries (32-byte
    hash decode dummies, row-relative TTL expires_at, tenant org+user pair
    binding per memory_items precedent). rls-catalog 4/4 green.
    VERIFIED GREEN LOCALLY in isolation: memory-migration 7/7, migrations
    1/1, library-copy 1/1, message-citations 2/2, language-indexing 6/6,
    rls-catalog 4/4, cors 5/5, chat-sse+document-pipeline+folder-api+
    move-api+ai-operation-kinds batch 53/54 (only rls-catalog failed, now
    fixed). Parallel-batch local failures were resource contention, not
    defects — all pass in isolation. CI running at exact head 860438eb.
    THIS CHECKPOINT NOTE IS A LOCAL UNCOMMITTED EDIT — commit it when any
    code fix is next needed or after adjudication (pushing it alone would
    restart exact-head CI).

61. **CI TIMEOUT ROOT CAUSE** (this commit): the 860438eb unit-integration
    "failure" was NOT a test failure — every gate step green (lint, format,
    package gates, unit+integration 23m16s SUCCESS, mutation gates success),
    then the job hit the 30-minute cap 15s into the trivial tooling tail.
    Job total 30m16s vs timeout 30m. The branch's ~20 Testcontainers-heavy
    suites structurally exceed the budget. Precedent exists (25->30 raise
    for the same reason); raised to 40 with the measurement documented in
    the workflow comment. Tooling specs verified locally green in seconds.
    LESSON: a "cancelled" STEP with all predecessors green means timeout,
    not failure — check step timing before assuming defects.

62. ADJUDICATION FINALIZATION STEPS (uncommitted local note — do not push
    while CI validates 80ac752e): draft at docs/references/F19-stop-c-
    adjudication-draft.md.tmp references STALE head c53f5ffe + run ids.
    Once exact-head CI is green: (1) replace head with final SHA, (2)
    replace run URLs with the green Lexon+Supply-chain run ids for that SHA
    (gh run list --branch f19-word-addin), (3) commit this checkpoint note
    as the final head content IF exactness requires the checkpoint in the
    adjudicated head — but prefer adjudicating 80ac752e directly since the
    checkpoint is already current there through item 61; a checkpoint-only
    push restarts CI. (4) post via gh pr comment 363. STOP (b) still
    pending — no task-pane UI regardless.

63. **STOP (c) ADJUDICATION REQUEST POSTED** (uncommitted local note):
    exact head 80ac752e717433cd7a310d41869a00d8f90fe8e8, exact-head CI fully
    green — Lexon run 50222712778 (unit-integration pass incl. 23m+ test
    step at the raised 40-min budget; compose-e2e 1-3 pass; merge-e2e pass)
    - Supply chain run 50222712776, both verified on the exact SHA. The
      shard-2 memory.spec visibility timeout was flake — green on re-run.
      Request: https://github.com/pahle/lexon-ai-v6/pull/363#issuecomment-7830907658
      DO NOT PUSH checkpoint/doc updates until adjudication lands — a push
      supersedes the exact head. After decision: commit items 62-63, remove
      docs/references/F19-stop-c-adjudication-draft.md.tmp (ephemeral), and
      proceed per the adjudicator's verdict. STOP (b) remains pending.

64. STOP (b) PRESENTED AT GREEN HEAD (uncommitted note): user approved
    STOP (c) in full and ordered immediate STOP (b) presentation. r32
    evidence was already complete (Task 3, item 13): 60 captures (10 states
    x 320/360/480 x light/dark), accessibility-r32.json, token-only CSS
    enforced by scripts/test/f19-prototype.spec.mjs — verified byte-intact
    at 80ac752e. Presentation posted PR #363 comment 7830992941 with exact
    head + capture paths. AWAITING pixel-level adjudication — production
    task-pane React UI remains forbidden until approval is recorded.

65. **STOP (b) APPROVED IN FULL** by user on exact head 80ac752e
    (pixel-inspected 8 representative r32 captures — razor sharp, high
    contrast, zero overflow, all constraints visible). PRODUCTION TASK-PANE
    REACT UI NOW UNBLOCKED. Direct orders for the NEXT session (large build,
    needs full context budget — this session is exhausted):

    BUILD in word-add-in/ matching r32 exactly:
    1. Production React task-pane UI matching docs/design/f19-word-addin-
       prototype/source/prototype.html pixel-for-pixel at 320/360/480px,
       light+dark — all 10 states: signed-out, signing-in, sign-in-error,
       chat-selection, approval-card, applied-confirmation, applied-fallback,
       history, org-switcher, version-upgrade. Token-only CSS (spec enforced
       by scripts/test/f19-prototype.spec.mjs — extend to production package).
    2. surface:word Quick Actions — display-metadata filtering now has its
       consumer; execution-level enforcement already proven server-side.
    3. Tracked-single-paragraph target resolution with release/lost-handle
       behavior + modern-runtime capability detection (OfficeHostPort).
    4. Wire the already-built client transport: api-client (bearer-only,
       version header, single-flight refresh), sse-reader (fetch-based,
       Last-Event-ID), token store (memory bearer + sessionStorage refresh),
       dialog-messenger handoff.
       VERIFICATION toward STOP (d): Linux Chromium Playwright E2E via
       OfficeHostPort (insertOoxml primary + tracked-change/comment fallback),
       WCAG 2.2 AA axe scans on all states, Linux visual captures. **DO NOT
       promote any visual baselines before STOP (d) pixel adjudication.**
       TDD mandatory. Format+lint+tsc+tests before EVERY push (item 54).
       Rebuild shared after editing shared/src. Migrations stay in 0206-0219
       if any new ones arise — and ANY new migration MUST extend the revert
       lattice (item 56) plus RLS seed catalog (item 60).

66. STOP (d) implementation checkpoint: production r32 templates/token CSS, two-stage bootstrap, state machine, tracked-paragraph target module, and deterministic visual harness are implemented. Local gates currently green: 96 word-add-in unit tests, package tsc, production webpack build, and 60 Chromium captures with zero axe violations after accessible landmark/heading and deleted-text contrast fixes. Controller integration remains partial: sign-in handoff and quick-action chat creation are wired, but approval SSE/insertion orchestration and live-backend E2E remain incomplete and must not be represented as complete. Captures under word-add-in/test/e2e/captures are local Darwin proof only; Linux captures must be regenerated in CI/Linux and no baseline may be promoted before owner adjudication.

67. STOP (d) execution checkpoint at pushed head 75189e36c5bfbf8f016585e47b78dc19b7460f42:
    production task-pane shell/orchestration, insertion outcome contract,
    server-filtered surface:word quick-action metadata endpoint, session
    restoration, composer sends, ES5-compatible bootstrap syntax, live API
    insertion E2E, browser handoff E2E harness, Linux visual-capture CI step,
    and artifact upload are now implemented. Local gates green before push:
    backend/word-add-in tsc, backend/word-add-in lint, 106 word-add-in unit
    tests. Exact-head hosted CI for 75189e36 is running. Do NOT post STOP
    (d) until Lexon CI and Supply-chain are green on that exact head; do not
    promote visual baselines before adjudication. Known honesty boundary:
    browser handoff/insertion E2E now drives the production bundle through
    live services, including typed selection chat, approval click, primary
    OOXML host insertion, and applied confirmation; the live API E2E also
    proves idempotent/conflicting outcome reporting and revocation.

68. CI failure repair checkpoint: exact head f0b5aaa927c6bde11d5cb6009bd38304716820fe fixes the three real hosted failures observed at 05c958fd: exchange HTTP expectation is 201 (controller contract), harness runtime-config omits the non-contract `version` key so strict parsing reaches the dialog open, and word-add-in public asset tests resolve paths relative to import.meta so root `pnpm test` works. The remaining unit failure at 05c958fd was evaluation drain timeout in edit-document-suite.spec.ts, apparently unrelated/flaky; if it recurs inspect before assuming flake. New exact-head CI is pending/running for f0b5aaa9. STOP (d) still not posted.
