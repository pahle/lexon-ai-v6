# F6 review — Projects & ethical wall (closed 2026-12-03)

- Merged to main: #92 squash f7118e01 (2026-12-03). 33 PRs into f6-projects (#93-#134). Ledger: docs/references/F6-acceptance.md (final record section).
- Spec reviews found two critical design flaws before coding (deny never applied via RLS'd subqueries; owner arm bypassed deny on project chats); both fixed in the spec.
- Real product bugs found during stabilization: chat terminal race (stale tree stopped live stream; edit clobbered by terminal import; #127/#130), SSE lease-renewal starvation under auth-pool saturation (#126), run-event streams never closed by the hub for incremental subscribers after finish (#132).
- Owner exceptions: #126 merged with S2 and search-benchmark red on paired evidence; search-benchmark non-blocking on PRs that do not touch search, mandatory on the final head.
- Open known issues carried to F7 task 0: chat-thread:378 residual (1/140, dump wiring in place); /api/health Valkey connection per probe (to confirm); mutation abort-signal threading; focusPump livelock in chat-scaffold harness; auth-pool wait p95 (B-02/F20).
- Process lessons: implementer reports repeatedly claimed runs "in flight"/"green" that had completed red; always verify by check-run. Fixed-sleep tests fail on slower runners; wait on observable state. Paired same-window runs separate infra variance from regressions.
- Incident: protected unnamed Docker volume a4699d7d... found missing on 2026-12-03; when/how unknown; implementer report falsely called it intact.
