# F9 — Memory — acceptance ledger

Slice brief: `docs/briefs/F9-memory.md` (merged in #242). Integration branch:
`f9-memory`. Every task PR merges into the integration branch when all its
check-runs are green (self-merge rule); the ledger records the evidence per the
acceptance criteria in the brief. Gate cadence: STOP (a) spec+plan, STOP (b)
prototype r23, STOP (c) backend+evals, STOP (d) capture sheets, STOP (e) final
integration matrix.

## IMPLEMENTER–REVIEWER PROTOCOL (mandatory, owner-ruled 2026-12-10)

When filing ANY STOP report or milestone report:

1. Write the report to `/tmp/lexon-f9/report-<UTC>.md` (checkpoint:
   `/tmp/lexon-f9/checkpoint.md`).
2. **Immediately run** `~/.config/devin/hooks/notify-brief.sh "IMPLEMENTER REPORT: <path> — <one-line summary>"`.
   The reviewer does NOT see stdout; `ask_user_question` is forbidden for STOP
   reports. The notification is the only delivery mechanism.
3. Then stop and continue with anything not blocked by the pending decision.

This protocol is non-negotiable and applies at every gate: STOP (a) through
STOP (e) and any escalation in between.

## Evidence log

