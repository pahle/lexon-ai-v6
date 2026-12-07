#!/usr/bin/env python3
"""F7.1 task 8 — the strict M7 lossless verdict for one OCR driver run.

Compares source and artifact with pikepdf and emits a JSON verdict naming
every invariant of the spec's lossless definition individually, so a failure
says exactly which guarantee broke. The definition (spec §3.3, must-fix M7):

  * non-selected pages: decoded content-stream bytes and every image XObject's
    bytes identical, in the same order — asserted here at RAW stream bytes too,
    which is strictly stronger;
  * selected pages: image XObjects byte-identical; visible content identical
    (canonically byte-compared operation sequences — pikepdf's unparse is a
    pure function of the operation list, so byte equality of the canonical
    form is exact equality of the visible operations); any prior invisible
    OCR text removed; exactly one new invisible text layer added;
  * page count and every MediaBox identical.

Usage: lossless_check.py <source.pdf> <artifact.pdf> <pages-json> — pages-json
is the JSON array of 1-based selected page numbers. Prints the verdict JSON
on stdout; exit 0 always — the strictness lives in the verdict, not the exit.
"""
import json
import sys

import pikepdf
from pikepdf import Pdf, Name, Stream, parse_content_stream, unparse_content_stream

TEXT_SHOWING = frozenset(pikepdf.Operator(op) for op in ('Tj', 'TJ', "'", '"'))
NEW_LINE_OPS = frozenset(pikepdf.Operator(op) for op in ('Td', 'TD', 'Tm', 'T*', "'", '"'))


def stream_bytes(page):
    contents = page.obj.get(Name.Contents)
    if contents is None:
        return b'', b''
    if isinstance(contents, pikepdf.Array):
        decoded = b''.join(s.read_bytes() for s in contents)
        raw = b''.join(bytes(s.get_raw_stream_buffer()) for s in contents)
        return decoded, raw
    return contents.read_bytes(), bytes(contents.get_raw_stream_buffer())


def image_xobjects(page):
    images = []
    resources = page.obj.get(Name.Resources)
    if resources is None or '/XObject' not in resources:
        return images
    for name, xobj in sorted(resources['/XObject'].items()):
        if isinstance(xobj, Stream) and xobj.get(Name.Subtype) == Name.Image:
            images.append(
                (
                    str(name),
                    xobj.read_bytes(),
                    bytes(xobj.get_raw_stream_buffer()),
                )
            )
    return images


def form_xobject(page, name):
    resources = page.obj.get(Name.Resources)
    if resources is None or '/XObject' not in resources:
        return None
    xobj = resources['/XObject'].get(name)
    if isinstance(xobj, Stream) and xobj.get(Name.Subtype) == Name.Form:
        return xobj
    return None


def ops_of(stream_data):
    pdf = Pdf.new()
    stream = Stream(pdf, stream_data)
    return parse_content_stream(stream)


def collapse_empty_state_pairs(ops):
    """Drop q/Q pairs with nothing between them — semantically null
    graphics-state save/restores. OCRmyPDF strips an invisible layer by
    removing its Do operator and leaves exactly such a residue behind;
    byte-identical visible content must not fail on a null operation pair.
    Iterated to fixpoint for nested cases."""
    result = list(ops)
    while True:
        collapsed = []
        skip = False
        changed = False
        for index, instruction in enumerate(result):
            if skip:
                skip = False
                continue
            if (
                instruction.operator == pikepdf.Operator('q')
                and index + 1 < len(result)
                and result[index + 1].operator == pikepdf.Operator('Q')
            ):
                skip = True
                changed = True
                continue
            collapsed.append(instruction)
        result = collapsed
        if not changed:
            return result


def canonical(ops):
    return unparse_content_stream(collapse_empty_state_pairs(list(ops)))


def text_shown_in_mode3(ops):
    """True if any text-showing operator executes with render mode 3."""
    mode = 0
    for instruction in ops:
        operands, operator = instruction.operands, instruction.operator
        if operator == pikepdf.Operator('Tr'):
            mode = int(operands[0])
        if operator in TEXT_SHOWING and mode == 3:
            return True
    return False


def invisible_forms_in_page(page):
    """Names of form XObjects drawn by the page that show invisible text."""
    contents, _raw = stream_bytes(page)
    found = []
    for instruction in ops_of(contents):
        operands, operator = instruction.operands, instruction.operator
        if operator != pikepdf.Operator('Do') or not operands:
            continue
        xobj = form_xobject(page, operands[0])
        if xobj is None:
            continue
        if text_shown_in_mode3(ops_of(xobj.read_bytes())):
            found.append(str(operands[0]))
    return found


def strip_invisible_layer_dos(ops, invisible_form_names):
    """Drop Do operations that draw invisible-text form XObjects."""
    kept = []
    for instruction in ops:
        operands, operator = instruction.operands, instruction.operator
        if (
            operator == pikepdf.Operator('Do')
            and operands
            and str(operands[0]) in invisible_form_names
        ):
            continue
        kept.append(instruction)
    return kept


def strip_inline_invisible_text(ops):
    """Drop text-showing operations executed in render mode 3 (inline layers)."""
    kept = []
    mode = 0
    for instruction in ops:
        operands, operator = instruction.operands, instruction.operator
        if operator == pikepdf.Operator('Tr'):
            mode = int(operands[0])
        if operator in TEXT_SHOWING and mode == 3:
            continue
        kept.append(instruction)
    return kept


def page_facts(page):
    contents, raw = stream_bytes(page)
    return {
        'decoded': contents,
        'raw': raw,
        'images': image_xobjects(page),
        'ops': ops_of(contents),
        'invisibleForms': invisible_forms_in_page(page),
    }


def compare_images(source_page, artifact_page):
    source_images = image_xobjects(source_page)
    artifact_images = image_xobjects(artifact_page)
    return {
        'countIdentical': len(source_images) == len(artifact_images),
        'decodedIdentical': [x[1] for x in source_images] == [x[1] for x in artifact_images],
        'rawIdentical': [x[2] for x in source_images] == [x[2] for x in artifact_images],
        'orderIdentical': [x[0] for x in source_images] == [x[0] for x in artifact_images],
    }


def main() -> int:
    source_path, artifact_path, pages_json = sys.argv[1], sys.argv[2], sys.argv[3]
    selected = sorted(json.loads(pages_json))
    verdict = {'pages': {}, 'pageCountIdentical': None, 'mediaBoxesIdentical': True}

    with Pdf.open(source_path) as source, Pdf.open(artifact_path) as artifact:
        verdict['pageCountIdentical'] = len(source.pages) == len(artifact.pages)
        if not verdict['pageCountIdentical']:
            print(json.dumps(verdict))
            return 0
        for index in range(len(source.pages)):
            mediabox_same = list(source.pages[index].mediabox) == list(artifact.pages[index].mediabox)
            verdict['mediaBoxesIdentical'] = verdict['mediaBoxesIdentical'] and mediabox_same

        for index in range(len(source.pages)):
            page_no = index + 1
            source_page, artifact_page = source.pages[index], artifact.pages[index]
            images = compare_images(source_page, artifact_page)
            sf = page_facts(source_page)
            af = page_facts(artifact_page)
            if page_no not in selected:
                verdict['pages'][str(page_no)] = {
                    'role': 'non-selected',
                    'contentDecodedIdentical': sf['decoded'] == af['decoded'],
                    'contentRawIdentical': sf['raw'] == af['raw'],
                    'noInvisibleLayerAdded': len(af['invisibleForms']) == len(sf['invisibleForms']),
                    **{f'images{k[0].upper() + k[1:]}': v for k, v in images.items()},
                }
                continue

            # Selected page. Visible content = the operation sequence with any
            # invisible-text layer removed from BOTH sides by the same rule,
            # canonically byte-compared.
            source_visible = strip_inline_invisible_text(
                strip_invisible_layer_dos(sf['ops'], set(sf['invisibleForms']))
            )
            artifact_visible = strip_inline_invisible_text(
                strip_invisible_layer_dos(af['ops'], set(af['invisibleForms']))
            )
            stale_text_shows_inline = text_shown_in_mode3(artifact_visible)
            verdict['pages'][str(page_no)] = {
                'role': 'selected',
                'visibleContentCanonicallyIdentical': canonical(source_visible) == canonical(artifact_visible),
                'priorInvisibleFormCount': len(sf['invisibleForms']),
                'exactlyOneNewInvisibleLayer': len(af['invisibleForms']) == 1,
                'noInlineInvisibleTextOutsideLayer': not stale_text_shows_inline,
                **{f'images{k[0].upper() + k[1:]}': v for k, v in images.items()},
            }

    print(json.dumps(verdict))
    return 0


if __name__ == '__main__':
    sys.exit(main())
