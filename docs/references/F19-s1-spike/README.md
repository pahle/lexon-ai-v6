# F19 S1 spike — Word interop evidence

Date: 2026-12-17. Status: development evidence only; the EigenPal commercial
production-license gate inherited from F14 remains open. This spike is clean-room
and uses only synthetic fixture text.

Reproduce with:

```sh
node scripts/f19-s1-spike/run.mjs
```

The runner rebuilds `shared`/`backend`, executes the server OOXML mutation inside
`EigenpalEditorPort` with network primitives hard-failed before loading the
editor worker, runs the `word-add-in` host-port tests, builds the production
Webpack bundle, scans that bundle for inline scripts/eval, and rewrites
`results.json` with counts and hashes only. It does not commit fixture document
text or OOXML payload text.

## Result summary

- Server OOXML: PASS. One mutated paragraph became a namespace-well-formed
  flat-OPC package (exact byte count in `results.json`, far under the
  65,536-byte budget) with two native revisions (`w:ins`/`w:del`), author
  `Lexon AI (on behalf of Spike User)`, two exact revision anchors, and zero
  external relationships. Namespace well-formedness is validated, not assumed:
  an earlier harness revision dropped the `w14` namespace declaration EigenPal
  emits on revised paragraphs, producing fragments real Word would reject; the
  harness now carries the source document root's namespace declarations into
  the fragment and asserts structural XML validity plus declared prefixes.
  Network APIs were hard-failed in the
  worker lane; successful completion therefore evidences no required network
  egress. Fragment hashes differ across runs because native revision `w:date`
  attributes record actual generation time (verified: three runs produced three
  distinct hashes with stable byte count, revision counts, anchors, and
  author). That variability is correct tracked-revision semantics, not
  instability, and the design does not rely on byte-identical regeneration.
- Office host port: PASS. The harness proves primary `insertOoxml(..., Replace)`,
  non-transactional-batch safety, fallback suppression when post-failure target
  state is unknown, automatic fallback to WordApi 1.4 tracked text plus
  `Range.insertComment` on the inserted range, prior change-tracking restoration
  even when fallback insertion or tracking-mode activation fails, stale-target fail-closed behavior,
  unsupported-host failure, and explicit tracking-restore mixed-state detection.
  The harness intentionally uses a simplified supplied-target seam; production
  tracked-single-paragraph resolution is specified in the design and remains
  product-task evidence. Real Word desktop/web validation remains STOP (d)
  evidence because CI cannot run Microsoft Word.
- Static bundle: PASS. Webpack 5.113.0 production build, `devtool: false`,
  external `taskpane.js`, no inline script tags, no `eval()`/`new Function`,
  and static HTML compatible with the F20 Caddy CSP. Copying emits
  `manifest.xml`, `taskpane.html`, and `dialog-callback.html`.

See `results.json` for exact hashes/counts. The artifact intentionally carries
no document or fragment text.
