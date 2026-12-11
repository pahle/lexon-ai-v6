# F10 — Workflows & Quick Actions: acceptance ledger

Status: IN PROGRESS — integration branch `f10-workflows`, integration PR to main (draft).

This ledger is the single source of truth for STOP-gate adjudications, binding
owner rulings, per-task evidence, deviations, and post-F10 deferred items.
Entries are appended chronologically; rulings are binding once recorded.

## Gate record

| Gate                           | State                       | Evidence               |
| ------------------------------ | --------------------------- | ---------------------- |
| STOP (a) spec+plan             | APPROVED 2026-12-11 round 1 | PR #257; rulings below |
| STOP (b) prototype r24         | pending                     | —                      |
| STOP (c) backend+evals         | pending                     | —                      |
| STOP (d) visual capture sheets | pending                     | —                      |
| STOP (e) final matrix          | pending                     | —                      |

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

## Task evidence

(append per task as tasks merge)

- **T1 prototype r24** (#259, merged `2978d7f8`): 11 states / 44 planned captures;
  script tests 10/10; STOP (b) approved round 1 after one fix round (modal anatomy,
  editor textarea, catalog tabs/actions — defects fixed pre-approval).

## Deviations

(none yet)

## Post-F10 deferred items

(carried in from brief out-of-scope: library viewer click-through,
`library-upload-collision` planned captures, `chat-sse-load` admission-startup
lease hardening, `document-upload-races` flake family, generic access-loss
decision-record copy — all owned by post-F9 hardening, not F10)
