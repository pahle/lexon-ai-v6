#!/usr/bin/env python3
"""Stdlib-only LibreOffice conversion sandbox wrapper.

Protocol (F7.1 spec §3.5, reviewer-ruled shape): POST /convert accepts exactly
DOC/DOCX bytes with a required Content-Length capped at the F7 50 MiB file
limit and answers PDF bytes or a small error status; GET /health answers 200.
Concurrency is one conversion at a time by default, configurable with
SANDBOX_MAX_CONCURRENCY but never above two. Excess requests wait only for
SANDBOX_QUEUE_TIMEOUT_MS in process and then receive 503. HTTP/1.0 plus an
explicit Connection: close means there is no keep-alive.

Every conversion receives a fresh, initially empty LibreOffice user profile at
/work/profile-<uuid> and a fresh job directory under /work/job-<uuid>; both are
destroyed after the attempt. soffice runs in its own process group and is
SIGKILLed as a group when the wall-clock conversion timeout expires. A killed
conversion answers 504 with {"status":"timeout"} rather than dropping the
connection.

Timeout invariant: the Document Worker client timeout must be configured
longer than SANDBOX_KILL_TIMEOUT_MS (default 120000 ms). The wrapper therefore
always answers first, and a client abort is never the mechanism that enforces a
conversion timeout. The wrapper itself writes only beneath /work and never
initiates any network connection; its only network use is the listening socket
required by the sandbox-network API.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BODY_BYTES = 50 * 1024 * 1024
WORK = Path('/work')
OLE2_MAGIC = b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'


def integer_environment(
    name: str,
    default: int,
    *,
    minimum: int,
    maximum: int | None = None,
) -> int:
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        value = int(raw, 10)
    except ValueError as error:
        raise RuntimeError(f'{name} must be an integer') from error
    if value < minimum or (maximum is not None and value > maximum):
        if maximum is None:
            raise RuntimeError(f'{name} must be at least {minimum}')
        raise RuntimeError(f'{name} must be between {minimum} and {maximum}')
    return value


PORT = integer_environment('SANDBOX_PORT', 8080, minimum=1, maximum=65535)
MAX_CONCURRENCY = integer_environment(
    'SANDBOX_MAX_CONCURRENCY', 1, minimum=1, maximum=2
)
KILL_TIMEOUT_MS = integer_environment(
    'SANDBOX_KILL_TIMEOUT_MS', 120_000, minimum=1
)
QUEUE_TIMEOUT_MS = integer_environment(
    'SANDBOX_QUEUE_TIMEOUT_MS', 30_000, minimum=0
)
CONVERSION_SLOTS = threading.BoundedSemaphore(MAX_CONCURRENCY)


class ConversionResult:
    def __init__(
        self,
        status: str,
        pdf: bytes | None = None,
    ) -> None:
        self.status = status
        self.pdf = pdf


def input_suffix(body: bytes) -> str:
    if body.startswith(b'PK'):
        return '.docx'
    if body.startswith(OLE2_MAGIC):
        return '.doc'
    # Keep a Word extension even for malformed input: the sandbox must not
    # execute or interpret attacker-controlled content beyond LibreOffice's
    # own converter, and conversion failure is the honest result.
    return '.doc'


def kill_process_group(process: subprocess.Popen[bytes]) -> None:
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        return
    except PermissionError:
        process.kill()


def run_conversion(body: bytes) -> ConversionResult:
    job_id = uuid.uuid4().hex
    job_directory = WORK / f'job-{job_id}'
    profile = WORK / f'profile-{job_id}'
    job_directory.mkdir(mode=0o700)
    profile.mkdir(mode=0o700)
    try:
        input_path = job_directory / f'input{input_suffix(body)}'
        with input_path.open('xb') as output:
            output.write(body)
        command = [
            'soffice',
            '--headless',
            '--nologo',
            '--nofirststartwizard',
            '--nolockcheck',
            '--norestore',
            f'-env:UserInstallation=file://{profile}',
            '--convert-to',
            'pdf',
            '--outdir',
            str(job_directory),
            str(input_path),
        ]
        process = subprocess.Popen(
            command,
            cwd=str(WORK),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
            close_fds=True,
        )
        timed_out = False
        try:
            process.communicate(timeout=KILL_TIMEOUT_MS / 1000)
        except subprocess.TimeoutExpired:
            timed_out = True
            kill_process_group(process)
            try:
                process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                # SIGKILL to a live process group is expected to reap it. If
                # the kernel cannot complete that immediately, the conversion
                # is still reported as timed out rather than blocking the
                # wrapper indefinitely.
                pass
        if timed_out:
            return ConversionResult('timeout')

        output_path = job_directory / 'input.pdf'
        if process.returncode != 0 or not output_path.is_file():
            return ConversionResult('conversion_failed')
        pdf = output_path.read_bytes()
        if not pdf.startswith(b'%PDF-'):
            return ConversionResult('conversion_failed')
        return ConversionResult('converted', pdf)
    finally:
        shutil.rmtree(job_directory, ignore_errors=True)
        shutil.rmtree(profile, ignore_errors=True)


class SandboxHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'
    server_version = 'LexonLibreOfficeSandbox/1.0'

    def log_message(self, format: str, *args: object) -> None:
        # The service has no telemetry and no request logging. Requests carry
        # only bytes, but even metadata-free access logs are unnecessary on a
        # single-tenant internal control plane.
        return

    def send_json(self, status: int, payload: dict[str, object]) -> None:
        body = json.dumps(payload, separators=(',', ':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            return

    def send_pdf(self, pdf: bytes) -> None:
        self.send_response(200)
        self.send_header('Content-Type', 'application/pdf')
        self.send_header('Content-Length', str(len(pdf)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(pdf)
        except (BrokenPipeError, ConnectionResetError):
            return

    def do_GET(self) -> None:
        if self.path != '/health':
            self.send_json(404, {'status': 'not_found'})
            return
        self.send_json(200, {'status': 'ok'})

    def do_POST(self) -> None:
        if self.path != '/convert':
            self.send_json(404, {'status': 'not_found'})
            return
        content_length = self.headers.get('Content-Length')
        if content_length is None:
            self.send_json(411, {'status': 'content_length_required'})
            return
        if not content_length.isdigit():
            self.send_json(400, {'status': 'invalid_content_length'})
            return
        length = int(content_length, 10)
        if length > MAX_BODY_BYTES:
            self.send_json(413, {'status': 'body_too_large'})
            return

        acquired = CONVERSION_SLOTS.acquire(timeout=QUEUE_TIMEOUT_MS / 1000)
        if not acquired:
            self.send_json(503, {'status': 'busy'})
            return
        try:
            body = self.rfile.read(length)
            if len(body) != length:
                self.close_connection = True
                return
            result = run_conversion(body)
        finally:
            CONVERSION_SLOTS.release()

        if result.status == 'converted' and result.pdf is not None:
            self.send_pdf(result.pdf)
        elif result.status == 'timeout':
            self.send_json(504, {'status': 'timeout'})
        else:
            self.send_json(422, {'status': 'conversion_failed'})


class SandboxServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    if not WORK.is_dir():
        raise RuntimeError('/work is not mounted')
    probe = WORK / f'.write-probe-{uuid.uuid4().hex}'
    try:
        probe.write_bytes(b'')
        probe.unlink()
    except OSError as error:
        raise RuntimeError('/work is not writable') from error
    server = SandboxServer(('0.0.0.0', PORT), SandboxHandler)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
