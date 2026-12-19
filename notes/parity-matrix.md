# Parity matrix — synthesis (2026-12-19)

Sources: four headless Devin SWE-2.1 Max read-only audits,
`reviews/2026-12-19-full-audit/parity-m1.md` … `parity-m4.md` (499 rows),
plus the live browser tests in the same folder. The reference is described
only as behavior.

## Counts

| Area | Rows | OK | Better | Partial | Broken | Missing | P0 |
|---|---|---|---|---|---|---|---|
| M1 Chat | 96 | 34 | 20 | 22 | 2 | 16 | 6 |
| M2 Matters & documents | 140 | 41 | 22 | 41 | 0 | 33 | 30 |
| M3 Structured work & legal sources | 148 | 24 | 24 | 44 | 10 | 45 | 33 |
| M4 Platform, shell, Word | 115 | 33 | 11 | 44 | 5 | 19 | 39 |
| **Total** | **499** | **132** | **77** | **151** | **17** | **113** | **108** |

The P0 column counts all P0 rows. Many P0 rows are already OK or Better:
they are core capabilities Lexon does well (OCR transparency, verified
citations, legal hold, DOCX editor concurrency). About 70 P0 rows are real
gaps.

## Verification notes (brief generator)

- **M3-096 / M3-105 tenant cache keys:** downgraded to **P2**. An
  organization switch does a full page load (`window.location.assign`), so
  the query cache does not survive the switch. Scoping keys by org is still
  a hygiene item in the Phase 2 sweep.
- **M4-082..085 Word add-in:** confirmed serious. The task pane renders static
  HTML templates. Messages, history, and workspace switching are not
  rendered or implemented, although F19 passed its gates. This is evidence
  that the old gates measured artifacts, not use.

## Real P0 gaps grouped into slices

| Group | Rows | Proposed slice |
|---|---|---|
| Upload into chat; DOCX tables; large-doc context; scan evidence | M1-001, M3-050, M3-047, M3-136 | **C1** (running) |
| Generate DOCX/XLSX in chat with download cards; citation and document side panel; per-edit accept/reject with diff before approval; old-version preview; tracked-change context actions | M1-043, M1-049, M1-053, M1-054, M1-065, M1-071, M2-090, M2-101, M2-104 | **C2** |
| Matter three-panel workspace; matter creation with access and documents; matter document search; unified tabs; continuous PDF reading with text layer; spreadsheet viewer and upload | M2-019, M2-010..014, M2-018, M2-029, M2-040, M2-068, M2-069, M2-051, M2-081 | **C3** |
| Tabular creation (model, template/skill, folder-as-row), Indonesian contract-review presets, export with citations | M3-003, M3-004, M3-009, M3-011, M3-029, M3-038, M3-052, M3-135 | **C4 (new)** |
| Word add-in as a real surface: rendered chat, history, workspace switch, skills, library attachments | M4-082..088 | **C5 (new)**, repair of F19 |
| Governance: visibility overrides, ethical walls per matter, member departure and work recovery, export/delete policy, MFA enforcement and step-up, data-export breadth | M2-123, M2-126, M2-127, M4-007..009, M4-060, M4-067, M4-068, M4-072..074 | **C6 (new)** |
| Playbooks (rule-based contract review, import, redlines) | M3-063..081 | **F15** (deferred; un-defer after C4) |
| Authoritative Indonesian legal sources (statutes, regulations, court decisions) with citable viewer and verification | M2-129..134, M3-127..134 | **New slice: Legal sources**. Owner decision on data source |
| Model choice, BYOK, connectors/MCP | M3-046, M4-034, M4-038, M4-039, M4-043..045, M4-086 | Out of MVP by spec (single model, no BYOK). F16 for MCP. **Owner decision** |

## P1/P2 themes for the Phase 2 sweep (with impeccable + shadcn)

- Primitive consistency: 84 raw buttons, separate Word CSS, hard-coded colors.
- One error taxonomy with an actionable user path. Settings scale and search.
- Copy keeps citations (rich copy). Quote-reply. Side-by-side chats.
- Sidebar recents across artifact types. Accessibility of grid and dialogs.
- Indonesian locale readiness (dates, numbers), with the UI kept in English
  per the owner.
