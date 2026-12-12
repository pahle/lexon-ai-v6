# F17 — Usage, quotas & audit acceptance ledger

| Gate                    | State            | Evidence                                                                                |
| ----------------------- | ---------------- | --------------------------------------------------------------------------------------- |
| STOP (a) spec+plan      | approved         | PR #288 merged as `4774a656`; spec/plan adjudicated without changes                     |
| STOP (b) prototype r26  | review requested | PR #290; 20 states / 80 planned views; local governance and browser-render checks green |
| STOP (c) backend+tests  | pending          | —                                                                                       |
| STOP (d) Linux captures | pending          | —                                                                                       |
| STOP (e) final matrix   | pending          | —                                                                                       |

## Evidence log

### Integration branch opened — 2026-12-12

Branch `f17-usage-quotas-audit` opened from `origin/main` `5b96e9a95af7ab932bd1c920127454f2124a656e`.

### STOP (b) prototype r26 review requested — 2026-12-12

PR #290 adds prototype revision 26 with 20 F17 states and 80 planned visual
views. Local verification before review: prototype state/index governance
10/10, visual index/planned/pending/freshness tests 47/47, browser-render
smoke checks for all 20 new states without page errors, prettier clean, and
`prototype.src.html` → embedded `prototype.html` roundtrip byte-for-byte.
