# Realistic 500-page 300-DPI bitonal scan fixture generator for the F7.1
# task-15 50 MiB envelope measurement. Runs inside the production
# document-worker python closure. Pages are dense statutory text rendered
# from the committed public-domain corpus sources, degraded with a realistic
# flatbed-scan recipe (per-page sensor noise, small per-page skew, light
# blur, dust/paper specks), binarized exactly like scanner bitonal mode, and
# assembled losslessly as CCITT Group 4 image streams through img2pdf — the
# canonical real-world scanned-PDF shape.
#
# Usage:
#   python3 generate_bitonal_scan_pdf.py <corpus> <output.pdf> <specks-per-page> <result.json> [page-limit]
import io, json, random, sys, time
from pathlib import Path

sys.path.insert(0, sys.argv[1])
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import importlib.util

spec = importlib.util.spec_from_file_location('gen', str(Path(sys.argv[1]) / 'generate_corpus.py'))
gen = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gen)

corpus = Path(sys.argv[1])
output = Path(sys.argv[2])
specks_per_page = int(sys.argv[3])
result_path = Path(sys.argv[4])
page_limit = int(sys.argv[5]) if len(sys.argv) > 5 else 500

started = time.monotonic()
font_path = gen.noto_font_path()
ind = gen.source_paragraphs(corpus, 'indonesian-uud1945')
eng = gen.source_paragraphs(corpus, 'english-us-constitution')
paragraphs = ind + eng

def noise_image(size, seed):
    rng = random.Random(seed)
    return Image.frombytes('L', size, rng.randbytes(size[0] * size[1])).convert('RGB')

def degrade(image, seed, skew, specks):
    out = Image.blend(image, noise_image(image.size, seed), 0.008)
    out = out.rotate(skew, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=(244, 244, 241))
    out = out.filter(ImageFilter.GaussianBlur(radius=0.4))
    draw = ImageDraw.Draw(out)
    rng = random.Random(seed + 17)
    width, height = out.size
    for _ in range(specks):
        x = rng.randrange(width); y = rng.randrange(height)
        radius = rng.choice((0, 0, 1))
        shade = rng.randrange(35, 115)
        draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=(shade, shade, shade))
    return out

# Eight rotating text layouts from the two public-domain sources; per-page
# noise/skew/specks make every scan page unique even when the layout repeats.
variants = []
span = min(11, len(paragraphs))
for variant in range(8):
    offset = (variant * 5) % len(paragraphs)
    window = [paragraphs[(offset + i) % len(paragraphs)] for i in range(span)]
    variants.append(gen.render_page_text(window, dpi=300, font_path=font_path))

draw_font = ImageFont.truetype(str(font_path), max(18, round(300 * 9 / 72)))
base_seed = 770000
tiff_pages = []
image_sizes = []
width_pt = 595.28
height_pt = 841.89
for page_number in range(1, page_limit + 1):
    rng = random.Random(base_seed + page_number)
    skew = rng.uniform(0.15, 0.45) * rng.choice((1, -1))
    specks = round(specks_per_page * rng.uniform(0.9, 1.1))
    gray = degrade(variants[(page_number - 1) % len(variants)].copy(), base_seed + page_number, skew, specks)
    draw = ImageDraw.Draw(gray)
    marker = f'PERFORMANCE PAGE {page_number:04d}'
    draw.text(
        (round(gray.size[0] * 0.105), gray.size[1] - round(gray.size[1] * 0.045)),
        marker, fill=(20, 20, 20), font=draw_font,
    )
    # Scanner bitonal mode: fixed-threshold binarization of the grayscale scan.
    bw = gray.convert('L').point(lambda px: 255 if px >= 190 else 0, mode='1')
    encoded = io.BytesIO()
    bw.save(encoded, format='TIFF', compression='group4', dpi=(300, 300))
    tiff = encoded.getvalue()
    image_sizes.append(len(tiff))
    tiff_pages.append(tiff)
    if page_number % 100 == 0:
        print(f'page {page_number} done, mean {sum(image_sizes)/len(image_sizes):.0f}', flush=True)

import img2pdf
output.parent.mkdir(parents=True, exist_ok=True)
pdf_bytes = img2pdf.convert(tiff_pages, dpi=300)
# A4 page frame: img2pdf dpi=300 already yields 595.28x841.89pt for 2480x3508.
output.write_bytes(pdf_bytes)
del pdf_bytes, tiff_pages

import hashlib
sha = hashlib.sha256()
with open(output, 'rb') as handle:
    for chunk in iter(lambda: handle.read(1 << 20), b''):
        sha.update(chunk)
import pikepdf
filters = set()
with pikepdf.open(output) as check:
    actual_pages = len(check.pages)
    first = list(check.pages[0].Resources.XObject.values())[0]
    filters.add(str(first.get('/Filter', 'none')))
result = {
    'pagesRequested': page_limit,
    'pagesActual': actual_pages,
    'dpi': 300,
    'bytes': output.stat().st_size,
    'sha256': sha.hexdigest(),
    'bytesPerPageMean': sum(image_sizes) / len(image_sizes),
    'bytesPerPageMin': min(image_sizes),
    'bytesPerPageMax': max(image_sizes),
    'imageFilter': sorted(filters),
    'specksPerPageNominal': specks_per_page,
    'generationSeconds': time.monotonic() - started,
    'generationShape': (
        'programmatic A4 bitonal scan pages rendered from the public-domain UUD 1945 '
        'and US Constitution excerpts; 8 rotating text variants; per-page sensor noise, '
        'skew, Gaussian blur, dust/paper specks; scanner-style threshold binarization; '
        'CCITT Group 4 image streams assembled losslessly with img2pdf'
    ),
}
result_path.write_text(json.dumps(result), encoding='utf-8')
print(json.dumps(result))
