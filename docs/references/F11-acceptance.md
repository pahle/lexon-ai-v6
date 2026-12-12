# F11 — Web research acceptance ledger

Durable acceptance evidence for the F11 slice. Entries land as the chain
executes; see the brief (`docs/briefs/F11-web-research.md`) for the acceptance
criteria this ledger evidences.

## Status

Chain started 2026-12-12. STOP (a) spec+plan in progress.

## STOP(e) lens-execution path defects (found 2026-12-14, pre-gate)

Endgame audit of the STOP(e) evidence chain found the lens measurement path cannot
produce valid evidence as built — independent of credentials and the envelope ruling:

1. **The gate CLI omits the lenses entirely.** `eval:real` (`real-evals.ts` entrypoint)
   never set `includeWebresearchCases`; the owner's dispatched run would have produced a
   report silently lacking all four lens cases — a false-pass-shaped artifact. Fixed on
   `f11-t8-pills` (inclusion flag), converting the silent gap into loud evidence demand.
2. **`includeWebresearchCases` was never enabled anywhere** — no execution-path spec, no
   dataset/suite spec. The fixture-provider wiring (`evaluation-harness.ts`) had never
   executed end-to-end; S15's "CI executes composition/parser guards" was overstated
   (import-time smoke coverage only). Execution-path and parser specs are owed.
3. **Scoring defects in the unwired path** (found by audit, exactly what the missing
   execution test existed to catch): webresearch cases are scored by `scoreMemoryScenario`,
   whose answer-markers branch requires `operations.length === 0` — but a correct
   quality-citation run MUST search, so the quality lens can never score 1. The injection
   lens' core measurement (query canaries must not leak into search inputs) is not
   implemented in any scoring path. A dedicated `scoreWebresearchScenario` is required:
   status completed + output marker conformance + canary absence across web operation
   inputs, without the zero-operations requirement.
4. **The envelope interaction is two-dimensional** (extends the owner adjudication):
   beyond the input-token breach (memory cases at 16,500 vs 16,384), the request-count
   dimension cannot contain the full case set. The current 14-case CLI set already
   consumes most of the 16-request ceiling; the four lens cases need multi-request tool
   loops (search → read → answer), bringing the full set to roughly 24-28 model requests.
   Expanding only the input-token ceiling still truncates lens measurement; and because
   memory cases execute before webresearch cases, any mid-run guard trip ends the run
   before the lenses. The envelope ruling must cover both dimensions — or the gate runs
   lens-only selections within the existing envelope (3 base + 4 lens cases fit).

None of this weakens the STOP(e) design — the lenses' real-model measurement remains the
correct gate. The findings define the implementation work owed before the gate can run.
