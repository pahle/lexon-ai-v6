# F19 Word add-in prototype — revision 32

Static adjudication prototype for the Lexon Word task pane (F19). No production
task-pane UI is derived from these files until STOP (b) approval is recorded.

## Scope

- `source/prototype.html` — self-contained static prototype (embedded brand
  fonts and design tokens shared with the F14 r30 prototype lineage). States
  are hash-addressed; `?shot=1` hides the picker, `&theme=dark` forces dark.
- `captures/r32/` — 60 pinned-Chromium captures: 10 states × widths
  320/360/480 px × light/dark, reduced motion, hidden caret, disabled
  animations.
- `accessibility-r32.json` — measured WCAG 2.2 AA evidence, not assertion:
  computed contrast ratios for every text role (minimum 5.54:1, AA floor 4.5),
  keyboard Tab traversal visibility/ring checks on interactive states in both
  themes, 24×24 px target-size measurement, and ARIA naming coverage.

## States

signed-out, signing-in, sign-in-error, chat-selection, approval-card,
applied-confirmation, applied-fallback, history, org-switcher,
version-upgrade.

## Adjudicated design constraints visible in the evidence

- Approval card: target scope limited to one tracked paragraph verified
  against the approved snapshot, proposed-edit diff, rationale, expiry
  countdown, Approve/Reject controls.
- Fallback mode is labeled degraded and carries the exact provenance comment
  copy `Suggested by Lexon AI`.
- Selection-first context with the 32,000-character cap disclosed; no
  whole-document upload.
- Organization switcher warns that switching starts a new session scoped to
  the selected organization.
- Version-upgrade banner blocks use when the server no longer supports the
  add-in build.
- Component CSS uses design tokens only (zero ad hoc hex colors; enforced by
  `scripts/test/f19-prototype.spec.mjs`).

## Regeneration

`node scripts/f19-prototype-visual.mjs` — captures and accessibility evidence
in one locked pass; `node --test scripts/test/f19-prototype.spec.mjs` verifies
the evidence pack.
