# F7.1 OCR measurement fixture corpus

This directory is the committed small fixture corpus used by the F7.1 OCR
measurements. It contains deterministic synthetic scans at 300 DPI and 200 DPI
with skew and noise, plus one phone-photo style page. Every image has a
`*.gt.txt` ground-truth file alongside it; `corpus-manifest.json` pins byte
lengths and SHA-256 hashes for every image, ground truth, and source excerpt.

## Text sources and rights

- Indonesian text: excerpted from **Undang-Undang Dasar Negara Republik
  Indonesia Tahun 1945**, official JDIH MPR PDF at
  <https://jdih.mpr.go.id/common/dokumen/1945uud.pdf> (read 2026-12-07).
  Indonesian statutory text is not copyright-protected: **Undang-Undang
  Republik Indonesia Nomor 28 Tahun 2014 tentang Hak Cipta, Pasal 42(b)**
  provides that there is no copyright in `peraturan perundang-undangan`.
- English text: excerpted from **The Constitution of the United States: A
  Transcription**, US National Archives,
  <https://www.archives.gov/founding-docs/constitution-transcript> (read
  2026-12-07). The underlying United States government work is public domain.

The committed excerpt files under `sources/` are inputs to the renderer. They
are short excerpts only; the URLs above are the exact source locations.

## Regeneration

Use the exact hash-pinned OCR Python closure. On the host test toolchain:

```sh
/tmp/lexon-ocr-test-venv/bin/python \
  evals/ocr-fixtures/generate_corpus.py \
  --output evals/ocr-fixtures
```

Inside the production document-worker image the equivalent interpreter is
`/opt/lexon/ocr-venv/bin/python`. The renderer uses the
`NotoSans-Regular.ttf` bytes shipped inside the pinned `ocrmypdf==17.14.2`
wheel; the manifest records that font file's SHA-256.

Regeneration is deterministic under the pinned toolchain. The validation
harness is:

```sh
PYTHONPATH=evals/ocr_measure python3 -m unittest \
  evals/ocr_measure/test_ocr_metrics.py \
  evals/ocr_measure/test_fixture_corpus.py
```

## Corpus shape

| File                  | Language   | Shape                               |
| --------------------- | ---------- | ----------------------------------- |
| `ind-scan-300dpi.jpg` | Indonesian | A4 scan, 300 DPI, +0.72° skew/noise |
| `ind-scan-200dpi.jpg` | Indonesian | A4 scan, 200 DPI, -0.72° skew/noise |
| `eng-scan-300dpi.jpg` | English    | A4 scan, 300 DPI, -0.64° skew/noise |
| `eng-scan-200dpi.jpg` | English    | A4 scan, 200 DPI, +0.64° skew/noise |
| `ind-phone-photo.jpg` | Indonesian | perspective/illumination/blur/noise |

Large envelope inputs (20-page and 500-page PDFs) are **not committed**. They
are generated at measurement time by `evals/ocr_measure/measure_in_container.py`.
