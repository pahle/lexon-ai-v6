# F10 — Workflows & Quick Actions: acceptance ledger

Status: IN PROGRESS — integration branch `f10-workflows`, integration PR to main (draft).

This ledger is the single source of truth for STOP-gate adjudications, binding
owner rulings, per-task evidence, deviations, and post-F10 deferred items.
Entries are appended chronologically; rulings are binding once recorded.

## Gate record

| Gate                           | State   | Evidence |
| ------------------------------ | ------- | -------- |
| STOP (a) spec+plan             | pending | —        |
| STOP (b) prototype r24         | pending | —        |
| STOP (c) backend+evals         | pending | —        |
| STOP (d) visual capture sheets | pending | —        |
| STOP (e) final matrix          | pending | —        |

## Binding owner rulings

(none yet)

## Task evidence

(append per task as tasks merge)

## Deviations

(none yet)

## Post-F10 deferred items

(carried in from brief out-of-scope: library viewer click-through,
`library-upload-collision` planned captures, `chat-sse-load` admission-startup
lease hardening, `document-upload-races` flake family, generic access-loss
decision-record copy — all owned by post-F9 hardening, not F10)
