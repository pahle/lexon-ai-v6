#!/usr/bin/env python3
"""F7.1 task 9 — deterministic unit-level harness for the driver's hOCR
classification. The TS integration spec execs this with crafted hOCR inputs
and asserts the exact classification arithmetic: the length-weighted mean,
the configured threshold boundary, the blank and malformed semantics. Input
and output are JSON on stdin/stdout — no content is ever echoed back, only
the classification facts (the harness input is synthetic test data)."""
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, sys.argv[1])
import ocr_driver  # noqa: E402


def classify_one(hocr_bytes: bytes, threshold: float) -> dict:
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / 'page.hocr'
        path.write_bytes(hocr_bytes)
        return ocr_driver.classify_page(ocr_driver.parse_hocr(path), threshold)


def main() -> int:
    cases = json.loads(Path(sys.argv[2]).read_text())
    results = []
    for case in cases:
        import base64

        results.append(
            classify_one(base64.b64decode(case['hocrB64']), float(case['threshold']))
        )
    sys.stdout.write(json.dumps(results) + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
