# F7 visual round 3 — measured diff table, prototype r19 vs app (post-fix)

Method: live computed-style + bounding-box extraction of the app in the capture fixture
states (1280×800 / 390×844, light + dark) versus the prototype rendered per the
visual-compare URL scheme. Fonts normalized (`Lexon Inter`/`Inter` same face; `Lexon
Garamond` serif). Fixture text differences (document counts, filenames) are the accepted
fixture-fidelity deviation; only style and geometry are compared. Geometry tolerance 2px.
Raw extraction output is reproducible throwaway tooling and intentionally not committed.

## Item 1 — table footers (.dv-foot spec: 13px muted, padding 10px 16px 10px 20px)

| property              | prototype                                      | app post-fix                                                                                                                                                                                                                              | fixed |
| --------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| font size             | 13px                                           | 13px (measured, 12/12 variants)                                                                                                                                                                                                           | yes   |
| color                 | rgb(107,101,103) light / rgb(166,159,161) dark | identical (12/12)                                                                                                                                                                                                                         | yes   |
| padding               | 10px 16px 10px 20px                            | paddingTop 10px, paddingLeft 20px measured live; the proto footer container is not captured by the text-based extractor (it has no direct text), so padding is verified against the reviewer's proto measurement of record, not re-paired | yes   |
| footer in empty state | —                                              | absent in both (no rows, no count)                                                                                                                                                                                                        | n/a   |

## Item 2 — empty documents state

| property                  | prototype                                | app post-fix                                             | fixed                   |
| ------------------------- | ---------------------------------------- | -------------------------------------------------------- | ----------------------- |
| title font size / weight  | 15px / 600                               | 15px / 600 (4/4 variants)                                | yes                     |
| title line-height         | normal                                   | 22.5px                                                   | **no — DS conflict C1** |
| padding / gap / icon tile | 40px 20px 44px, gap 6px, 40×40 radius 10 | implemented per spec; tile and gaps verified in captures | yes                     |
| body                      | 13px, max-width 360px                    | 13px, max-width 360px                                    | yes                     |

## Item 3 — upload dialog rhythm

| property             | prototype                                     | app post-fix                         | fixed                                                                    |
| -------------------- | --------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| drop-zone margin-top | 12px                                          | 12px (16/16 variants)                | yes                                                                      |
| drop-zone border     | 1px dashed (after the `--line` prototype fix) | 1px dashed (16/16)                   | yes                                                                      |
| drop-zone radius     | 12px                                          | 12px (16/16)                         | yes                                                                      |
| drop-zone padding    | 26px                                          | 26px (measured both sides identical) | yes                                                                      |
| drop-zone height     | 155px                                         | 160.6px                              | **no — residual R1, caused entirely by conflict C1 line-heights inside** |

## Item 4 — upload row typography

| property                    | prototype         | app post-fix                                                                                                                                                                                                                                                                                                                                                               | fixed                       |
| --------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| row filename                | 13.5px weight 550 | 13.5px weight 550                                                                                                                                                                                                                                                                                                                                                          | yes                         |
| segmented pressed font size | 12.5px            | 12.5px (4/4)                                                                                                                                                                                                                                                                                                                                                               | yes                         |
| segmented pressed weight    | 550               | was 400 — root-caused: `aria-pressed` was hardcoded `"false"` on both buttons so the pressed styles never activated. Now `aria-pressed="true"` on Keep both in the unresolved frame (matching r19's static frame exactly); Tailwind generation of `aria-pressed:font-[550]` verified in the served CSS (`.aria-pressed\:font-\[550\][aria-pressed=true]{font-weight:550}`) | yes — see deviation note D1 |

## Item 5 — PDF toolbar

| property       | prototype                                 | app post-fix                                                 | fixed |
| -------------- | ----------------------------------------- | ------------------------------------------------------------ | ----- |
| page input     | 44×28                                     | w-11 (44px) h-7 (28px) measured live                         | yes   |
| page/zoom text | 13px                                      | 13px measured live                                           | yes   |
| nav buttons    | 28×28 radius 6                            | size-7 rounded-md                                            | yes   |
| gap            | 10px                                      | gap-2.5 (10px)                                               | yes   |
| structure      | two pgnav groups split by flexible spacer | implemented — page navigation left, spacer, zoom group right | yes   |

## Item 6 — PDF viewer framing

| property     | prototype                                  | app post-fix                                                                                                                                                                                       | fixed                 |
| ------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| framing      | `.view` centres a shrink-to-fit `.docview` | implemented: outer column centres, inner column `w-fit max-w-full` hugs the paper width and caps at the available width so high zooms scroll inside the stage; fit-width logic from #161 untouched | yes                   |
| exact widths | proto paper ~459px                         | real PDF paper is intrinsic-width (612px at 100% for the fixture document) — widths cannot and should not match the prototype's static paper; the _pattern_ is what transfers                      | n/a — pattern matched |

## Item 7 — document not found

| property   | prototype       | app post-fix                              | fixed |
| ---------- | --------------- | ----------------------------------------- | ----- |
| title font | serif 32px/400  | Garamond 32px/400 (4/4 variants measured) | yes   |
| icon tile  | 56×56 radius 14 | implemented                               | yes   |
| body       | 15px/1.55 muted | implemented                               | yes   |
| gap        | 12px            | implemented                               | yes   |

## Item 8 — DOCX pending body

| property         | prototype             | app post-fix         | fixed |
| ---------------- | --------------------- | -------------------- | ----- |
| body line-height | 1.55 (21.7px at 14px) | 21.7px measured live | yes   |

## Residuals

- **R1 — drop-zone height 155 vs 160.6px.** Fully explained by the line-height divergence
  inside the zone (label `b` 17→20px, `or` 16→18.6px): the prototype uses browser-default
  `normal` line-heights everywhere, the app applies explicit DS line-heights. Not fixable
  without resolving conflict C1; everything else in the zone (padding, gap, radius, border)
  measures identical.

## Prototype-vs-DS conflicts (listed per instructions — NOT decided)

- **C1 — line-heights.** r19 leaves `line-height: normal` (browser default ≈1.15–1.2) on
  virtually all text. The app applies LEX-DS-001's explicit line-heights (e.g. 20px on
  14px text). LEX-DS-001 §3 says document-surface sizes/weights/line-heights follow the
  prototype, while its own utility typography scale carries explicit line-heights — the DS
  contradicts itself for this surface, and `normal` in r19 may be authoring omission rather
  than intent. Affects empty-state titles, drop-zone content, dialog copy. Owner decision
  needed: adopt r19 `normal` (matches reference exactly, tighter rhythm) or keep DS values
  (taller, uniform with the rest of the product).
- **C2 — duplicate segmented control semantics.** r19 frames `Keep both` as the pressed
  default of the unresolved choice. The app's tested product behavior requires an explicit
  click per duplicate before Upload unblocks. Round 3 implements the visual frame
  (Keep both pressed) while preserving the explicit-choice gate — a screen reader hears
  "pressed" before the user has chosen, which is the suggestion-as-default pattern. If the
  owner prefers, alternatives are: no pressed default (deviates from r19 visually) or a
  true pre-seeded default that lifts the explicit-choice gate (changes tested behavior).

## Prototype correction (reviewer-ruled, reference changed)

r19 used undefined `var(--line)` for the drop-zone border, upload row border, progress
track and pdfbar/pdfpage borders — the rendered reference drew NO border there. `--line`
is now the LEX-DS-001 border token in `prototype.src.html`; `prototype.html` regenerated
roundtrip-verified (only diff is the one token definition). Also recorded in deviations.md.
