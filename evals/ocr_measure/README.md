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

## Realistic 50 MiB worst-case scan fixture

`generate_bitonal_scan_pdf.py` builds the 500-page 300-DPI scan used for the
post-task-10b realistic worst-case envelope row. It is a standalone script
inside the production document-worker python closure, not part of the
`ocr-measure.ts` envelope runner, because the batched worst case is measured
through the real Compose document-worker lane (see
`docs/references/F7.1-ocr-measurements.md` §6):

```sh
docker run --rm \
  -v "$PWD/evals/ocr-fixtures:/probe:ro" \
  -v "$PWD/evals/ocr_measure/generate_bitonal_scan_pdf.py:/gen.py:ro" \
  -v /tmp/t15-worstcase-50mb:/out \
  --entrypoint /opt/lexon/ocr-venv/bin/python \
  <document-worker-image> /gen.py /probe /out/input-500.pdf 40000 /out/generation.json 500
```

At 300 DPI a dense-text grayscale or color JPEG scan cannot reach the 50 MiB
upload limit at any quality (even a noise-free q30 page exceeds 300 KB, which
is over 150 MB at 500 pages), so the realistic compression shape at the limit
is bitonal CCITT Group 4 — the dominant real-world format for scanned text
and legal documents. The script renders dense statutory text, degrades it
with per-page sensor noise, skew, blur, and dust/paper specks, binarizes at a
fixed scanner-style threshold, and assembles CCITT Group 4 image streams
losslessly through img2pdf. The speck count parameter scales the compressed
page size; 40,000 nominal specks/page lands the 500-page input just under the
52,428,800-byte limit. Generated inputs are measurement artifacts and are
never committed.
