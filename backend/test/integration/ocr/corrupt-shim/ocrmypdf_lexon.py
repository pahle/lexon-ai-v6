"""F7.1 task 9 — test-only shadow-plugin shim. When PYTHONPATH prepends this
directory, `--plugin ocrmypdf_lexon` resolves here instead of the production
plugin. The shim delegates everything to the real engine (loaded by explicit
path so the module name collision is harmless) and then rewrites the shadowed
hOCR of the page named by LEXON_TEST_CORRUPT_HOCR_PAGE with truncated garbage
— the deterministic malformed-content case of the M3 boundary: a missing
shadow fails the job, malformed content downgrades only that page."""
import importlib.util
import os
from pathlib import Path

from ocrmypdf import hookimpl

spec = importlib.util.spec_from_file_location(
    'ocrmypdf_lexon_real', os.environ['LEXON_REAL_PLUGIN_PATH']
)
real = importlib.util.module_from_spec(spec)
spec.loader.exec_module(real)


class CorruptingEngine(real.LexonTesseractOcrEngine):
    @staticmethod
    def generate_hocr(input_file, output_hocr, output_text, options):
        real.TesseractOcrEngine.generate_hocr(
            input_file=input_file,
            output_hocr=output_hocr,
            output_text=output_text,
            options=options,
        )
        source = Path(output_hocr)
        shadow = (
            Path(os.environ[real.SHADOW_DIR_ENV]) / source.name
        )
        real._copy_hocr_verified(source, shadow)
        target = os.environ.get('LEXON_TEST_CORRUPT_HOCR_PAGE', '')
        try:
            page_no = int(source.name.split('_', 1)[0])
        except ValueError:
            page_no = -1
        if target and page_no == int(target):
            original = shadow.read_bytes()
            shadow.write_bytes(original[: len(original) // 2])


@hookimpl
def get_ocr_engine(options):
    if options is not None:
        ocr_engine = getattr(options, 'ocr_engine', 'auto')
        if ocr_engine not in ('auto', 'tesseract'):
            return None
    return CorruptingEngine()
