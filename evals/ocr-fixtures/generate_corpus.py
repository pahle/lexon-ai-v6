#!/usr/bin/env python3
"""Generate the committed F7.1 OCR measurement corpus deterministically.

Run with the hash-pinned OCR Python closure (for example
``/tmp/lexon-ocr-test-venv/bin/python`` or the production document-worker
image's ``/opt/lexon/ocr-venv/bin/python``):

    python evals/ocr-fixtures/generate_corpus.py --output evals/ocr-fixtures

The renderer uses the NotoSans-Regular.ttf file shipped inside the pinned
OCRmyPDF 17.14.2 wheel, so regeneration happens with the exact same font bytes
as the measured toolchain. Generated image bytes and ground-truth hashes are
recorded in corpus-manifest.json; evals/ocr_measure/test_fixture_corpus.py
verifies them.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

A4_WIDTH_MM = 210
A4_HEIGHT_MM = 297
MM_PER_INCH = 25.4

SOURCE_DEFINITIONS = {
    'indonesian-uud1945': {
        'file': 'sources/indonesian-uud1945-excerpt.txt',
        'title': 'Undang-Undang Dasar Negara Republik Indonesia Tahun 1945',
        'url': 'https://jdih.mpr.go.id/common/dokumen/1945uud.pdf',
        'rights': (
            'No copyright subsists in Indonesian statutory text: Undang-Undang '
            'Republik Indonesia Nomor 28 Tahun 2014 tentang Hak Cipta, Pasal 42(b) '
            '(peraturan perundang-undangan).'
        ),
    },
    'english-us-constitution': {
        'file': 'sources/english-us-constitution-excerpt.txt',
        'title': 'The Constitution of the United States: A Transcription',
        'url': 'https://www.archives.gov/founding-docs/constitution-transcript',
        'rights': (
            'United States founding-document transcription published by the US '
            'National Archives; the underlying United States government work is '
            'public domain.'
        ),
    },
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def noto_font_path() -> Path:
    import ocrmypdf

    return Path(ocrmypdf.__file__).parent / 'data' / 'NotoSans-Regular.ttf'


def a4_pixels(dpi: int) -> tuple[int, int]:
    return (
        round(A4_WIDTH_MM / MM_PER_INCH * dpi),
        round(A4_HEIGHT_MM / MM_PER_INCH * dpi),
    )


def source_paragraphs(root: Path, source_id: str) -> list[str]:
    path = root / SOURCE_DEFINITIONS[source_id]['file']
    return [item.strip() for item in path.read_text(encoding='utf-8').split('\n\n') if item.strip()]


def wrap_render_line(
    draw: ImageDraw.ImageDraw,
    line: str,
    font: ImageFont.FreeTypeFont,
    max_width: int,
) -> list[str]:
    words = line.split()
    if not words:
        return ['']
    rows: list[str] = []
    current = words[0]
    for word in words[1:]:
        candidate = f'{current} {word}'
        if draw.textlength(candidate, font=font) <= max_width:
            current = candidate
        else:
            rows.append(current)
            current = word
    rows.append(current)
    return rows


def render_page_text(
    paragraphs: list[str],
    *,
    dpi: int,
    font_path: Path,
    body_scale: float = 1.0,
) -> Image.Image:
    width, height = a4_pixels(dpi)
    image = Image.new('RGB', (width, height), (252, 252, 250))
    draw = ImageDraw.Draw(image)
    body_size = max(18, round(dpi * 12 / 72 * body_scale))
    title_size = max(20, round(dpi * 15 / 72 * body_scale))
    body = ImageFont.truetype(str(font_path), body_size)
    title = ImageFont.truetype(str(font_path), title_size)
    margin_x = round(width * 0.105)
    max_width = width - 2 * margin_x
    y = round(height * 0.075)
    line_height = round(body_size * 1.48)
    paragraph_gap = round(body_size * 0.58)

    for paragraph_index, paragraph in enumerate(paragraphs):
        logical_lines = [line.strip() for line in paragraph.splitlines() if line.strip()]
        is_heading = len(paragraph.split()) <= 8 and len(logical_lines) == 1
        font = title if paragraph_index == 0 or is_heading else body
        for logical_line in logical_lines:
            rows = wrap_render_line(draw, logical_line, font, max_width)
            for row in rows:
                if y > height - round(height * 0.07):
                    raise RuntimeError(
                        f'fixture text does not fit one A4 page at {dpi} DPI'
                    )
                if font is title and draw.textlength(row, font=font) < max_width:
                    x = margin_x + round((max_width - draw.textlength(row, font=font)) / 2)
                else:
                    x = margin_x
                draw.text((x, y), row, fill=(22, 22, 22), font=font)
                y += round(line_height * (1.12 if font is title else 1.0))
        y += paragraph_gap
    return image


def deterministic_noise(size: tuple[int, int], seed: int) -> Image.Image:
    rng = random.Random(seed)
    noise_bytes = rng.randbytes(size[0] * size[1])
    return Image.frombytes('L', size, noise_bytes).convert('RGB')


def add_scan_degradation(
    image: Image.Image,
    *,
    seed: int,
    skew_degrees: float,
) -> Image.Image:
    noise = deterministic_noise(image.size, seed)
    degraded = Image.blend(image, noise, 0.022)
    degraded = degraded.rotate(
        skew_degrees,
        resample=Image.Resampling.BICUBIC,
        expand=False,
        fillcolor=(244, 244, 241),
    )
    degraded = degraded.filter(ImageFilter.GaussianBlur(radius=0.28))
    draw = ImageDraw.Draw(degraded)
    rng = random.Random(seed + 17)
    width, height = degraded.size
    for _ in range(round(width * height / 14500)):
        x = rng.randrange(width)
        y = rng.randrange(height)
        radius = rng.choice((0, 0, 1))
        shade = rng.randrange(35, 115)
        draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=(shade, shade, shade))
    return degraded


def solve_linear_square(matrix: list[list[float]], vector: list[float]) -> list[float]:
    size = len(vector)
    for pivot in range(size):
        best = max(range(pivot, size), key=lambda row: abs(matrix[row][pivot]))
        if abs(matrix[best][pivot]) < 1e-12:
            raise RuntimeError('singular perspective transform')
        if best != pivot:
            matrix[pivot], matrix[best] = matrix[best], matrix[pivot]
            vector[pivot], vector[best] = vector[best], vector[pivot]
        divisor = matrix[pivot][pivot]
        for column in range(pivot, size):
            matrix[pivot][column] /= divisor
        vector[pivot] /= divisor
        for row in range(size):
            if row == pivot:
                continue
            factor = matrix[row][pivot]
            for column in range(pivot, size):
                matrix[row][column] -= factor * matrix[pivot][column]
            vector[row] -= factor * vector[pivot]
    return vector


def perspective_coefficients(
    target_quad: list[tuple[float, float]],
    source_quad: list[tuple[float, float]],
) -> list[float]:
    matrix: list[list[float]] = []
    vector: list[float] = []
    for target, source in zip(target_quad, source_quad, strict=True):
        x, y = target
        sx, sy = source
        matrix.append([x, y, 1, 0, 0, 0, -sx * x, -sx * y])
        vector.append(sx)
        matrix.append([0, 0, 0, x, y, 1, -sy * x, -sy * y])
        vector.append(sy)
    return solve_linear_square(matrix, vector)


def make_phone_photo(
    page: Image.Image,
    *,
    seed: int,
    output_size: tuple[int, int] = (2700, 3600),
) -> Image.Image:
    width, height = output_size
    rng = random.Random(seed)
    background = Image.new('RGB', output_size, (112, 108, 99))
    noise = deterministic_noise(output_size, seed + 101)
    background = Image.blend(background, noise, 0.055)

    # A slightly trapezoidal sheet: the phone is above and to the left of the
    # page, not scanner-aligned. Target order is TL, TR, BR, BL.
    target_quad = [
        (width * 0.105, height * 0.072),
        (width * 0.905, height * 0.025),
        (width * 0.965, height * 0.925),
        (width * 0.035, height * 0.875),
    ]
    resized_page = page.resize((1100, 1556), resample=Image.Resampling.LANCZOS)
    page_width, page_height = resized_page.size
    source_quad = [(0, 0), (page_width, 0), (page_width, page_height), (0, page_height)]
    coeffs = perspective_coefficients(target_quad, source_quad)
    transformed_page = resized_page.transform(
        output_size,
        Image.Transform.PERSPECTIVE,
        coeffs,
        resample=Image.Resampling.BICUBIC,
        fillcolor=(0, 0, 0),
    )
    mask_source = Image.new('L', (1100, 1556), 255)
    mask = mask_source.transform(
        output_size,
        Image.Transform.PERSPECTIVE,
        coeffs,
        resample=Image.Resampling.BICUBIC,
        fillcolor=0,
    )
    shadow = Image.new('RGBA', output_size, (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 115), (24, 34), mask)
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=18))
    background = Image.alpha_composite(background.convert('RGBA'), shadow).convert('RGB')
    background.paste(transformed_page, (0, 0), mask)

    # Mild vignette and camera blur/JPEG compression complete the phone-photo
    # shape. The vignette is intentionally simple and deterministic.
    vignette = Image.new('L', output_size, 0)
    vignette_draw = ImageDraw.Draw(vignette)
    vignette_draw.rounded_rectangle(
        (-width * 0.12, -height * 0.10, width * 1.12, height * 1.10),
        radius=round(width * 0.18),
        fill=255,
    )
    vignette = vignette.filter(ImageFilter.GaussianBlur(radius=95))
    darkened = Image.new('RGB', output_size, (52, 50, 46))
    background = Image.composite(background, darkened, vignette.point(lambda value: 92 + value * 0.64))
    background = background.filter(ImageFilter.GaussianBlur(radius=0.55))

    # A sparse sensor-noise pass is visible in the dark border but restrained
    # enough that the text remains a realistic camera capture.
    noise = deterministic_noise(output_size, seed + 203)
    background = Image.blend(background, noise, 0.018)
    del rng
    return background


def write_text(path: Path, paragraphs: list[str]) -> None:
    path.write_text('\n\n'.join(paragraphs).strip() + '\n', encoding='utf-8')


def build(root: Path) -> dict:
    font_path = noto_font_path()
    if not font_path.is_file():
        raise RuntimeError(f'pinned OCRmyPDF NotoSans font missing: {font_path}')

    ind = source_paragraphs(root, 'indonesian-uud1945')
    eng = source_paragraphs(root, 'english-us-constitution')
    selections = {
        'ind-scan': ind[:14],
        'ind-phone': ind[14:],
        'eng-scan': eng[:10],
    }
    fixtures = []

    def add_fixture(
        *,
        filename: str,
        ground_truth_name: str,
        language: str,
        dpi: int | None,
        style: str,
        image: Image.Image,
        paragraphs: list[str],
        source: str,
        seed: int,
        quality: int,
    ) -> None:
        image_path = root / filename
        ground_truth_path = root / ground_truth_name
        save_kwargs: dict[str, object] = {}
        if dpi is not None:
            save_kwargs['dpi'] = (dpi, dpi)
        image.save(
            image_path,
            format='JPEG',
            quality=quality,
            optimize=True,
            progressive=False,
            **save_kwargs,
        )
        write_text(ground_truth_path, paragraphs)
        fixtures.append(
            {
                'file': filename,
                'sha256': sha256_file(image_path),
                'bytes': image_path.stat().st_size,
                'width': image.size[0],
                'height': image.size[1],
                'language': language,
                'dpi': dpi,
                'style': style,
                'groundTruth': ground_truth_name,
                'groundTruthSha256': sha256_file(ground_truth_path),
                'source': source,
                'seed': seed,
            }
        )

    for language, source_id, paragraphs, skew in [
        ('ind', 'indonesian-uud1945', selections['ind-scan'], 0.72),
        ('eng', 'english-us-constitution', selections['eng-scan'], -0.64),
    ]:
        for dpi in (300, 200):
            page = render_page_text(paragraphs, dpi=dpi, font_path=font_path)
            seed = (11 if language == 'ind' else 23) * 1000 + dpi
            scan = add_scan_degradation(page, seed=seed, skew_degrees=skew if dpi == 300 else -skew)
            add_fixture(
                filename=f'{language}-scan-{dpi}dpi.jpg',
                ground_truth_name=f'{language}-scan-{dpi}dpi.gt.txt',
                language=language,
                dpi=dpi,
                style='scan-skew-noise',
                image=scan,
                paragraphs=paragraphs,
                source=source_id,
                seed=seed,
                quality=91,
            )

    phone_page = render_page_text(
        selections['ind-phone'],
        dpi=180,
        font_path=font_path,
        body_scale=1.18,
    )
    phone = make_phone_photo(phone_page, seed=7701)
    add_fixture(
        filename='ind-phone-photo.jpg',
        ground_truth_name='ind-phone-photo.gt.txt',
        language='ind',
        dpi=None,
        style='phone-photo',
        image=phone,
        paragraphs=selections['ind-phone'],
        source='indonesian-uud1945',
        seed=7701,
        quality=88,
    )

    sources = []
    for source_id, definition in SOURCE_DEFINITIONS.items():
        path = root / definition['file']
        sources.append(
            {
                'id': source_id,
                **definition,
                'sha256': sha256_file(path),
                'bytes': path.stat().st_size,
            }
        )

    return {
        'version': 1,
        'generator': 'evals/ocr-fixtures/generate_corpus.py',
        'font': {
            'file': 'NotoSans-Regular.ttf from ocrmypdf==17.14.2',
            'sha256': sha256_file(font_path),
        },
        'sources': sources,
        'fixtures': fixtures,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parent)
    args = parser.parse_args(argv)
    root = args.output.resolve()
    if not (root / 'sources').is_dir():
        print(f'generate_corpus: missing sources directory under {root}', file=sys.stderr)
        return 1
    manifest = build(root)
    manifest_path = root / 'corpus-manifest.json'
    manifest_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + '\n',
        encoding='utf-8',
    )
    print(f'generated {len(manifest["fixtures"])} OCR fixtures at {root}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
