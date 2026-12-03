# Task 0d evidence — branch-picker race: pre-click poll import clobbers the selection

F7 brief task 0d: the chat-thread edit/regenerate branch-picker race recurred
in CI (#141 compose-e2e 2/3, chat-thread.spec.ts:522 — '2 / 2' after Previous,
expected '1 / 2'); the dump decides the mechanism; RED + fix in F7.

## Evidence (run 47174210038, tree-poll-log attachment; forensics in the PR)

Timestamps are `Date.now() % 100000` — the apparent discontinuity at
99168 -> 169 is the modulo wrap, NOT a reload: the failure is one
continuous sequence.

```
t:4050  status submitted -> ready          regenerate stream terminal
t:4050  poll issued (urgent refresh on run end)
t:4127  branchChange headId=9bcb6633 leafBefore=1794ba29 status=ready
        — the user's Previous-branch click; correct target, correct leaf
t:4176  tree freshRun=null messages=5 viewedLeaf=1794ba29
        — the pre-click poll response arrives; canonical leaf still the
        regenerate sibling because the selectLeaf write has not landed
t:4176  terminal sdkRunIsActive=false selectedLeaf=9bcb6633
t:4177  reconcile headBefore=1794ba29 headAfter=1794ba29
t:4177  import hostTail=1794ba29 — the clobber, 50 ms after the click
(no further poll events — the loop dies with the terminal pass)
```

The three review questions: branchChange fired correctly; not running at
the click (ready since t:4050); exactly one import after the click — the
terminal pass importing the pre-click poll response.

## Mechanism

`reconcileCanonicalTerminalMessages` treats `tree.viewedLeafId` as
authoritative unless a user-selected head is passed. The caller passed one
only for `branchChangedDuringStop` — a leaf change inside the pass's stop
window. Here the pass never stopped anything (SDK idle) and the click
landed BEFORE the pass started, so `selectedLeafBeforeStop` already held
the user's selection and the check was trivially false. The design only
saw branch changes inside the stop window; it was blind to the larger
class: the poll was ISSUED before the click, so its response cannot
reflect the selection no matter when it arrives.

Permanence: the terminal pass completes the poll loop's work — every
enablement leg clears — polling stops, so the confirming echo (which would
carry the selection as canonical once the write lands) is never fetched,
and nothing re-applies the leafStore selection to the thread runtime. The
picker stays on 2/2 until reload.

Rarity: the window is poll-issue -> response-process with a click inside
it, in the moments after a run ends. Real users mostly navigate on quiet
threads with no poll in flight; the test clicks milliseconds after run
end, inside the urgent refresh's round trip.

## Fix (reviewer-approved design)

The leafStore tracks the confirmation lifecycle of the selection:

- every write (branch pick, post-commit mutation-leaf adoption, rollback)
  starts unechoed — client intent newer than anything a poll response can
  carry;
- `syncFromTree` retires the protection when a tree echoes the selection
  as the canonical viewedLeaf — canonical then agrees by definition;
- canonical-derived states (initial leaf, vanished-selection fallback) are
  never pending;
- send/edit/regenerate initiation RELEASES the protection (transport calls
  `releaseSelectedLeaf` after waitForSelection, before the mutation POST):
  the server's auto-selected mutation leaf is the newer intent — without
  the release the regenerate answer would never surface; the post-commit
  adoption re-protects the new leaf;
- a terminal pass whose tree disagrees with a pending selection passes it
  as `userSelectedHeadId` — the reconcile already guards existence in the
  canonical message set and falls back cleanly.

This subsumes `branchChangedDuringStop` (removed): a mid-stop navigation
is simply a pending selection. The rule is causal, not timestamp-fragile —
it covers polls issued before AND after the click, because what matters is
whether the server has echoed the write, not ordering. Cross-device leaf
changes remain last-writer-wins: a device with no pending write of its own
converges to canonical, correct under the server semantics.

## RED/GREEN

- RED proven in the integration harness: user picks branch A, a
  focus-triggered terminal pass evaluates a tree whose viewedLeaf is still
  B — pre-fix the head snapped back to B ('Answer B' in the assertion
  failure), deterministically. Harness facts: branch controls are disabled
  mid-stream so the SDK stream must settle first; the 5 s calm cadence is
  bypassed with a focus event, which triggers an immediate poll.
- GREEN with the lifecycle: selection survives the stale import.
- Regression pinned: regenerate answer still surfaces after a user branch
  selection (the release plus post-commit adoption path).

## search-benchmark red-run record (standing F6 policy)

Non-blocking for this PR (no search surface touched). Red runs recorded
for the ledger: none on this task's head. (For task 3's merge-up record
see task-3.md — recorded there with numbers.)
