#!/usr/bin/env python3
"""Lexon's OCR driver — the OCRmyPDF child-process boundary (F7.1 task 8).

One invocation per document version: OCRmyPDF runs with exactly
``--pages <list> --mode redo --output-type pdf --optimize 0
--pdf-renderer fpdf2 --invalidate-digital-signatures -l eng+ind
--plugin ocrmypdf_lexon`` plus the configured ``--tesseract-timeout``,
``--jobs`` and ``--skip-big``. After the run the driver verifies that every
selected page produced a shadowed hOCR — a missing shadow fails the job
(must-fix M3) — parses each shadow into per-page confidence raw material, and
writes exactly one JSON envelope on stdout. The envelope carries numbers,
counts, and the invocation argv only: no content of any kind. Errors are
classified ``corrupt_input`` (the input bytes are broken — never retried) or
``environmental`` (the engine, the platform, or the configuration — always
retryable); no exception text ever leaves the process because OCRmyPDF and
pikepdf messages can echo input-adjacent bytes.

Exit codes: 0 success; 2 corrupt input; 1 environmental or usage failure.
The runner treats any death without a valid envelope as environmental.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pikepdf
from lxml import etree

ENVELOPE_VERSION = 1

EXIT_OK = 0
EXIT_ENVIRONMENTAL = 1
EXIT_CORRUPT_INPUT = 2

# OCRmyPDF exit codes that mean the input bytes themselves are broken.
CORRUPT_OCRMYPDF_CODES = frozenset({2, 8})  # input_file, encrypted_pdf


def emit(envelope: dict, exit_code: int) -> int:
    sys.stdout.write(json.dumps(envelope, separators=(',', ':')) + '\n')
    sys.stdout.flush()
    return exit_code


def failure(classification: str, detail: str) -> int:
    return emit(
        {
            'envelopeVersion': ENVELOPE_VERSION,
            'ok': False,
            'classification': classification,
            'detail': detail,
        },
        EXIT_CORRUPT_INPUT if classification == 'corrupt_input' else EXIT_ENVIRONMENTAL,
    )


def parse_pages(raw: str) -> list[int] | None:
    try:
        value = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(value, list) or not value:
        return None
    pages: list[int] = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int) or item < 1:
            return None
        if item in pages:
            return None
        pages.append(item)
    return sorted(pages)


def parse_hocr(path: Path) -> dict:
    """Length-weighted confidence raw material from one shadowed hOCR.

    Parsing is lenient (spec §3.2): the recover-mode parser tolerates imperfect
    XML, but any entry in the parser error log means the confidence evidence
    was recovered from damaged input and cannot be trusted — the page is
    hocr-malformed rather than blank, so a corrupted file can never
    masquerade as a legitimately wordless scan. A malformed file downgrades
    the page instead of failing the job.
    """
    try:
        parser = etree.XMLParser(recover=True, no_network=True)
        tree = etree.parse(str(path), parser)
        if len(parser.error_log) > 0:
            return {'hocr': 'malformed', 'wordCount': 0, 'weightedConfidenceSum': 0, 'weightedLengthSum': 0}
        words = tree.findall('.//{*}span[@class="ocrx_word"]')
        weighted_sum = 0
        length_sum = 0
        count = 0
        for word in words:
            title = word.get('title') or ''
            match = re.search(r'x_wconf\s+(\d+)', title)
            text = (word.text or '').strip()
            if not match or not text:
                continue
            confidence = int(match.group(1))
            length = len(text)
            if length <= 0:
                continue
            weighted_sum += confidence * length
            length_sum += length
            count += 1
        return {
            'hocr': 'ok',
            'wordCount': count,
            'weightedConfidenceSum': weighted_sum,
            'weightedLengthSum': length_sum,
        }
    except (OSError, ValueError, etree.XMLSyntaxError):
        return {'hocr': 'malformed', 'wordCount': 0, 'weightedConfidenceSum': 0, 'weightedLengthSum': 0}


def classify_page(parsed: dict, threshold: float) -> dict:
    """The must-fix M2 outcome of one selected page (spec §3.2). Every OCR'd
    page ends with exactly one outcome: unavailable (hOCR missing or
    malformed — missing shadows never reach here, they fail the job), blank
    (OCR ran, zero words recognized — no confidence, never low confidence),
    or the length-weighted mean confidence rounding halves up —
    round(sum + 0.5 floor) — against the configured threshold. not_read is
    never driver-emitted: it is the orchestration-level outcome of pages the
    job never reached."""
    if parsed['hocr'] != 'ok':
        return {**parsed, 'outcome': 'unavailable', 'confidence': None}
    if parsed['wordCount'] == 0 or parsed['weightedLengthSum'] <= 0:
        return {**parsed, 'outcome': 'blank', 'confidence': None}
    import math

    confidence = math.floor(
        parsed['weightedConfidenceSum'] / parsed['weightedLengthSum'] + 0.5
    )
    outcome = 'text' if confidence >= threshold else 'low_confidence'
    return {**parsed, 'outcome': outcome, 'confidence': confidence}


def main(argv: list[str]) -> int:
    args = {}
    positionals: list[str] = []
    index = 1
    while index < len(argv):
        token = argv[index]
        if token.startswith('--'):
            if index + 1 >= len(argv):
                return failure('environmental', 'invalid_args')
            args[token[2:]] = argv[index + 1]
            index += 2
        else:
            positionals.append(token)
            index += 1

    input_raw = args.get('input')
    output_raw = args.get('output')
    pages_raw = args.get('pages')
    if not input_raw or not output_raw or pages_raw is None or positionals:
        return failure('environmental', 'invalid_args')
    pages = parse_pages(pages_raw)
    if pages is None:
        return failure('environmental', 'invalid_args')

    try:
        tesseract_timeout = float(args.get('tesseract-timeout', '180'))
        jobs = int(args.get('jobs', '1'))
        skip_big = float(args.get('skip-big', '250'))
        confidence_threshold = float(args.get('confidence-threshold', '60'))
    except ValueError:
        return failure('environmental', 'invalid_args')
    if (
        tesseract_timeout <= 0
        or jobs < 1
        or skip_big <= 0
        or not 0 <= confidence_threshold <= 100
    ):
        return failure('environmental', 'invalid_args')

    input_path = Path(input_raw)
    output_path = Path(output_raw)
    work_dir = output_path.parent

    # Validate the input bytes and the page selection before invoking anything.
    try:
        with pikepdf.open(input_path) as pdf:
            if pdf.is_encrypted:
                return failure('corrupt_input', 'encrypted_pdf')
            page_count = len(pdf.pages)
            # Task-9 mapping decision (spec §3.1, ledger task 8): redo mode is
            # impossible on fillable forms — OCRmyPDF raises InputFileError
            # whenever the catalog AcroForm carries a non-empty Fields array
            # or XFA, because redo cannot rebuild form structure. That is a
            # permanent property of the input bytes, never a transient
            # environment fault, so it is corrupt input with its own precise
            # detail rather than an environmental retry storm. The predicate
            # mirrors ocrmypdf.pdfinfo exactly; the detection runs here so the
            # failure is fast and the detail honest instead of the generic
            # input-invalid exit-code mapping.
            root = pdf.Root
            acroform = root.get('/AcroForm')
            has_fillable_form = False
            if acroform is not None:
                fields = acroform.get('/Fields')
                try:
                    has_fillable_form = fields is not None and len(fields) > 0
                except TypeError:
                    has_fillable_form = False
                if '/XFA' in acroform:
                    has_fillable_form = True
            if has_fillable_form:
                return failure('corrupt_input', 'fillable_form')
    except pikepdf.PasswordError:
        return failure('corrupt_input', 'encrypted_pdf')
    except Exception:
        return failure('corrupt_input', 'input_invalid_pdf')
    if any(page > page_count for page in pages):
        return failure('environmental', 'page_out_of_range')

    shadow_dir = work_dir / 'hocr-shadow'
    shadow_dir.mkdir(parents=True, exist_ok=True)

    pages_argument = ','.join(str(page) for page in pages)
    command = [
        sys.executable,
        '-m',
        'ocrmypdf',
        '--pages',
        pages_argument,
        '--mode',
        'redo',
        '--output-type',
        'pdf',
        '--optimize',
        '0',
        '--pdf-renderer',
        'fpdf2',
        '--invalidate-digital-signatures',
        '-l',
        'eng+ind',
        '--plugin',
        'ocrmypdf_lexon',
        '--tesseract-timeout',
        str(tesseract_timeout),
        '--jobs',
        str(jobs),
        '--skip-big',
        str(skip_big),
        str(input_path),
        str(output_path),
    ]
    env = dict(os.environ)
    env['LEXON_HOCR_SHADOW_DIR'] = str(shadow_dir)
    try:
        ran = subprocess.run(
            command,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=None,
        )
    except OSError:
        return failure('environmental', 'ocrmypdf_spawn_failed')

    if ran.returncode != 0:
        if ran.returncode in CORRUPT_OCRMYPDF_CODES:
            return failure('corrupt_input', 'input_invalid_pdf')
        return failure('environmental', 'ocrmypdf_failed')

    if not output_path.is_file() or output_path.stat().st_size == 0:
        return failure('environmental', 'output_missing')

    # Must-fix M3: every selected page must have produced a shadowed hOCR.
    outcomes = []
    for page in pages:
        shadow = shadow_dir / f'{page:06d}_ocr_hocr.hocr'
        if not shadow.is_file() or shadow.stat().st_size == 0:
            return failure('environmental', 'hocr_missing')
        outcomes.append(
            {'page': page, **classify_page(parse_hocr(shadow), confidence_threshold)}
        )

    return emit(
        {
            'envelopeVersion': ENVELOPE_VERSION,
            'ok': True,
            'argv': [Path(command[0]).name, *command[1:-2], '<input>', '<output>'],
            'pages': outcomes,
        },
        EXIT_OK,
    )


if __name__ == '__main__':
    sys.exit(main(sys.argv))
