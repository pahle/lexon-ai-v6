#!/usr/bin/env python3
"""Measure a 30-page DOCX rendition through the LibreOffice sandbox wrapper.

Runs inside the sandbox container through docker exec. The POST is loopback-only;
the measurement container itself is started with --network none by the outer
orchestrator. Exactly one JSON document is printed on stdout.
"""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import re
import threading
import time
import zipfile
from io import BytesIO
from pathlib import Path
from typing import Any


def xml_escape(value: str) -> str:
    return (
        value.replace('&', '&amp;')
        .replace('<', '&lt;')
        .replace('>', '&gt;')
        .replace('"', '&quot;')
    )


def read_source_paragraphs() -> list[str]:
    path = Path('/measure/evals/ocr-fixtures/sources/english-us-constitution-excerpt.txt')
    if not path.is_file():
        return ['Measurement paragraph for deterministic DOCX rendition.']
    return [item.strip() for item in path.read_text(encoding='utf-8').split('\n\n') if item.strip()]


def make_docx(pages: int) -> bytes:
    paragraphs = read_source_paragraphs()
    body_parts: list[str] = []
    for page in range(1, pages + 1):
        # Four paragraphs per page make this a real layout workload while the
        # explicit break keeps the nominal page count deterministic.
        for index in range(4):
            text = paragraphs[(page * 4 + index) % len(paragraphs)]
            body_parts.append(
                '<w:p><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr>'
                f'<w:t>{xml_escape(text)}</w:t></w:r></w:p>'
            )
        if page != pages:
            body_parts.append('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:body>{"".join(body_parts)}'
        '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>'
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>'
        '</w:sectPr></w:body></w:document>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '</Types>'
    )
    relationships = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '</Relationships>'
    )
    output = BytesIO()
    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        archive.writestr('[Content_Types].xml', content_types)
        archive.writestr('_rels/.rels', relationships)
        archive.writestr('word/document.xml', document_xml)
    return output.getvalue()


def cgroup_current_bytes() -> int | None:
    for candidate in (
        Path('/sys/fs/cgroup/memory.current'),
        Path('/sys/fs/cgroup/memory/memory.usage_in_bytes'),
    ):
        try:
            return int(candidate.read_text(encoding='ascii').strip())
        except (OSError, ValueError):
            continue
    return None


class CgroupMonitor:
    def __init__(self) -> None:
        self.stop_event = threading.Event()
        self.samples = 0
        self.peak = cgroup_current_bytes() or 0
        self.thread = threading.Thread(target=self.run, daemon=True)

    def start(self) -> None:
        self.thread.start()

    def run(self) -> None:
        while not self.stop_event.is_set():
            current = cgroup_current_bytes()
            if current is not None:
                self.peak = max(self.peak, current)
                self.samples += 1
            self.stop_event.wait(0.025)

    def finish(self) -> dict[str, int]:
        self.stop_event.set()
        self.thread.join(timeout=2)
        return {'sampleCount': self.samples, 'cgroupCurrentPeakBytes': self.peak}


def measure(pages: int, host: str, port: int) -> dict[str, Any]:
    body = make_docx(pages)
    monitor = CgroupMonitor()
    monitor.start()
    started = time.monotonic()
    connection = http.client.HTTPConnection(host, port, timeout=150)
    status = None
    response_bytes = b''
    error: str | None = None
    try:
        connection.request(
            'POST',
            '/convert',
            body=body,
            headers={'Content-Type': 'application/octet-stream'},
        )
        response = connection.getresponse()
        status = response.status
        response_bytes = response.read()
    except (OSError, http.client.HTTPException) as exc:
        error = type(exc).__name__
    finally:
        connection.close()
    duration = time.monotonic() - started
    resources = monitor.finish()
    page_object_count = len(re.findall(rb'/Type\s*/Page\b', response_bytes))
    return {
        'pagesRequested': pages,
        'docxBytes': len(body),
        'docxSha256': hashlib.sha256(body).hexdigest(),
        'httpStatus': status,
        'transportError': error,
        'durationSeconds': duration,
        'pdfBytes': len(response_bytes) if status == 200 else 0,
        'pdfMagic': response_bytes.startswith(b'%PDF-') if status == 200 else False,
        'pdfPageObjectCount': page_object_count if status == 200 else 0,
        'pdfSha256': hashlib.sha256(response_bytes).hexdigest() if status == 200 else None,
        'resources': resources,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pages', type=int, default=30)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8080)
    args = parser.parse_args()
    print(json.dumps(measure(args.pages, args.host, args.port), separators=(',', ':')))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
