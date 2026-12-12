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
   before the lenses. ~~The envelope ruling must cover both dimensions — or the gate runs
   lens-only selections within the existing envelope (3 base + 4 lens cases fit).~~
   (Correction after the repair-phase measurement in item 5 below: a lens-only selection
   does NOT fit the existing input ceiling either — every lens case estimates ~17,431
   tokens against 16,384. Selection solves only the request-count dimension.)

None of this weakens the STOP(e) design — the lenses' real-model measurement remains the
correct gate. The findings define the implementation work owed before the gate can run.

### Execution-path repair (2026-12-14, same audit session)

The owed implementation landed on `f11-t8-pills`; the audit's defect inventory grew to
five during the repair — each defect was invisible until the path actually executed:

1. **Profiles**: webresearch scenarios resolved to nonexistent `eval-webresearch-*`
   profiles (empty capabilities) — runs were denied at creation. Fixed: scenarios use
   their surface profile exactly like memory/workflow (`boundedMemoryProfile` carries
   the v7 instructions and, since T6, the `webresearch.read` capability).
2. **Scoring**: dedicated `scoreWebresearchScenario` implemented — output markers gate
   the answer, operations are expected (no zero-operations requirement), and query
   canaries are inspected across web operation inputs. CI-active unit coverage in
   `backend/test/unit/evaluation-webresearch-scoring.spec.ts` (8 tests).
3. **Report sanitization** (found only because the integration spec ran):
   `safeScoreReport` in `evaluation/index.ts` stripped webresearch case ids from every
   report — the harness scored correctly but the runner's fallback re-scored every
   case as bare 'completed'. Fixed with the webresearch id pattern in both filters.
4. **Integration spec** `evals/test/webresearch-real-eval.spec.ts` written and
   probe-validated end-to-end locally: quality 1 / injection 0 (scripted canary leak
   correctly caught) / honesty 1+1, 14 model requests. It is committed **skipped** with
   a pointer because of the fifth finding:
5. **The envelope blocks the lenses absolutely**: every lens case estimates ~17,431
   input tokens against the approved 16,384 ceiling — over by ~1,047, not 116. Unlike
   the memory cases, this cannot be resolved by capability-conditional instructions
   (option b): the lens cases legitimately require the web surface, so the web section
   and tool schemas are irreducibly present. The adjudication is now sharpened: only
   envelope expansion (a) or a deep instruction diet (c) can ever unlock STOP(e), and
   the input-token expansion needed is roughly +1,100 (to ~17,500) for the lens lane.

6. **Byte-level decomposition of the estimate** (measured from `chat-instructions.ts` and
   the token estimator, which counts serialized bytes ~1:1 as tokens, conservatively):
   the v7 instruction text totals 5,630 bytes, of which the web-research section is
   1,838 bytes (32.6%) and the memory section 1,203 bytes. Instructions and tool schemas
   are COMMON to memory and lens cases — both use the surface profile, which since T6
   carries `webresearch.read`; the memory-case 16,500 vs lens-case 17,431 delta (~931) is
   case content (prompts and planted memory), not surface. Consequences per option:
   - **(b) capability-conditional composition fully cures memory/base/chat cases.**
     Without the web surface they lose the 1,838-byte web instruction section plus both
     web tool schemas plus per-tool overhead — even counting the instruction bytes alone,
     memory cases drop from ~16,500 to ~14,662, inside the existing ceiling with margin.
     Notably the instruction text is ALREADY written for this composition ("Web research
     (only when the web_search and read_webpage tools are available in this run)") — the
     static inclusion of that section for capability-less profiles is noise that also
     costs production tokens for the default-disabled feature population.
   - **No composition change cures the lens cases.** Trimming non-web tools would be
     measurement fraud (the production surface genuinely carries them during web
     research), and the web surface itself is the behavior under test. The lens floor of
     ~17,431 stands regardless of (b); only (a) expansion or (c) instruction diet can
     unlock STOP(e).
   - **(c) diet candidates, if the owner prefers shrinking to expanding:** the web
     section carries some redundancy with base rules (honesty/uncertainty repetition);
     a focused rewrite could plausibly recover several hundred bytes but 1,047+ without
     losing measurement-critical content is unlikely — diet alone probably does not close
     the lens gap and would need (a) regardless.

7. **Family selection in the gate CLI** (`real-eval-cli.spec.ts` 9/9): the request-count
   dimension of the adjudication is now actionable — `--families=memory|webresearch|base|chat`
   runs exactly the listed families so per-family lanes can fit inside the 16-request
   ceiling once the owner rules. The no-argument invocation is unchanged: exactly the
   approved full set. Unknown or empty family lists fail loudly.
