# F7 review — Documents in Matters (in progress)

## Milestone (a), after task 10 — 2026-12-04
- Verified by check-runs: #150 t8, #151 t9, #152 t0e merged green into f7-documents.
- #152: pg leak in dispatcher-leadership.spec fixed (scoped handler; 20/20 -> 0/20). Cancel-wait dump added.
  New hop signature seen once (claim OK, run stuck 'cancelling' > 10 s). Isolated CI harvest 30/30 green ->
  0e closed as monitored (root cause required on any recurrence before #136 merges).
- #153 t10 review (0060/0061, documents.service/controller): definers bind tenant context, NULL-safe access
  checks (lexon_project_access returns 'none'), five content headers present, single-range parser.
  Must-fix: M1 403/404 split, M2 cleanup_finish precondition (cross-tenant definer granted to lexon_app could
  hard-delete a live document), M3 default sort uploaded desc. Adjudications A-G in STATE decisions list.
- Accepted house pattern (not re-litigated): cross-tenant sweeper definers granted to lexon_app (0049, 0057).

## T11/T12 — 2026-12-04
- #154: uploader identity contract added (uploadedByUserId + optional uploadedByName). Visual baselines deferred
  to task 15 by owner ruling (2 views, r19 documents card only).
- #155 viewer: pdfjs-dist 6.5.438, getDocument url-only, built-in range loading, no scripting manager (static
  guard test), canvas-only. OK.

## Correction (2026-12-08)
F7 deletion ledger (LEX-ARC-001 §6.3) was never implemented despite F7 acceptance; discovered in F7.2 spec. Implemented generally in F7.2 task 2.
