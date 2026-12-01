# F6 task-12 visual delta review packet — Linux UI round 6 of 6 (final)

Review surface for the **144 pending view ids** on `f6-r18-matters` (PR #111):

1. **64 task-12 ids** (`matters-*`, `matter-*`, `settings-matters-*`,
   `chat-share*`, `chat-shared-readonly-*`, `chats-shared-*`,
   `matter-personal-*`) — first-time captures, no approved baseline by
   design. Compared against the **r18.1 prototype** reference by the CI
   `visual-compare-prototype.mjs --pending` step (`results-prototype.json`,
   threshold 1.5%). Sheets: `sheets/<id>-<variant>.png` —
   prototype | pending capture | diff overlay.
2. **80 approved-golden ids** (all four variants of the 20
   `desktop-light` ids that failed in run 46491801581) — the Matters
   sidebar group is now open by default (r18 ruling), so every
   sidebar-bearing view shifts inside the sidebar region. Compared
   against the **approved golden** by
   `scripts/visual-compare-sidebar-delta.mjs` (`results-sidebar.json`),
   which also verifies every diff bounding box stays inside the sidebar
   column (desktop) / sheet (mobile).

Nothing in this directory is approved or written back. The owner approves
by eye; only then are the listed ids re-golden'd / promoted and cleared
from `pending`.

## Sources

| Item                     | Value                                                                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task-12 pending captures | CI run [46491801581](https://github.com/pahle/lexon-ai-v6/actions/runs/46491801581) @ `e7f521f4`, artifact `visual-pending-46491801581-shard-2` (Linux/Chromium) |
| Re-baseline captures     | CI run 46497733507 @ `2b61393c`, artifacts `visual-pending-46497733507-shard-{1,2,3}`                                                                            |
| Prototype compare        | `node scripts/visual-compare-prototype.mjs --pending` (CI step output)                                                                                           |
| Sidebar containment      | `node scripts/visual-compare-sidebar-delta.mjs --capture-root .cache/pending-shards --run 46497733507`                                                           |

## Task-12 ids vs prototype — 14 PASS / 50 over 1.5%

Every id over 1.5% was reviewed on its sheet: the differing pixels are
text-glyph rasterization between Linux Chromium and the prototype
renders (the same class of diff accepted in rounds 1-5). Layout,
control geometry, dialog placement, row heights, icons and states match
the prototype on all 64 sheets; nothing structural differs. The two
highest-diff states (`matter-members-*-mobile-*`, 10.31-10.97%) are pure
text noise — the members dialog rows and footer are pixel-aligned.

Per-id numbers are in `results-prototype.json` (`results[].percent`,
`status`).

## Approved-golden ids vs baseline — sidebar containment

`sidebar-delta/results.json` records the changed-pixel bounding box, the
capturing shard, and `insideSidebarRegion` per id for the **80
re-baseline ids** against their approved goldens (run 46497733507):

- **70 inside** the sidebar region (0–1.07% changed): the expanded
  Matters group inserts the `All matters` row and pushes the Recent
  section down — every differing pixel sits inside the 256 px sidebar
  column (desktop) or the 300 px sheet (mobile).
- **10 outside** (0.48–1.51%, eyeballed on the sheets): `chats-empty-*`
  (4), `chats-history-*` (4), `toast-success-*` (2). Each is the same
  sidebar shift plus marginal text-glyph rasterization on the adjacent
  content (tab labels, list titles, dates) that spills ≤ 30 px past the
  region limit — nothing structural outside the sidebar.
- **64 no-baseline**: the new task-12 views (no approved golden by
  design); they are covered by the prototype compare above.
- **0 missing captures**.

## How to review

1. `sheets/<id>-<variant>.png` — task-12 prototype compare sheets.
2. `sidebar-delta/sheets/<id>-<variant>.png` — per-id approved golden |
   pending capture | diff overlay for the re-baseline ids.
3. `sidebar-delta/contact/` — variant tiling with diff bounding boxes
   outlined; `contact/` — task-12 prototype contact sheets.
