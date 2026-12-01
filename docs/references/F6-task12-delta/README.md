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
  text-glyph rasterization on the members row, the Instructions card and the
  Chats rows. These pages carry none of the round-7 fixes; control geometry
  and layout match the prototype.
- **`matters-list-*` (2.7–6.5%)** — the A7/A8 fixes (practice-area foreground
  color, briefcase glyph in the row icon) plus text noise.
- **`settings-matters-*` (1.9–2.7%)** — the A2 fix (menu cell uses
  `text-overflow: clip` with right alignment) and A9 (menu closed by default)
  plus text noise.
- **`settings-matters-restrict-*` (2.0–6.4%)** — the A3 fix (restriction note
  wraps under the control) plus text noise.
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
  (4), `chats-waiting-*` (4), `toast-success-desktop-*` (2). The cause is
  the approved round-7 row change: every Chats list row now top-aligns its
  date (`items-start` on the row, `chat-history.tsx`), so the changed-pixel
  bounding box reaches x ≈ 1190 on desktop — past the 256 px sidebar
  region limit. The top-aligned dates are owner-approved; nothing
  structural sits outside the sidebar.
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

## Resolution (owner review, 2026-12-01)

- **284 ids approved** — written back to `docs/references/F4.1-visual` by
  `visual-promote-pending.mjs` (60 task-12 pixel variants minus the four
  below, plus all 224 diffed sidebar-delta ids; the 10 outside ids are
  approved under the top-aligned-date ruling).
- **6 ids cleared without baselines** — `chat-thinking-desktop-*` and
  `indicator-mark-desktop-*` (svg-snapshot lock) plus
  `indicator-wander-desktop-*` (engine-tests lock): no pixel golden by
  design, same rule as #104. The remaining 64 no-baseline ids were the
  task-12 pixel variants, now approved.
- **4 ids stay pending** — `chat-shared-readonly-mobile-{light,dark}` and
  `matter-chat-readonly-mobile-{light,dark}`: the reader bottom spacer was
  reduced so the Copy affordance sits just above the read-only bar at the
  natural scroll end, matching r18 (one extra Linux capture approved).
