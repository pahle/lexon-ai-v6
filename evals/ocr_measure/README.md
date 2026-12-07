# F7.1 OCR measurement harness

`ocr-measure.ts` is the committed outer orchestrator for the F7.1 task-15
measurements. It is intentionally **not** a database-backed evals-runner test:
the deliverable is a reproducible resource/accuracy measurement against the
pinned OCR and LibreOffice container toolchains.

## Measured environments

OCR runs execute inside the digest-pinned production document-worker image
(`backend/Dockerfile`, target `document-worker`). Build the two tier variants:

```sh
NODE_IMAGE='node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c'
docker build -f backend/Dockerfile --target document-worker \
  --build-arg NODE_IMAGE="$NODE_IMAGE" \
  -t lexon-t15-document-worker-measure:latest .
docker build -f backend/Dockerfile --target document-worker \
  --build-arg NODE_IMAGE="$NODE_IMAGE" \
  --build-arg TESSDATA_TIER=best \
  -t lexon-t15-document-worker-measure-best:latest .
```

The sandbox envelope uses the pinned LibreOffice image:

```sh
docker build \
  --build-arg 'DEBIAN_IMAGE=debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0' \
  -t lexon-t15-libreoffice-sandbox-measure:latest \
  infra/libreoffice-sandbox
```

OCR measurement containers run with `--network none --memory 3g --cpus 2` and
a dedicated `/tmp` tmpfs sized 3 GiB. This emulates the OCR job plaintext/tmpfs
shape inside the LEX-ARC-001 Document Worker budget; it does not claim that the
current development Compose file already sizes `/tmp` correctly. The sandbox
container runs networkless with the Compose memory/CPU/tmpfs limits.

## Run

```sh
pnpm --filter @lexon/evals build
node evals/dist/ocr-measure.js --output /tmp/lexon-f71-ocr-measurements.json
```

Useful development-only shortening flags are `--skip-worst`,
`--skip-envelopes`, `--skip-docx`, and `--skip-tiers`; do not use them for
acceptance evidence.
`--envelope-tier fast|best` selects which document-worker tier image runs the
20-page and 500-page OCR envelopes. Tier measurements always run sequentially
so containers do not contend for CPU.

## Metric definitions and limits

- CER/WER are whitespace-normalized Levenshtein error rates against committed
  ground truth. Case, punctuation, digits, and accents remain significant.
  Aggregate rates are reference-weighted, not means of per-page rates.
- Seconds/page in the tier comparison are direct Tesseract page recognitions
  (`-l eng+ind --oem 1`) against the committed corpus, two repetitions per
  fixture by default.
- OCR-envelope seconds, process memory, cgroup memory, and tmpfs bytes are
  measured around the real `backend/ocr-driver/ocr_driver.py` child process.
  Large scan PDFs are generated at measurement time in a short-lived child so
  fpdf2 setup memory cannot contaminate the measured envelope; the generated
  inputs are never committed.
- Resource monitoring polls `/proc`, cgroup memory, and `statvfs` every 25 ms.
  This is disclosed in every JSON result; microsecond spikes cannot be ruled
  out, but OCR raster work is sustained and the measurement is suitable for
  envelope decisions.
- cgroup memory is the only measurement that naturally combines process RSS
  and tmpfs usage. Process-tree RSS and tmpfs bytes are also recorded
  separately because the envelope decision needs both dimensions.

The Python metric/corpus unit proofs are:

```sh
PYTHONPATH=evals/ocr_measure python3 -m unittest \
  evals/ocr_measure/test_ocr_metrics.py \
  evals/ocr_measure/test_fixture_corpus.py
```
