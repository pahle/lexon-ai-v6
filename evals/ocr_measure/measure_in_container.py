#!/usr/bin/env python3
"""In-container OCR measurement harness for F7.1 task 15.

This script is deliberately dependency-light inside the production
document-worker image: it uses the pinned Python OCR closure for fixture/PDF
work and the Linux /proc plus cgroup interfaces for resource measurement. It
prints exactly one JSON document on stdout. Progress and diagnostics go to
stderr so the stdout payload remains machine-readable.
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import importlib.util
import io
import json
import multiprocessing
import os
import platform
import re
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

import pikepdf
from PIL import ImageDraw, ImageFont

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from fixture_corpus import sha256_file, validate_corpus  # noqa: E402
from ocr_metrics import (  # noqa: E402
    character_error_rate,
    summarize_error_rates,
    word_error_rate,
)


def stderr(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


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


def cgroup_memory_limit_bytes() -> int | None:
    for candidate in (
        Path('/sys/fs/cgroup/memory.max'),
        Path('/sys/fs/cgroup/memory/memory.limit_in_bytes'),
    ):
        try:
            raw = candidate.read_text(encoding='ascii').strip()
            if raw != 'max':
                return int(raw)
        except (OSError, ValueError):
            continue
    return None


def tmpfs_used_bytes(path: Path) -> int:
    stats = os.statvfs(path)
    return (stats.f_blocks - stats.f_bfree) * stats.f_frsize


def process_tree_pids(root_pid: int) -> list[int]:
    children: dict[int, list[int]] = {}
    proc = Path('/proc')
    try:
        entries = list(proc.iterdir())
    except OSError:
        return [root_pid]
    for entry in entries:
        if not entry.name.isdigit():
            continue
        pid = int(entry.name)
        try:
            stat = (entry / 'stat').read_text(encoding='ascii', errors='replace')
            close = stat.rfind(')')
            if close < 0:
                continue
            fields = stat[close + 1 :].split()
            # After the closing parenthesis the fields are state, ppid, ...
            parent_pid = int(fields[1])
        except (OSError, ValueError, IndexError):
            continue
        children.setdefault(parent_pid, []).append(pid)
    result = [root_pid]
    queue = [root_pid]
    seen = {root_pid}
    while queue:
        parent = queue.pop(0)
        for child in children.get(parent, []):
            if child in seen:
                continue
            seen.add(child)
            result.append(child)
            queue.append(child)
    return result


def rss_bytes(pid: int) -> int:
    try:
        for line in (Path('/proc') / str(pid) / 'status').read_text(
            encoding='ascii', errors='replace'
        ).splitlines():
            if line.startswith('VmRSS:'):
                match = re.search(r'(\d+)\s+kB', line)
                if match:
                    return int(match.group(1)) * 1024
    except OSError:
        pass
    return 0


class ResourceMonitor:
    """Polling resource monitor.

    The 25 ms process/cgroup sample interval is intentionally disclosed in the
    result. It cannot prove microsecond spikes, but OCR/Tesseract/Leptonica
    work is sustained over tens to hundreds of milliseconds, so the measured
    high-water marks are meaningful operational envelopes rather than micro
    benchmarks.
    """

    def __init__(self, root_pid: int, tmp_path: Path, interval_seconds: float = 0.025):
        self.root_pid = root_pid
        self.tmp_path = tmp_path
        self.interval_seconds = interval_seconds
        self.stop_event = threading.Event()
        self.lock = threading.Lock()
        self.samples = 0
        self.process_tree_peak_bytes = 0
        self.cgroup_current_peak_bytes = 0
        self.tmpfs_peak_bytes = tmpfs_used_bytes(tmp_path)
        self.thread = threading.Thread(target=self._run, daemon=True)

    def start(self) -> None:
        self.thread.start()

    def _sample(self) -> None:
        pids = process_tree_pids(self.root_pid)
        process_bytes = sum(rss_bytes(pid) for pid in pids)
        cgroup_bytes = cgroup_current_bytes()
        tmp_bytes = tmpfs_used_bytes(self.tmp_path)
        with self.lock:
            self.samples += 1
            self.process_tree_peak_bytes = max(self.process_tree_peak_bytes, process_bytes)
            if cgroup_bytes is not None:
                self.cgroup_current_peak_bytes = max(
                    self.cgroup_current_peak_bytes, cgroup_bytes
                )
            self.tmpfs_peak_bytes = max(self.tmpfs_peak_bytes, tmp_bytes)

    def _run(self) -> None:
        while not self.stop_event.is_set():
            self._sample()
            self.stop_event.wait(self.interval_seconds)
        self._sample()

    def finish(self) -> dict[str, int | float]:
        self.stop_event.set()
        self.thread.join(timeout=2)
        with self.lock:
            return {
                'sampleCount': self.samples,
                'sampleIntervalMs': round(self.interval_seconds * 1000, 3),
                'processTreePeakBytes': self.process_tree_peak_bytes,
                'cgroupCurrentPeakBytes': self.cgroup_current_peak_bytes,
                'tmpfsPeakBytes': self.tmpfs_peak_bytes,
            }


def run_monitored(
    command: list[str],
    *,
    env: dict[str, str],
    cwd: Path,
    tmp_path: Path,
    timeout_seconds: float | None = None,
) -> dict[str, Any]:
    started = time.monotonic()
    process = subprocess.Popen(
        command,
        cwd=str(cwd),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    )
    monitor = ResourceMonitor(process.pid, tmp_path)
    monitor.start()
    timed_out = False
    try:
        stdout, stderr_bytes = process.communicate(timeout=timeout_seconds)
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        stdout, stderr_bytes = process.communicate()
    duration = time.monotonic() - started
    resources = monitor.finish()
    return {
        'argv': command,
        'exitCode': process.returncode,
        'timedOut': timed_out,
        'durationSeconds': duration,
        'stdout': stdout,
        'stderrBytes': len(stderr_bytes),
        'resources': resources,
    }


def word_diff_examples(reference: str, hypothesis: str, limit: int = 8) -> list[dict[str, str]]:
    reference_words = ' '.join(reference.split()).split()
    hypothesis_words = ' '.join(hypothesis.split()).split()
    matcher = difflib.SequenceMatcher(None, reference_words, hypothesis_words, autojunk=False)
    examples: list[dict[str, str]] = []
    for tag, a0, a1, b0, b1 in matcher.get_opcodes():
        if tag == 'equal':
            continue
        examples.append(
            {
                'kind': tag,
                'reference': ' '.join(reference_words[a0:a1]),
                'recognized': ' '.join(hypothesis_words[b0:b1]),
            }
        )
        if len(examples) >= limit:
            break
    return examples


def environment_facts(tmp_path: Path) -> dict[str, Any]:
    import ocrmypdf

    tesseract_version = subprocess.run(
        ['tesseract', '--version'],
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    ).stdout.splitlines()
    list_langs = subprocess.run(
        ['tesseract', '--list-langs'],
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    ).stdout.splitlines()
    tessdata_prefix = Path(os.environ.get('TESSDATA_PREFIX', '/opt/lexon/tessdata'))
    tessdata_files = {}
    for language in ('eng', 'ind'):
        path = tessdata_prefix / f'{language}.traineddata'
        if path.is_file():
            tessdata_files[language] = {
                'sha256': sha256_file(path),
                'bytes': path.stat().st_size,
            }
    return {
        'platform': {
            'machine': platform.machine(),
            'system': platform.system(),
            'pythonVersion': platform.python_version(),
        },
        'ocrmypdfVersion': ocrmypdf.__version__,
        'tesseractVersionLines': tesseract_version[:4],
        'tesseractLanguages': [line.strip() for line in list_langs[1:] if line.strip()],
        'tessdataPrefix': str(tessdata_prefix),
        'tessdataFiles': tessdata_files,
        'cgroupMemoryLimitBytes': cgroup_memory_limit_bytes(),
        'tmpPath': str(tmp_path),
        'tmpfsStartBytes': tmpfs_used_bytes(tmp_path),
    }


def measure_corpus(corpus: Path, repetitions: int, tmp_path: Path) -> dict[str, Any]:
    errors = validate_corpus(corpus)
    if errors:
        raise RuntimeError(f'fixture corpus validation failed: {errors}')
    manifest = json.loads((corpus / 'corpus-manifest.json').read_text(encoding='utf-8'))
    fixture_rows: list[dict[str, Any]] = []
    aggregate_rows: list[dict[str, str]] = []
    env = dict(os.environ)
    for item in manifest['fixtures']:
        image_path = corpus / item['file']
        reference = (corpus / item['groundTruth']).read_text(encoding='utf-8')
        runs: list[dict[str, Any]] = []
        hypothesis = ''
        for repetition in range(repetitions):
            run = run_monitored(
                [
                    'tesseract',
                    str(image_path),
                    'stdout',
                    '-l',
                    'eng+ind',
                    '--oem',
                    '1',
                    'txt',
                ],
                env=env,
                cwd=tmp_path,
                tmp_path=tmp_path,
                timeout_seconds=180,
            )
            text = run['stdout'].decode('utf-8', errors='replace')
            if repetition == 0:
                hypothesis = text
            runs.append(
                {
                    'repetition': repetition + 1,
                    'exitCode': run['exitCode'],
                    'durationSeconds': run['durationSeconds'],
                    'resources': run['resources'],
                    'stderrBytes': run['stderrBytes'],
                }
            )
        char_distance, char_length, cer = character_error_rate(reference, hypothesis)
        word_distance, word_length, wer = word_error_rate(reference, hypothesis)
        aggregate_rows.append({'reference': reference, 'hypothesis': hypothesis})
        durations = [row['durationSeconds'] for row in runs]
        fixture_rows.append(
            {
                'file': item['file'],
                'language': item['language'],
                'dpi': item['dpi'],
                'style': item['style'],
                'referenceCharacters': char_length,
                'referenceWords': word_length,
                'characterDistance': char_distance,
                'wordDistance': word_distance,
                'cer': cer,
                'wer': wer,
                'durationSecondsMean': sum(durations) / len(durations),
                'durationSecondsMin': min(durations),
                'durationSecondsMax': max(durations),
                'processTreePeakBytesMax': max(
                    row['resources']['processTreePeakBytes'] for row in runs
                ),
                'runs': runs,
                'errorExamples': word_diff_examples(reference, hypothesis),
                'recognizedSha256': sha256_bytes(hypothesis.encode('utf-8')),
            }
        )
    summary = summarize_error_rates(aggregate_rows)
    return {
        'fixtures': fixture_rows,
        'summary': {
            **summary,
            'durationSecondsPerPageMean': sum(
                row['durationSecondsMean'] for row in fixture_rows
            )
            / len(fixture_rows),
            'processTreePeakBytesMax': max(
                row['processTreePeakBytesMax'] for row in fixture_rows
            ),
            'repetitionsPerFixture': repetitions,
        },
    }


def import_fixture_generator(corpus: Path):
    path = corpus / 'generate_corpus.py'
    spec = importlib.util.spec_from_file_location('lexon_generate_corpus', path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f'cannot import fixture generator at {path}')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def generate_scan_pdf(
    corpus: Path,
    output: Path,
    pages: int,
    *,
    dpi: int = 300,
) -> dict[str, Any]:
    started = time.monotonic()
    generator = import_fixture_generator(corpus)
    font_path = generator.noto_font_path()
    ind = generator.source_paragraphs(corpus, 'indonesian-uud1945')
    base_paragraphs = ind[:11]
    clean = generator.render_page_text(base_paragraphs, dpi=dpi, font_path=font_path)
    base = generator.add_scan_degradation(clean, seed=910000 + dpi, skew_degrees=0.31)
    draw_font = ImageFont.truetype(str(font_path), max(18, round(dpi * 9 / 72)))

    from fpdf import FPDF

    width_pt = 595.28
    height_pt = 841.89
    pdf = FPDF(unit='pt', format=(width_pt, height_pt))
    jpeg_sizes: list[int] = []
    for page_number in range(1, pages + 1):
        page = base.copy()
        draw = ImageDraw.Draw(page)
        marker = f'PERFORMANCE PAGE {page_number:04d}'
        draw.text(
            (round(page.size[0] * 0.105), page.size[1] - round(page.size[1] * 0.045)),
            marker,
            fill=(20, 20, 20),
            font=draw_font,
        )
        encoded = io.BytesIO()
        page.save(encoded, format='JPEG', quality=78, optimize=True, progressive=False)
        jpeg = encoded.getvalue()
        jpeg_sizes.append(len(jpeg))
        pdf.add_page()
        pdf.image(io.BytesIO(jpeg), x=0, y=0, w=width_pt, h=height_pt)
    output.parent.mkdir(parents=True, exist_ok=True)
    pdf.output(str(output))
    del pdf
    with pikepdf.open(output) as check:
        actual_pages = len(check.pages)
    return {
        'pagesRequested': pages,
        'pagesActual': actual_pages,
        'dpi': dpi,
        'widthPx': base.size[0],
        'heightPx': base.size[1],
        'bytes': output.stat().st_size,
        'sha256': sha256_file(output),
        'bytesPerPageMean': sum(jpeg_sizes) / len(jpeg_sizes),
        'generationSeconds': time.monotonic() - started,
        'generationShape': (
            'programmatic A4 scan pages rendered from the public-domain UUD 1945 '
            'excerpt; one degraded base scan, per-page performance marker, JPEG q78, fpdf2'
        ),
    }


def generate_scan_pdf_worker(
    corpus: str,
    output: str,
    result_output: str,
    pages: int,
    dpi: int,
) -> None:
    result = generate_scan_pdf(Path(corpus), Path(output), pages, dpi=dpi)
    Path(result_output).write_text(json.dumps(result), encoding='utf-8')


def generate_scan_pdf_isolated(
    corpus: Path,
    output: Path,
    pages: int,
    *,
    dpi: int = 300,
) -> dict[str, Any]:
    """Generate the large input in a child whose allocator memory is released.

    fpdf2 necessarily holds a multi-hundred-page image PDF in memory while it
    is assembled. That setup memory is not part of the production OCR envelope;
    letting the child exit prevents Python allocator retention in the monitor
    process from contaminating cgroup measurements.
    """

    result_output = output.parent / 'generation-result.json'
    context = multiprocessing.get_context('fork')
    process = context.Process(
        target=generate_scan_pdf_worker,
        args=(str(corpus), str(output), str(result_output), pages, dpi),
    )
    process.start()
    process.join(timeout=max(120, pages * 3))
    if process.is_alive():
        process.terminate()
        process.join(timeout=5)
        raise RuntimeError('scan input generation timed out')
    if process.exitcode != 0:
        raise RuntimeError(f'scan input generation exited {process.exitcode}')
    result = json.loads(result_output.read_text(encoding='utf-8'))
    result_output.unlink()
    if not isinstance(result, dict):
        raise RuntimeError('scan input generation did not return one object')
    return result


def parse_driver_envelope(stdout: bytes) -> dict[str, Any] | None:
    try:
        line = stdout.decode('utf-8', errors='replace').strip().splitlines()[-1]
        value = json.loads(line)
    except (ValueError, IndexError):
        return None
    return value if isinstance(value, dict) else None


def measure_ocr_envelope(
    corpus: Path,
    driver: Path,
    pages: int,
    tmp_path: Path,
    *,
    jobs: int,
) -> dict[str, Any]:
    workdir = tmp_path / f'ocr-envelope-{pages}'
    if workdir.exists():
        import shutil

        shutil.rmtree(workdir)
    workdir.mkdir(parents=True)
    input_path = workdir / 'input.pdf'
    output_path = workdir / 'artifact.pdf'
    generation = generate_scan_pdf_isolated(corpus, input_path, pages, dpi=300)
    tmpfs_at_start = tmpfs_used_bytes(tmp_path)
    python = os.environ.get('LEXON_OCR_PYTHON', '/opt/lexon/ocr-venv/bin/python')
    env = dict(os.environ)
    env['TMPDIR'] = str(workdir)
    command = [
        python,
        str(driver),
        '--input',
        str(input_path),
        '--output',
        str(output_path),
        '--pages',
        json.dumps(list(range(1, pages + 1)), separators=(',', ':')),
        '--tesseract-timeout',
        '180',
        '--jobs',
        str(jobs),
        '--skip-big',
        '250',
        '--confidence-threshold',
        '60',
    ]
    run = run_monitored(
        command,
        env=env,
        cwd=workdir,
        tmp_path=tmp_path,
        timeout_seconds=None,
    )
    stdout = run.pop('stdout')
    envelope = parse_driver_envelope(stdout)
    artifact_bytes = output_path.stat().st_size if output_path.is_file() else 0
    tmpfs_at_end = tmpfs_used_bytes(tmp_path)
    return {
        'pages': pages,
        'jobs': jobs,
        'input': generation,
        'tmpfsAtStartBytes': tmpfs_at_start,
        'tmpfsAtEndBytes': tmpfs_at_end,
        'artifactBytes': artifact_bytes,
        'driver': {
            **run,
            'stdoutBytes': len(stdout),
            'envelope': envelope,
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=('tiers', 'ocr-envelope'), required=True)
    parser.add_argument('--corpus', type=Path, required=True)
    parser.add_argument('--driver', type=Path, default=Path('/measure/ocr-driver/ocr_driver.py'))
    parser.add_argument('--tmp-path', type=Path, default=Path('/tmp'))
    parser.add_argument('--repetitions', type=int, default=2)
    parser.add_argument('--pages', type=int, default=20)
    parser.add_argument('--jobs', type=int, default=2)
    args = parser.parse_args(argv)

    corpus = args.corpus.resolve()
    tmp_path = args.tmp_path.resolve()
    result: dict[str, Any] = {
        'mode': args.mode,
        'measuredAtEpochSeconds': time.time(),
        'environment': environment_facts(tmp_path),
    }
    if args.mode == 'tiers':
        result['tiers'] = measure_corpus(corpus, args.repetitions, tmp_path)
    else:
        result['ocrEnvelope'] = measure_ocr_envelope(
            corpus,
            args.driver,
            args.pages,
            tmp_path,
            jobs=args.jobs,
        )
    print(json.dumps(result, separators=(',', ':')))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
