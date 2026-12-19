# Playbook: parity program (from 2026-12-19, owner-delegated)

Goal (product owner): Lexon is functionally on par with the reference, with
careful UI/UX, without the current bug mass, and actually usable. The owner
delegated the strategy: **do not change it midway and do not ask for
decisions the brief generator can make**.

## Unit of work: vertical feature slices

Each slice covers one feature area end to end (behavior, backend, UI, bugs).
Its input is every row for that area in:
- the parity matrix (`reviews/2026-12-19-full-audit/parity-m*.md`);
- the UI critiques (`ui-critique-k*.md`);
- the code audits (`r4-frontend.md`, `r5-backend.md`).

No more horizontal page sweeps. The four sweeps S1–S4 that are already
running are finished and merged once, then retired.

| Order | Slice | Matrix scope |
|---|---|---|
| F | Foundation (runs alongside V1): CI stability (flaky tests fixed, not retried), shared primitives that slices would otherwise duplicate (share dialog, scope badge, one empty/error/loading kit, status tokens), error taxonomy | M4 cross-cutting rows, r4 |
| V1 | Chat: C1 + the rest of chat (file generation with download cards, citation and document side panel, diff and accept/reject per edit, quote-reply, side chats, model choice from the allowlist, rich copy with citations, per-tool activity rows, document-request question, composer accessibility, answer typography) | M1, K1 |
| V2 | Matters, documents, Library: three-panel matter workspace, creation with access and documents, search, viewer (continuous PDF, text layer, spreadsheets), versions preview, folders and bulk actions, upload batch system | M2, K2 |
| V3 | Tabular review: creation (model, templates/skills, folder rows), Indonesian presets, grid evidence side panel, chat over table, export with citations | M3 tabular, K3 |
| V4 | Workflows, skills, quick actions, memory: one coherent information architecture | M3 rows 84–126, K3 |
| V5 | Word add-in made real | M4 Word rows |
| V6 | Platform and governance: settings, organization, ethical walls per matter, departures, MFA enforcement and step-up, export breadth, audit detail | M2/M4 governance rows |
| V7 | Playbooks (F15) | M3-063..083 |
| V8 | Indonesian legal sources: statutes, regulations, court decisions as citable sources. Legislation and court decisions carry no copyright in Indonesia (UU 28/2014, art. 42), so official public sources are usable. Record terms of use per source | M2-129..134, M3-127..135 |
| V9 | Production readiness and launch: F20 operations (deploy, backup and restore drill, monitoring, sandbox), full security review, performance with realistic data (hundreds of documents per matter, concurrent users), go-live checklist | not in matrix (non-visible) |
| V10 | MCP connectors (former F16): **ON HOLD by owner (2026-12-19)**, not scheduled; its parity rows are documented N/A until released | M4-043..046 |

V1 = Chat, delivered as C1 + C2 + C2.1 (the C prefix predates the V naming).

Coverage of the old roadmap (nothing dropped):

| Old slice | New owner |
|---|---|
| F0, F2, F2.1, F4.1–F4.5 | F |
| F1, F4.3 | V6 |
| F3, F4, F5, F8, F11, F12 | V1 (C1, C2) |
| F14 | V1 (artifacts) + V2 |
| F6 | V2 (workspace) + V6 (ethical walls) |
| F7, F7.1, F7.2 | V2 (+ C1 for upload and extraction) |
| F13 | V3 |
| F9, F10, F21 | V4 |
| F19 | V5 |
| F17, F18 | V6 |
| F15 | V7 |
| F20 | V9 |
| F16 | V10 |

Decisions taken by the brief generator under the delegation:
- Model choice: an allowlist picker (LEX-ARC-001 allowlist). BYOK stays out
  of the MVP (spec).
- MCP connectors (F16) = V10, **on hold by the owner**. The program is done without it; its M4-043..046 rows count as documented N/A.
- The UI stays in English (owner). Locale formatting for dates and numbers is
  covered in V6.

## Per-slice loop

1. **Brief** (`docs/briefs/V<n>-*.md`): a numbered behavior list built from
   matrix rows, the critique, and audit bugs, each row ID cited. Golden-path
   scripts are written as exact steps and expected outcomes.
2. **Lead** (headless Devin SWE-2.1 Max): spec, then a plan with parallel
   tracks that own disjoint files, then Track 0 shared contracts.
3. **Tracks** run in parallel (at most 6 agents on the machine at once).
   Resume them with `scratchpad/resume.sh` when they stop early.
4. **Brief generator review** of each track. Merge tracks into the slice
   integration branch in plan order.
5. **Side-by-side gate, run by the brief generator.** Execute the golden-path
   scripts in both products in the browser (owner's reference account,
   read-and-try only), and record screenshots and verdicts. Pass means every
   script is comparable or better, every matrix row of the slice is OK,
   BETTER, or documented N/A, there are no known P0/P1 bugs left in the area,
   the impeccable detector is clean, axe passes, and CI is green.
6. **No owner touchpoint (owner, 2026-12-19: never block on me; I review everything at the end).** The brief generator inspects changed visual baselines (before/after) and approves them, then squash-merges. Each approval and each autonomous decision is logged in `reviews/end-of-program-review.md` for the owner's single final review. (Old text, superseded: one contact sheet of changed visual
   baselines plus the side-by-side verdicts. The owner approves the baselines.
   The brief generator then squash-merges to `main`.)
7. Two slices may run at the same time when their files do not overlap
   (e.g. V1 with F, V3 with V2 tail).

## Live-model pre-merge gate (lesson from C1, 2026-12-19)

C1 passed every unit and integration test twice and still broke on real contracts (results over 16 KB failed the turn; scripted evals proved nothing). Before any AI-facing slice merges:
1. The brief generator runs the slice branch with the real model on a local stack and executes the golden-path scripts in the browser with realistic documents (20+ pages, Indonesian and English).
2. At least one eval runs through the real run engine (live or recorded), never through a scripted assistant.
3. Integration tests go through the real executor and persistence path, not `tool.execute` directly.

## Model roles (owner, 2026-12-19)

- **Thinking roles use Devin Fusion** (`fusion-claude-opus-5-5-high-sidekick-swe-2-1-medium`): slice leads (spec, plan, track split, contracts), second-opinion reviews of track output, root-cause investigation of hard bugs, and brief critique.
- **Implementation tracks use `swe-2-1-max`** (free). Fusion is not used to write feature code.
- The Fusion quota is large. It resets on Sunday 2026-12-20 at 15:00 WIB and again on 2026-12-22. Use it fully for the thinking roles:
  - every slice lead;
  - a mandatory Fusion review of every track branch before the brief generator merges it (correctness, regressions, scope, clean room);
  - brief drafting for all remaining slices;
  - root-cause work on hard bugs;
  - bug-bash triage.
- Read-only Fusion agents (briefs, reviews) do not start containers, so they do not count against the heavy-test limit.
- **Budget correction (owner, 2026-12-19 14:15 WIB): usage hit 55% of the weekly quota, 24h49m before the reset. Fusion is reserved for high-leverage thinking only:**
  - one lead per slice;
  - one slice-level review before merge (no per-track reviews);
  - re-review after a block.

  Brief drafting, bug-bash triage, and per-track reviews use `swe-2-1-max`. Budget is roughly 1 Fusion agent at a time, with about 4–5% of quota per lead or review.
- **Pacing (owner, 2026-12-19):**
  - At most 3 Fusion agents at once.
  - The quota resets on Sunday 2026-12-20 at 15:00 WIB.
  - The Fusion package ends on 2026-12-21. After that, leads and reviews fall back to `swe-2-1-max`.
  - The CLI cannot show usage. Ask the owner for the dashboard figure now and then, and pace so the quota is used up near the reset or the expiry, not too early.
- **SWE-2.1 is free and unaffected.** Always use `swe-2-1-max` (never a lower SWE-2.1 tier) for implementation and every non-Fusion role.

## Machine limits (owner: OrbStack is the bottleneck)

- At most about 8 Devin agents at once, and at most **2 heavy test runs**
  (anything that starts containers). Every implementer prompt must point to
  `/private/tmp/lexon-heavy/RULES.md` and wrap heavy runs in
  `/private/tmp/lexon-heavy/run.sh`.
- The janitor (`/private/tmp/lexon-heavy/janitor.sh`, every 30 minutes)
  removes exited testcontainers and e2e containers, dangling images, and build
  cache older than 24 h. It never touches other projects (prospera, lev).
- Remove each slice's worktrees after its merge.

## Free-model rate limit (found 2026-12-19)

`swe-2-1-max` has a per-account rate limit. Running about 8 or more agents at once makes them fail with "Reached free model rate limit", which resets within minutes. Launch every agent through `/private/tmp/lexon-heavy/devin-run.sh <worktree> <out-prefix> <model> <prompt-file>`, setting `RESUME=1` to continue a session. The script:
- caps concurrent SWE sessions at 4 gated slots plus at most 1 PRIORITY critical-path agent = 5 agents total (owner 2026-12-19 evening; runner devin-run.v4.sh);
- waits for the reset and resumes the same session automatically;
- writes `<out-prefix>.done` at the end.

Fusion sessions bypass the SWE gate.

## Definition of done for the program

Every matrix row is OK, BETTER, or a documented, owner-visible N/A. The
golden-path suite covering all slices passes side by side. `main` CI has been
green for 5 consecutive runs with no retries.
