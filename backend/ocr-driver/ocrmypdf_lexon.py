"""Lexon's fail-closed hOCR-shadowing Tesseract engine for OCRmyPDF v17.

OCRmyPDF's Tesseract engine already writes one hOCR file per OCR'd page in its
single OCR pass. This plugin subclasses that engine, leaves recognition itself
untouched, and atomically shadows each produced hOCR into the directory named
by ``LEXON_HOCR_SHADOW_DIR``. The copied bytes are SHA-256-verified: a missing
source, an absent/invalid shadow directory, or a copy mismatch raises
``HocrShadowError`` instead of letting the OCR job continue without confidence
evidence (spec must-fix M3).
"""

from __future__ import annotations

import hashlib
import os
import shutil
from pathlib import Path

from ocrmypdf import hookimpl
from ocrmypdf.builtin_plugins.tesseract_ocr import TesseractOcrEngine

SHADOW_DIR_ENV = 'LEXON_HOCR_SHADOW_DIR'


class HocrShadowError(RuntimeError):
    """The hOCR shadow copy contract could not be verified."""


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _shadow_directory() -> Path:
    configured = os.environ.get(SHADOW_DIR_ENV)
    if not configured:
        raise HocrShadowError(
            f'hOCR shadow directory is not configured: {SHADOW_DIR_ENV} is required'
        )
    directory = Path(configured)
    if not directory.is_dir():
        raise HocrShadowError(
            f'hOCR shadow directory is missing or not a directory: {SHADOW_DIR_ENV}'
        )
    return directory


def _copy_hocr_verified(source: Path, destination: Path) -> None:
    temporary = destination.with_name(
        f'.{destination.name}.{os.getpid()}.tmp'
    )
    try:
        shutil.copyfile(source, temporary)
        source_digest = _sha256(source)
        temporary_digest = _sha256(temporary)
        if temporary_digest != source_digest:
            raise HocrShadowError(
                'hOCR shadow copy verification failed: sha256 mismatch before rename'
            )
        os.replace(temporary, destination)
        temporary = None
        if _sha256(destination) != source_digest:
            raise HocrShadowError(
                'hOCR shadow copy verification failed: sha256 mismatch after rename'
            )
    except HocrShadowError:
        raise
    except OSError as exc:
        raise HocrShadowError(f'hOCR shadow copy failed: {exc}') from exc
    finally:
        if temporary is not None:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass


class LexonTesseractOcrEngine(TesseractOcrEngine):
    """Tesseract engine that shadows generated hOCR without OCRing twice."""

    @staticmethod
    def generate_hocr(input_file, output_hocr, output_text, options):
        shadow_directory = _shadow_directory()
        TesseractOcrEngine.generate_hocr(
            input_file=input_file,
            output_hocr=output_hocr,
            output_text=output_text,
            options=options,
        )
        source = Path(output_hocr)
        if not source.is_file():
            raise HocrShadowError(
                'hOCR shadow source missing after Tesseract generate_hocr'
            )
        if source.stat().st_size == 0:
            raise HocrShadowError(
                'hOCR shadow source is empty after Tesseract generate_hocr'
            )
        _copy_hocr_verified(source, shadow_directory / source.name)


@hookimpl
def get_ocr_engine(options):
    """Return the shadowing engine when Tesseract is selected or defaulted."""
    if options is not None:
        ocr_engine = getattr(options, 'ocr_engine', 'auto')
        if ocr_engine not in ('auto', 'tesseract'):
            return None
    return LexonTesseractOcrEngine()
