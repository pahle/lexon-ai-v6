# F13 Spike S4 evidence

Generated: 2026-12-16. All inputs are deterministic synthetic placeholders. No document text, legal content, client content, column questions, cell values beyond generated identifiers, prompts, reasoning, secrets, or personal data are present in this directory.

## Reproduce

```sh
pnpm install --frozen-lockfile
node scripts/f13-s4-spike/run-grid-spike.mjs

# Queue fairness requires a local Valkey 9 endpoint. The spike is key-prefixed and non-destructive.
docker run -d --name lexon-f13-s4-valkey -p 127.0.0.1::6379 valkey/valkey:9.0.7-alpine3.24
PORT=$(docker port lexon-f13-s4-valkey 6379/tcp | sed -n 's/.*:\([0-9]*\)$/\1/p')
F13_VALKEY_URL="redis://127.0.0.1:$PORT" node backend/test/f13-s4-spike/run-queue-spike.mjs

node backend/test/f13-s4-spike/run-cost-export-spike.mjs
```

The scripts rewrite `grid-metrics.json`, `queue-fairness-metrics.json`, and `cost-export-metrics.json`. Remove the throwaway container afterwards with `docker rm -f lexon-f13-s4-valkey`.

## Results

| Evidence file                 | Pass | Decision supported                                                                                                                                                                                                                                                                          |
| ----------------------------- | ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `grid-metrics.json`           |  yes | TanStack Table 9.3.1 + Virtual 3.14.33 render only 112 of 1,000 cells in the measured viewport while applying 20 state mutations every 40 ms and scrolling diagonally. p95 frame time 16.8 ms; zero long tasks.                                                                             |
| `queue-fairness-metrics.json` |  yes | Separate BullMQ `ai-batch`/`ai-interactive` lanes plus a two-slot per-org Valkey permit kept each org at max 2 active batch jobs (4 total with worker concurrency 8) while 8 staggered interactive probes started with p95 enqueue-to-start latency 1.8 ms.                                 |
| `cost-export-metrics.json`    |  yes | The per-document unit of work made exactly 50 structured-output calls for 50 documents × 20 columns. Deterministic emulator cost error was 6.7178% (inside ±20%). ExcelJS streaming export produced 51 rows × 21 columns, zero `<f>` formula elements, and 200 neutralized sentinel values. |

## Limits of evidence

No OpenRouter/provider credential existed in the spike environment. The cost experiment therefore uses a deterministic AI SDK `LanguageModelV4` emulator that returns realistic metered usage at the exact provider boundary. It validates call count, structured-output validation, accounting arithmetic, and feasibility of comparing estimate to actual usage. Live-provider calibration must be repeated in STOP (c) with real `usage_events` before backend acceptance is claimed.

The queue harness is a throwaway library-level experiment, not production code. It validates BullMQ/Valkey behavior and the selected scheduling shape. Production implementation must use the existing Lexon queue producer/consumer, run-engine, usage, tenancy, audit, and error machinery.

## Library facts verified during the spike

- TanStack Table 9 is not the v8 API: `useReactTable` is replaced by `useTable`, a static `tableFeatures({})` object is required, optional features and client row models are explicitly registered, and `table.FlexRender` renders header/cell definitions. The brief's `/docs/introduction` URL returned 404; current entry points are `/docs/overview` and `/docs/framework/react/quick-start`.
- TanStack Virtual 3.14.33 supports independent horizontal and vertical virtualizers. In React 19, `useFlushSync: false` avoids lifecycle `flushSync` warnings; the spike still held 60 fps.
- AI SDK 7.0.159 rejects system messages inside `messages` for `generateText`; use the `instructions` option. `Output.object({ schema })` validates generated output into `result.output`. Provider-facing v4 usage uses nested `inputTokens.total`/`outputTokens.total` and AI SDK normalizes it to flat `result.usage.inputTokens/outputTokens` plus details.
- BullMQ 6 priorities are only intra-queue, lower numbers run earlier, and priority 0/unset precedes prioritized jobs. Fairness across organizations therefore cannot be solved by job priority alone; Lexon must keep separate lanes and application-enforced Valkey permits. Worker processors can receive an `AbortSignal` as the third argument for cooperative cancellation.
- ExcelJS 4.4.0 streaming writer supports `new ExcelJS.stream.xlsx.WorkbookWriter({ filename, useSharedStrings:false })`, `worksheet.addRow(...).commit()`, `worksheet.commit()`, and `workbook.commit()`. Prefixing dangerous strings with an apostrophe caused ExcelJS to write string cells (`t="str"`) with no formula elements in generated XML. Its legacy transitive `unzipper`/`uuid` versions are vulnerable, so the workspace pins only ExcelJS's transitive closure to fixed aged versions (`unzipper@0.12.5`, `uuid@11.1.1`) through pnpm overrides; both modules load through the real ExcelJS require paths after the override.
