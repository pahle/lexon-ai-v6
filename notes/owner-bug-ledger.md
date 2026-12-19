# Owner bug ledger

Bugs the product owner finds while testing live. Every entry gets an owner
slice, a regression test, and a check in that slice's side-by-side gate.
Status: open → fixing → verified (by the brief generator in the browser).

| ID | Reported | What the owner saw | Root area | Owner slice | Status |
|---|---|---|---|---|---|
| OB-001 | 2026-12-19 | Question dock options have no hover state and no pointer cursor | `chat-operation-panel` option rows | Hotfix H1 (PR) | fixed, review pending |
| OB-002 | 2026-12-19 | Multi-question dock: typing a free-text answer once fills the same text into every later question (2/5…4/5 all showed "asd") | Question dock state shared across questions | Hotfix H1 (PR) | fixed, review pending |
| OB-003 | 2026-12-19 | Fade gradient above the composer overlaps text in an ugly way on hover/scroll | Thread viewport or composer fade | Hotfix H1 (PR) | fixed, review pending |
| OB-004 | 2026-12-19 | Settings → Features shows an empty panel | `features-settings` | Hotfix H1 (PR) | fixed, review pending |
| OB-005 | 2026-12-19 | Composer toolbar icons are spread across the full width | Composer toolbar layout | C2 #33 (and H1 if it is trivial) | fixing |
| OB-006 | 2026-12-19 | Thinking, skill loads, questions, and tool calls are scattered as separate rows outside the thinking block. Expected: one collapsible run timeline ("Working…" → "Completed in N steps") that contains the thought process, asked-for-input with answers, each tool step (created document, recorded citations), and the live current step | Chat run activity model and UI | **C2** (amend #30) | planned |
| OB-007 | 2026-12-19 | Switching workspace shows a plain "Verifying…" text loader (violates the no-plain-loading rule) | Workspace switch / session verification | Hotfix H1 (PR) | fixed, review pending |
| OB-008 | 2026-12-19 | New matter: the dialog says "The matter could not be created. Try again." but the matter was created. This likely explains the duplicate "Sample Matter" entries | Matter create mutation / error mapping | Hotfix H1 (PR) | fixed, review pending |
| OB-009 | 2026-12-19 | Generated artifacts: expected an inline document card with download, and opening it in an editor panel beside the chat | Chat artifacts | **C2** #1–4, #16 | planned |
| OB-010 | 2026-12-19 | Artifacts should work like Claude artifacts for legal scope: generated Word/Excel/PDF and legal views open in a side panel, versioned, iterable by chat | No artifact concept exists (chat can only edit existing DOCX) | **C2** #0 artifact model + **C2.1** legal views | planned |
| OB-011 | 2026-12-19 | (found by C1 Track C) Pressing Enter in the matter first-message composer does not send; only the Send button works | Matter composer keyboard path | C2 #33 | planned |

## Bug-bash 2026-12-19 (134 bugs)

Triage: `reviews/2026-12-19-bugbash/triage.md`. Every bug has an owner slice.
- H2 (PR #370, fixed): bb2-005, 006, 007, 016, 019, 022, 023, 026, 029.
- Chat runtime items bb1-013, 022, 034, 036, 037, 038, 050 and the dock items bb1-027/028 belong to C2.

## Why the audits missed some of these

The audits were mostly code reading plus about six live flows. OB-002, 003,
004, 007, and 008 only show up by clicking through real interactions. From
C1 on, every side-by-side gate also includes an exploratory bug-bash: click
every control on the slice's surfaces (hover, focus, multi-step forms, error
paths, workspace switch). All ledger items are re-checked there.
