#!/usr/bin/env python3
"""F7.1 task 8 — execution-time fixture factory for the OCR driver tests.

Builds the lossless-proof fixture PDF entirely at execution time with the
hash-pinned toolchain (fpdf2, Pillow, pikepdf, cryptography — every one inside
the committed requirements closure):

  page 1: pure digital text (never selected)
  page 2: scanned image only
  page 3: scanned image carrying a few real visible characters (a page-number
          stamp) — the decision-6 few-characters case
  page 4: scanned image plus a pre-existing invisible OCR layer carried in a
          form XObject, exactly the structure a prior OCRmyPDF run produces
  page 5: pure digital text (never selected)

Also builds a genuinely self-signed PDF (real adbe.pkcs7.detached CMS over
correct byte ranges, verified offline) for the --invalidate-digital-signatures
proof. The signing structure mirrors signing tools that register the signature
field as a page annotation while the catalog AcroForm carries SigFlags only;
a Fields-registered variant can be emitted for the form-refusal control.

Usage: fixture_factory.py <output-dir>
Writes fixture.pdf, signed.pdf and fixture-facts.json into the directory.
"""
import io
import json
import random
import re
import sys
import datetime
from pathlib import Path

import pikepdf
from pikepdf import Pdf, Name, Dictionary, Array, String
from fpdf import FPDF
from fpdf.enums import TextMode
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs7

PAGE_W, PAGE_H = 432, 576  # 6in x 8in
SCAN_LINES = {
    'plain': ['REPUBLIK INDONESIA', 'the quick brown fox', 'jumps over lazy dogs'],
    'stamped': ['UNDANG-UNDANG REPUBLIK', 'nomor satu tahun ini', 'tentang pokok bahasan'],
    'preocr': ['lorem ipsum dolor', 'sit amet consectetur'],
}
# F7.1 task 9 — the confidence fixture's noisy scan. Tesseract 5.x is robust
# to clean-rendered text under every single stressor measured (blur, skew,
# low contrast, jpeg artifacts, downscaling, italic shear all still read at
# 88-96 weighted confidence on host tesseract 5.5.5 AND ubuntu-24.04 5.3.4),
# and heavy random erosion/noise is bimodal — words either survive confident
# or vanish outright. The stable low-confidence band comes from content the
# recognizer is intrinsically uncertain about: long mixed confusable-glyph
# tokens (l/1/I, 0/O, 5/S, 2/z/Z) embedded with a few real words, degraded by
# blur and salt noise — a toner-starved scan of hard alphanumeric print.
# Measured through the real driver pipeline: weighted mean 46 on the host,
# 39 reading the same pixels with ubuntu-24.04 tesseract 5.3.4 — comfortably
# below the default threshold 60 on both platforms, with a dozen surviving
# words so the blank boundary is never triggered.
NOISY_SCAN_LINES = [
    'l1I0O5S8zZ2lI0O5S8zZ REPUBLIK',
    '0O1Il5S8zZ20O1Il5S8 the fox',
    'Il10O5S8zZ2lI0O5S8zZ2 lazy',
]
# F7.1 task 9 — the chunk fixture: page 1 is digital Indonesian prose (the
# language heuristic stays 'unknown' — none of its words are English function
# words) and pages 2-3 are clear English scans, so OCR both gains positioned
# text and flips the re-detected version language to 'eng'.
CHUNKS_TEXT_LINES = [
    'Ketentuan umum undang undang dasar negara republik',
    'pasal dan ayat berikut menjelaskan pokok bahasan',
    'dengan hormat menyampaikan hal kepada rakyat',
]
STAMP_TEXT = '42'
STALE_TEXT = 'STALEOCRLAYER garbage text'
CMS_LEN = 8192


def noto_font_path() -> str:
    import ocrmypdf

    return str(Path(ocrmypdf.__file__).parent / 'data' / 'NotoSans-Regular.ttf')


def scan_image(lines, size=(900, 1200)):
    image = Image.new('RGB', size, 'white')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(noto_font_path(), 48)
    y = 100
    for line in lines:
        draw.text((60, y), line, fill='black', font=font)
        y += 80
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def build_fixture(path: Path) -> None:
    pdf = FPDF(unit='pt', format=(PAGE_W, PAGE_H))
    pdf.set_font('helvetica', size=14)

    pdf.add_page()  # page 1 — pure digital text
    pdf.text(40, 60, 'This page is pure digital text.')
    pdf.text(40, 90, 'It must never be touched by OCR.')

    pdf.add_page()  # page 2 — scanned image only
    pdf.image(io.BytesIO(scan_image(SCAN_LINES['plain'])), x=0, y=0, w=PAGE_W, h=PAGE_H)

    pdf.add_page()  # page 3 — scanned image + few visible characters
    pdf.image(io.BytesIO(scan_image(SCAN_LINES['stamped'])), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.set_font('helvetica', size=10)
    pdf.text(360, 560, STAMP_TEXT)

    pdf.add_page()  # page 4 — scanned image + pre-existing invisible OCR layer
    pdf.image(io.BytesIO(scan_image(SCAN_LINES['preocr'])), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.set_font('helvetica', size=12)

    pdf.add_page()  # page 5 — pure digital text
    pdf.set_font('helvetica', size=14)
    pdf.text(40, 60, 'Another pure digital text page.')

    pdf.output(str(path))

    # The page-4 invisible layer is added with pikepdf as a form XObject — the
    # exact structure OCRmyPDF itself grafts — so the redo strip path is the
    # production one. fpdf2's own text mode writes invisible text inline, which
    # real OCR output never does.
    with Pdf.open(path, allow_overwriting_input=True) as document:
        page = document.pages[3].obj
        resources = page[Name.Resources]
        if '/XObject' not in resources:
            resources[Name.XObject] = Dictionary()
        xobjects = resources['/XObject']
        layer_content = (
            b'BT\n3 Tr\n60 476 Td\n/F1 12 Tf\n(' + STALE_TEXT.encode('latin1') + b') Tj\nET\n'
        )
        layer = document.make_stream(layer_content)
        layer.Type = Name.XObject
        layer.Subtype = Name.Form
        layer.FormType = 1
        layer.BBox = Array([0, 0, PAGE_W, PAGE_H])
        layer.Resources = Dictionary(Font=document.pages[0].obj[Name.Resources]['/Font'])
        xobjects[Name('/StaleOcr0')] = layer
        # append the Do to the page content stream
        contents = page[Name.Contents]
        original = contents.read_bytes()
        page[Name.Contents] = document.make_stream(original + b'\nq\n/StaleOcr0 Do\nQ\n')
        document.save(path)


def selfsigned_cert():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Lexon Fixture Signer')])
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=1))
        .not_valid_after(datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=3650))
        .sign(key, hashes.SHA256())
    )
    return key, cert


def sign_pdf_file(src: Path, out: Path, key, cert, register_field: bool) -> None:
    """Genuinely self-sign src into out (adbe.pkcs7.detached).

    Byte-range digit widths are fixed, so positions are final after the first
    save: digits are patched first, the region signed, and only then is the
    contents hex patched — the hex is outside the signed region, so the
    signature stays valid. register_field controls whether the signature field
    is listed in AcroForm.Fields (standards-compliant, redo-refused) or only
    carried as a page annotation with SigFlags set (wild variant, redo-path).
    """
    pdf = Pdf.open(src)
    wide = 9999999999
    sig_dict = pdf.make_indirect(
        Dictionary(
            Type=Name.Sig,
            Filter=Name('/Adobe.PPKLite'),
            SubFilter=Name('/adbe.pkcs7.detached'),
            Name=String('Lexon Fixture Signer'),
            Reason=String('fixture'),
            M=String('D:20261206000000Z'),
            ByteRange=Array([wide, wide, wide, wide]),
            Contents=String(bytes(CMS_LEN)),
        )
    )
    page = pdf.pages[0].obj
    field = pdf.make_indirect(
        Dictionary(
            FT=Name.Sig,
            T=String('fixture-signature'),
            Type=Name.Annot,
            Subtype=Name.Widget,
            Rect=Array([0, 0, 0, 0]),
            F=4,
            P=page,
            V=sig_dict,
        )
    )
    annots = page.get(Name.Annots)
    if annots is None:
        page[Name.Annots] = Array([field])
    else:
        annots.append(field)
    if register_field:
        pdf.Root[Name.AcroForm] = Dictionary(Fields=Array([field]), SigFlags=3)
    else:
        pdf.Root[Name.AcroForm] = Dictionary(SigFlags=3)
    pdf.save(out)
    pdf.close()

    data = bytearray(out.read_bytes())
    hex_width = CMS_LEN * 2
    match = re.search(rb'/Contents\s*<([0-9a-fA-F]{%d})>' % hex_width, bytes(data))
    if not match:
        raise AssertionError('hex placeholder not found')
    hex_start, hex_end = match.start(1), match.end(1)
    br = [0, hex_start, hex_end, len(data) - hex_end]

    reservation = rb'9999999999 9999999999 9999999999 9999999999'
    at = bytes(data).find(reservation)
    if at < 0:
        raise AssertionError('byte-range reservation not found')
    replacement = ' '.join(f'{value:010d}' for value in br).encode('ascii')
    data[at : at + len(reservation)] = replacement

    signed_region = bytes(data[0:hex_start]) + bytes(data[hex_end:])
    cms = (
        pkcs7.PKCS7SignatureBuilder()
        .set_data(signed_region)
        .add_signer(cert, key, hashes.SHA256())
        .sign(
            serialization.Encoding.DER,
            [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary],
        )
    )
    if len(cms) > CMS_LEN:
        raise AssertionError('cms exceeds reservation')
    data[hex_start:hex_end] = cms.hex().encode('ascii').ljust(hex_width, b'0')
    out.write_bytes(bytes(data))


def noisy_scan_image(lines, size=(900, 1200), seed=42):
    """The degraded low-quality scan: confusable-glyph-dominated lines under
    gaussian blur and salt noise. Deterministic per seed — the classification
    margin is measured, not assumed (see NOISY_SCAN_LINES above)."""
    random.seed(seed)
    image = Image.new('RGB', size, 'white')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(noto_font_path(), 44)
    y = 100
    for line in lines:
        draw.text((30, y), line, fill=(70, 70, 70), font=font)
        y += 80
    image = image.filter(ImageFilter.GaussianBlur(1.8))
    pixels = image.load()
    width, height = size
    for _ in range(30000):
        x = random.randrange(width)
        noise_y = random.randrange(height)
        value = random.randrange(256)
        pixels[x, noise_y] = (value, value, value)
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def blank_scan_image(size=(900, 1200)):
    """A pure-white scanned page — the blank-back/separator-sheet case."""
    image = Image.new('RGB', size, 'white')
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def build_confidence_fixture(path: Path) -> None:
    """Task 9 (M2): page 1 blank scan, page 2 clear scan, page 3 noisy scan —
    the blank/text/low_confidence classification triangle in one document."""
    pdf = FPDF(unit='pt', format=(PAGE_W, PAGE_H))
    pdf.add_page()  # page 1 — blank scan
    pdf.image(io.BytesIO(blank_scan_image()), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.add_page()  # page 2 — clear scan
    pdf.image(io.BytesIO(scan_image(SCAN_LINES['plain'])), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.add_page()  # page 3 — noisy low-quality scan
    pdf.image(io.BytesIO(noisy_scan_image(NOISY_SCAN_LINES)), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.output(str(path))


def build_chunks_fixture(path: Path) -> None:
    """Task 9: page 1 digital Indonesian prose (extracted and chunked by the
    pipeline, language 'unknown'); pages 2-3 clear English scans (low-text,
    OCR'd, re-detecting the version language 'eng')."""
    pdf = FPDF(unit='pt', format=(PAGE_W, PAGE_H))
    pdf.set_font('helvetica', size=14)
    pdf.add_page()  # page 1 — digital Indonesian prose
    y = 60
    for line in CHUNKS_TEXT_LINES:
        pdf.text(40, y, line)
        y += 30
    # The scan lines keep the Indonesian header words other assertions rely
    # on and add English prose dense in function words: the language heuristic
    # needs at least two common-English hits, and three short headline lines
    # cannot carry them. Real scans are dense prose; the fixture mirrors that.
    chunks_scan_lines = (
        [
            'REPUBLIK INDONESIA',
            'the agreement is made',
            'and the parties agree',
            'to the terms of the',
            'contract as of this date',
        ],
        [
            'UNDANG-UNDANG REPUBLIK',
            'nomor satu tahun ini',
            'the parties have read',
            'and agree to all of',
            'the provisions herein',
        ],
    )
    for lines in chunks_scan_lines:
        pdf.add_page()  # pages 2-3 — clear English scans
        pdf.image(io.BytesIO(scan_image(lines)), x=0, y=0, w=PAGE_W, h=PAGE_H)
    pdf.output(str(path))


def main() -> int:
    outdir = Path(sys.argv[1])
    outdir.mkdir(parents=True, exist_ok=True)
    fixture = outdir / 'fixture.pdf'
    build_fixture(fixture)
    build_confidence_fixture(outdir / 'confidence.pdf')
    build_chunks_fixture(outdir / 'chunks.pdf')

    key, cert = selfsigned_cert()
    signed_base = outdir / 'signed-base.pdf'
    base = FPDF(unit='pt', format=(PAGE_W, PAGE_H))
    base.set_font('helvetica', size=14)
    base.add_page()
    base.image(io.BytesIO(scan_image(SCAN_LINES['plain'])), x=0, y=0, w=PAGE_W, h=PAGE_H)
    base.output(str(signed_base))
    sign_pdf_file(signed_base, outdir / 'signed.pdf', key, cert, register_field=False)
    sign_pdf_file(signed_base, outdir / 'signed-registered.pdf', key, cert, register_field=True)

    facts = {
        'scanLines': SCAN_LINES,
        'stampText': STAMP_TEXT,
        'staleText': STALE_TEXT,
        'pageSize': [PAGE_W, PAGE_H],
        'selectedPages': [2, 3, 4],
        'confidencePages': {'blank': 1, 'clear': 2, 'noisy': 3},
        'noisyScanLines': NOISY_SCAN_LINES,
        'chunksTextLines': CHUNKS_TEXT_LINES,
        'chunksScanPages': [2, 3],
    }
    (outdir / 'fixture-facts.json').write_text(json.dumps(facts, indent=2))
    print('fixtures built')
    return 0


if __name__ == '__main__':
    sys.exit(main())
