# F6 task-12 visual delta review packet — Linux UI round 7

Review surface for the **294 pending view ids** on `f6-r18-matters` (PR #111):

1. **64 task-12 variants** (16 ids × 4 variants: `matters-*`, `matter-*`,
   `settings-matters-*`, `chat-share*`, `chat-shared-readonly-*`,
   `chats-shared-*`, `matter-personal-*`) — first-time captures, no approved
   baseline by design. Compared against the **r18.1 prototype** reference by
   the CI `visual-compare-prototype.mjs --pending` step
   (`results-prototype.json`, threshold 1.5%). Sheets:
   `sheets/<id>-<variant>.png` — prototype | pending capture | diff overlay.
2. **224 approved-golden variants** — every pending id that has an approved
   baseline (the Matters sidebar group is now open by default per the r18
   ruling, so every sidebar-bearing view shifts inside the sidebar region;
   round-7 part C also marks all remaining sidebar-bearing approved ids).
   Compared against the **approved golden** by
   `scripts/visual-compare-sidebar-delta.mjs` (`sidebar-delta/results.json`),
   which verifies every diff bounding box stays inside the sidebar column
   (desktop) / sheet (mobile).

Nothing in this directory is approved or written back. The owner approves
by eye; only then are the listed ids re-golden'd / promoted and cleared
from `pending`.

## Sources

| Item                | Value                                                                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pending captures    | CI run [46573776987](https://github.com/pahle/lexon-ai-v6/actions/runs/46573776987) @ `72a755b5`, artifacts `visual-pending-46573776987-shard-{1,2,3}` (Linux/Chromium) |
| Prototype compare   | `node scripts/visual-compare-prototype.mjs --pending` (CI step output, shard-2 `pending-compare/results.json` filtered to task-12 ids)                                  |
| Sidebar containment | `node scripts/visual-compare-sidebar-delta.mjs --capture-root /tmp/pending-46573776987 --run 46573776987 --mode sidebar`                                                |

## Task-12 ids vs prototype — 10 PASS / 54 over 1.5%

The 54 over-threshold variants break down into the intentional round-7
changes plus text-glyph rasterization between Linux Chromium and the
prototype renders (the same diff class accepted in rounds 1-6):

- **`chat-shared-readonly-m-*` / `matter-chat-readonly-m-*` (17.0–18.5%)** —
  the round-7 A1 fix: on mobile the read-only thread now scrolls the last
  assistant message's action row into view above the read-only band (the
  Copy affordance previously sat under the fold). The whole answer block
  shifts up; layout and controls are identical.
- **`matter-members-m-*` (9.8–10.5%)** — the A5 fix (compact add-row select
  on mobile) plus text noise on names/emails/roles.
- **`matter-viewer-*` / `matter-owner-*` / `matter-personal-*` (5.3–9.6%)** —
  text noise on cards and table rows plus the A7/A8 fixes (practice-area
  foreground color, briefcase glyph).
- **`matter-instructions-edit-m-*` (8.0–8.2%)** — the A6 fix (fixed-height
  scrolling textarea matching the prototype's clip) plus text noise.
- **`matter-new-*` (≈5.6%)** — the A4 fix (`Optional` right-aligned on the
  label row) plus text noise.
- **remaining ids (≤ ~5.3%)** — text-glyph rasterization; control geometry,
  dialog placement, row heights, icons and states match the prototype.

Per-id numbers are in `results-prototype.json` (`results[].percent`,
`status`).

## Approved-golden ids vs baseline — sidebar containment

`sidebar-delta/results.json` records the changed-pixel bounding box, the
capturing shard, and `insideSidebarRegion` per id for all 294 pending ids
(run 46573776987):

- **214 inside** the sidebar region: the expanded Matters group inserts
  the `All matters` row and pushes the Recent section down — every
  differing pixel sits inside the 256 px sidebar column (desktop) or the
  300 px sheet (mobile).
- **10 outside** (0.36–1.16%, eyeballed on the sheets): `chats-history-*`
  (4), `chats-waiting-*` (4), `toast-success-desktop-*` (2). Each is the
  same sidebar shift plus marginal text-glyph rasterization on the
  adjacent content (tab labels, list titles, dates, the `Waiting for you`
  badge) that spills ≤ 30 px past the region limit — nothing structural
  outside the sidebar.
- **70 no-baseline**: the 64 task-12 variants plus
  `chat-thinking-desktop-*` and `indicator-{mark,wander}-desktop-*` —
  first-time captures covered by the prototype compare above.
- **0 missing captures** — merge-e2e's `Every pending view was captured by
some shard` gate passed on run 46573776987.

## How to review

1. `sheets/<id>-<variant>.png` — task-12 prototype compare sheets.
2. `sidebar-delta/sheets/<id>-<variant>.png` — per-id approved golden |
   pending capture | diff overlay for the re-baseline ids.
3. `sidebar-delta/contact/` — variant tiling with diff bounding boxes
   outlined.
