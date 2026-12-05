# Task 0e — f3_hop_claim_never analysis (2026-12-05)

Status: investigation document. The failure signature (CI run 47500382265, attempt 1):
outbox sent 7ms after eligibility, BullMQ job COMPLETED with attemptsMade 1, dispatcher
healthy — yet the step-claim hook never fired within the 8s window. Evidence preserved
in /tmp/lexon-impl/attempt1-logs/.

## Established facts

1. The test-observation path is airtight. Between the harness.start await resolving
   and the claim-waiter registration there is no interleaving point — the hook either
   fires before (caught by the claimAt read) or after (caught by the waiter). The hook
   genuinely never fired: the coordinator never returned 'claimed' for that delivery.

2. attemptsMade does not count executions. ai-queue-routing.spec.ts proves executions
   delayed through moveToDelayed keep attemptsMade at 1. The dump is therefore
   consistent with busy-looping before a final non-claimed completion — the earlier
   elimination of busy was wrong.

3. StepExecutor maps claim noop/cancelled outcomes to job completion with no retry
   and no hook. No watchdog exists — a wrongly-noop'd start job strands the run
   permanently. The stranded-run permanence is itself a product defect independent
   of which transient produces it.

4. Cancellation enqueues no successor job. Cancellation recovery is driven only by
   the original in-flight step job observing the cancelling state. If that job has
   already completed without hitting the recovery branch, nothing ever drives
   recovery — the cancelling run strands permanently.

5. measureHop runs are standalone (no resourceIds) — visible to the whole org
   regardless of user or status — so the RLS invisibility paths cannot explain
   this test's failure.

## Confirmed sibling reproduction — lease orphaning (local, pre-instrumentation)

f3_hop_stuck_cancelling reproduced locally: step claimed with a live 30s lease,
BullMQ job delayed, permits already released, cancellation unable to settle.
Mechanism verified in code: the worker's permit-loss abort ends execution, but
the postgres step lease outlives it; every subsequent claim — including the
cancellation recovery path — busy-waits on the orphaned lease until expiry.
The executor that orphaned the lease blocks its own replacement for up to the
full lease duration.

## Eliminated branches for claim_never on a cold standalone run

- userId mismatch: the ctx object passes unmodified into outbox.append and the
  row reconstruction is faithful; an empty userId would fail deterministically.
- version/sequence drift: every status transition bumps run_version, but all
  external transition callers target awaiting_approval runs only; nothing
  external touches a fresh queued run.
- outbox/envelope degradation: the dispatcher enqueues the stored job verbatim.
- org-cap busy-looping as the terminal state: inconsistent with the job being
  COMPLETED at the 8s timeout (cap-blocked leases outlast the window).

## Open candidates — the instrumented outcome sequence discriminates on next hit

a. busy-then-noop: permit-lag backpressure from a prior sample's unfinished
execution (documented class, CI run 47047400598 precedent) followed by an
unexpected noop — requires one noop branch to be reachable after all.
b. an execution-path detail static reading has not revealed — the per-outcome
sequence plus run/step rows in the new diagnostic narrow this immediately.

## Fix design direction (reviewer requirement: detection or prevention)

Prevention, two independent reinforcements:

1. Cancellation must enqueue its own recovery driver in the cancel transaction
   instead of relying on the in-flight original job. The deterministic stepJobId
   identity model currently forbids re-enqueueing a consumed delivery — the
   design needs either a successor-identity rule or a dedicated recovery job
   type; spec-level decision required.
2. Orphaned-lease takeover: cancellation recovery should reclaim a step lease
   early when the permit-reference machinery proves no live executor holds the
   claim, rather than busy-waiting the full lease duration. The record/remove
   plumbing in the consumer already tracks claim ownership — the recovery path
   does not yet consult it.
   Detection backstop either way: a periodic sweep surfacing non-terminal runs
   whose current step has no live lease and no in-flight delivery.
