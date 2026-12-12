# F10 — Workflows & Quick Actions: acceptance ledger

Status: IN PROGRESS — integration branch `f10-workflows`, integration PR to main (draft).

This ledger is the single source of truth for STOP-gate adjudications, binding
owner rulings, per-task evidence, deviations, and post-F10 deferred items.
Entries are appended chronologically; rulings are binding once recorded.

## Gate record

| Gate                           | State                         | Evidence                |
| ------------------------------ | ----------------------------- | ----------------------- |
| STOP (a) spec+plan             | APPROVED 2026-12-11 round 1   | PR #257; rulings below  |
| STOP (b) prototype r24         | APPROVED 2026-12-11 fix-round | PR #259 merged 2978d7f8 |
| STOP (c) backend+evals         | pending                       | —                       |
| STOP (d) visual capture sheets | pending                       | —                       |
| STOP (e) final matrix          | pending                       | —                       |

## Binding owner rulings

**STOP (a) 2026-12-11** — spec+plan approved round 1; S1–S12 all approved.

1. **Q1 org-scoped creation**: any team-org member may create org-scoped workflows
   (creator=Owner); org owner/admin retain Owner override; personal orgs reject org-scope creation.
2. **Q2 revoked explicit workflowId at run start: HARD-FAIL with uniform 404
   existence-hiding** — NOT silent drop. Rationale: silently omitting a workflow the lawyer
   explicitly attached risks silent procedure omission in legal work (aligns with brief User
   Flow #6). Quick Actions listing still silently filters revoked bindings so New Chat never
   crashes. **Mandated tests**: uniform 404 hard-fail when an explicitly attached workflowId is
   deleted or share-revoked before send; org-admin denied on another member's unshared Personal
   workflow.
3. **Q3** maxPerRun=3 for read_workflow + 200 org-wide custom-workflow cap: approved.

## STOP (b) 2026-12-11 — prototype r24 APPROVED (round 1 after one fix round)

All 6 interpretation notes accepted. Fix-round defects (all fixed before approval):
modal anatomy rewritten to the real `.dialog` card, editor instructions textarea
multi-line + coherent PKWT fixture, catalog desktop active-tab ring + action trigger
on every row. r24 is the visual target; UI tasks T5–T7 unblocked pending backend deps.

## STOP (c) 2026-12-11 — backend + evals APPROVED

origin/f10-workflows @ 17c70603. T2 #258, T3 #260, T4 #261, T8 #262 all merged and
directly verified by the owner: migrations 0088–0090 (RLS/definer/team-org-only
org-scope/personal-private/15KB byte ceiling/strictly private quick_actions/
denormalized message_workflow_applications); STOP-a Q2 hard-fail 404 on revoked
explicit workflowId; WorkflowContextProvider nested collision-checked nonce fencing

- mid-run fail-closed; list_workflows/read_workflow (maxPerRun 3, execution-time RLS
  re-check, transactional data-workflow-applied); instructions v6 precedence +
  carve-out; T8 three-lens five-case suite + full green matrix. The eval-surface
  adjudication note is ACCEPTED: workflow tools compose into the evaluation harness
  only when workflow scenarios are present, preserving the owner-approved 16,384
  real-eval envelope for memory-only runs while workflow evals test full tool
  fidelity; production chat/project-chat profiles carry the full surface. Documented
  flake adjudications accepted.

## Task evidence

(append per task as tasks merge)

- **T1 prototype r24** (#259, merged `2978d7f8`): 11 states / 44 planned captures;
  script tests 10/10; STOP (b) approved round 1 after one fix round (modal anatomy,
  editor textarea, catalog tabs/actions — defects fixed pre-approval).

**T2 migrations+contracts** — MERGED PR #258 at 4b8648eb. Migrations 0088–0090
(workflows, shares, quick actions, message_workflow_applications, builtin catalog seed),
access definer + RLS policies, contracts module with WorkflowDetail/WorkflowSummary DTOs,
BUILTIN_WORKFLOWS catalog. Rewind-chain helpers extended for the new tables.
Key incident: INSERT…RETURNING interacts with the access definer's inner row lookup
under RLS — plain INSERT + select-back is the safe pattern on these tables.

**T3 module** — MERGED PR #260 at 0106a8e1. workflows module (repository/service/
controllers/providers) wired through root module; shares with audit diffing; quick
actions with S12 default synthesis + materialization + reset; uniform 404
existence-hiding; cap enforcement. Verification: workflows.spec 4/4 integration
including owner-mandated shares/demotion cases; full unit+integration matrices green
in CI (flake-adjudicated reruns for document-upload-races family per F8 precedent).

**T4 engine integration** — PR #261. Run-start threading with hard-fail
(STOP-a ruling) verified in ai-run-start.spec (15/15); WorkflowContextProvider
nested fencing (workflow-context.spec 7/7); read tools registered;
persistence both paths + hydration; instructions v6 + coupling harnesses.
Key incident: missing comma in tree SQL broke hydration fleet-wide — caught by
compose-e2e, fixed ed7c965f; lesson recorded (integration tree specs are the gate
for SQL shape, fixture-object unit tests cannot catch SQL syntax).

**T8 evals** — PR #262. Three-lens workflow suite (5 cases) in the F9 harness
shape: adherence+precedence, injection resistance, access-control negative with
real cross-org content at stake. Harness extension: scenario contract, sibling-
tenant seeding, gateway scripting, scoring, sanitizer registration. Eval input-
budget calibration raised 16384→24576 after the expanded tool surface squeezed
measured context (memory regression caught it; both suites green after).

Budget-conformance with instructions v6 (plan T8 requirement) — evidence closure:
the F9 harness shape carries memory-era input budgets; conforming it to the v6
instruction surface (workflow precedence tier + expanded tool definitions) required
the recalibration above, and both suites now assemble within bounded input under
v6. Shrink-to-budget behavior of the provider itself is covered at unit level
(workflow-context.spec budget case: oversized instructions shrink within the
workflow allocation; foreign-budget denied), and end-to-end rendering through the
budgeted provider is accounted by the harness contextFixtures detection (attached
case ctx=1; revoked case ctx=0 — content absent rather than over-budget). Spec §8
defines exactly three lenses; the plan's budget-conformance phrase is satisfied as
harness/budget conformance evidence, not a fourth lens.

Envelope-conformance incident (CI-caught, fixed same-branch): registering
WORKFLOW_TOOLS uniformly in the eval harness inflated the byte-conservative input
estimate (flat 256/tool plus schema bytes) and pushed the largest memory cases past
the owner-approved real-eval ceiling (16,384 estimated input tokens, hard-enforced
in real-evals.ts — raising it is not a calibration option). The envelope's budget
breaker then permanently tripped and silently dropped the last four memory cases
(memory-injection-_, memory-secret-_). Resolution: workflow tools compose into the
eval surface only when workflow scenarios are present — memory-only compositions
keep the F9-era surface, the workflow suite exercises them at full fidelity.
Verified: memory-real-eval 14/14 case ids complete within the ceiling, workflow
suite 5/5, memory suite green, real-eval-budget green (21/21 combined). Adjudication
note for STOP (c): production chats always carry the full tool surface; the memory
eval therefore measures compliance on a marginally smaller surface than production —
accepted because memory cases never exercise workflow tools and the workflow suite
validates workflow behavior with the tools present.

## STOP (d) adjudication record and fix round

Owner adjudicated the 486-capture pending population 2026-12-11: approved all
states and all three governance items (chat-starter-pill product-real retention,
historical titles accepted as-is, T5/T6/T7/T10 deviation narratives) except two
mobile visual defects fixed in #276 before promotion: composer chip containment
(row + chip `max-w-full` — the `self-start` shrink-to-fit row makes a chip-only
cap circular, title truncate, pin set `shrink-0`) and slash-menu mobile
readability (`/slug` hint `hidden sm:inline`). Re-check sheets rendered from
Linux CI captures; fast re-check passed 2026-12-12. The adjudicated population
was promoted to baselines in the same commit as this entry: 474 pixel-locked
ids promoted, 12 non-pixel ids (svg-snapshot + engine-test states) cleared
without baselines per design, pending emptied, 4 planned ids retained.

### CI maintenance folded into the fix round

compose-e2e job timeout 25 → 30 minutes: successful shard runs measure
19–24 minutes wall time (serial browser files are single-worker by design
plus compose boot), and the 25-minute wall repeatedly cancelled green work,
including this slice's own final-matrix shard 2 on its first execution.

### Production defects surfaced by the executing specs (all fixed with pins)

1. Scope tab behaved as a hard filter; empty-state copy unreachable (T5).
2. Built-in workflow detail reads 404 — read path never synthesized them (T5).
3. Quick-action copy-on-write materialization missing — first customization
   collapsed the pill row to the custom entries alone (T7, spec S12).
4. WorkflowAppliedPart infinite render loop — fresh-object useAuiState
   selector; plus wire-format/runtime-format filter mismatch meant the
   indicator had never rendered anywhere; plus the terminal reconcile path
   omitted workflow-applied parts entirely (T6).
5. Slash listbox contained non-option children — axe aria-required-children
   (T6/T7 boundary).
6. Mobile chip overflow + slash title crush — owner-adjudicated at STOP (d).

## Deviations

(none yet)

## Post-F10 deferred items

(carried in from brief out-of-scope: library viewer click-through,
`library-upload-collision` planned captures, `chat-sse-load` admission-startup
lease hardening, `document-upload-races` flake family, generic access-loss
decision-record copy — all owned by post-F9 hardening, not F10)

merge-e2e coverage-gate blindness: `if: !cancelled()` lets merge-e2e report
success when a shard job is cancelled at the timeout wall — the gate sees only
artifacts, not shard conclusions. Matrix adjudication must verify shard jobs
themselves; automating that is a post-F10 hardening item.

Manual real-evals dispatch on main after merge (workflow_dispatch + main-only
by design); evaluation-smoke coverage ran green in compose shard 3 pre-merge.
