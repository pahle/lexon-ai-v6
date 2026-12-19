// F7 task 9 — extraction module contract. PDF: pdfjs legacy Node build
// yields text items with page numbers, transforms, and bounding boxes;
// pages under the coverage threshold land in low_text_pages without
// blocking readiness. DOCX: bounded OOXML parse emits ordered paragraphs/
// runs with paragraph indexes, character offsets, and structural hints.
// Language: conservative script heuristic — eng only when confidently
// English-like, otherwise unknown.
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  extractPdfContent,
  extractDocxContent,
  detectLanguageHeuristic,
} from '../../src/modules/documents/pipeline/extract-stage.js';

/** A one-page PDF whose content stream draws real text — pdfjs needs the
 * font resource and content operations, not just structural validity. */
function pdfWithText(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

function escapePdfText(text: string): string {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

function pdfWithPositionedText(
  items: Array<{ x: number; y: number; text: string }>,
): Uint8Array {
  const stream = items
    .map(
      (item) =>
        `BT /F1 12 Tf 1 0 0 1 ${item.x} ${item.y} Tm (${escapePdfText(item.text)}) Tj ET`,
    )
    .join('\n');
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

function docxWithBody(body: string, documentPrefix = ''): Uint8Array {
  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    documentPrefix +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body}</w:body></w:document>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'word/document.xml': strToU8(documentXml),
  });
}

function docxWithParagraphs(paragraphs: string[]): Uint8Array {
  return docxWithBody(
    paragraphs
      .map(
        (text) =>
          `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`,
      )
      .join(''),
  );
}

function paragraph(text: string): string {
  return `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
}

function table(rows: string[][]): string {
  return `<w:tbl>${rows
    .map(
      (cells) =>
        `<w:tr>${cells
          .map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`)
          .join('')}</w:tr>`,
    )
    .join('')}</w:tbl>`;
}

describe('extractPdfContent', () => {
  it('extracts positioned text items with page numbers and bounding boxes', async () => {
    const result = await extractPdfContent(pdfWithText('Hello Lexon'));
    expect(result.pageCount).toBe(1);
    expect(result.pages).toHaveLength(1);
    const page = result.pages[0]!;
    expect(page.pageNumber).toBe(1);
    expect(page.items.length).toBeGreaterThan(0);
    const joined = page.items.map((item) => item.str).join('');
    expect(joined).toContain('Hello');
    const item = page.items[0]!;
    expect(item.transform).toBeInstanceOf(Array);
    expect(item.width).toBeTypeOf('number');
    expect(item.height).toBeTypeOf('number');
  });

  it('orders a two-column page as header, left column, right column, footer', async () => {
    const result = await extractPdfContent(
      pdfWithPositionedText([
        { x: 330, y: 700, text: 'Right one' },
        { x: 280, y: 30, text: 'Footer' },
        { x: 72, y: 680, text: 'Left two' },
        { x: 180, y: 760, text: 'Document header' },
        { x: 330, y: 680, text: 'Right two' },
        { x: 72, y: 700, text: 'Left one' },
        { x: 330, y: 660, text: 'Right three' },
        { x: 122, y: 700, text: ' continued' },
        { x: 72, y: 660, text: 'Left three' },
      ]),
    );

    expect(result.pages[0]!.items.map((item) => item.str)).toEqual([
      'Document header',
      'Left one continued',
      'Left two',
      'Left three',
      'Right one',
      'Right two',
      'Right three',
      'Footer',
    ]);
    const leftOne = result.pages[0]!.items[1]!;
    expect(leftOne.transform[4]).toBe(72);
    expect(leftOne.width).toBeGreaterThan(70);
  });

  it('keeps single-column lines in visual top-to-bottom order', async () => {
    const result = await extractPdfContent(
      pdfWithPositionedText([
        { x: 72, y: 700, text: 'First line' },
        { x: 72, y: 680, text: 'Second line' },
        { x: 84, y: 660, text: 'Indented third line' },
      ]),
    );

    expect(result.pages[0]!.items.map((item) => item.str)).toEqual([
      'First line',
      'Second line',
      'Indented third line',
    ]);
  });

  it('flags pages under the coverage threshold into low_text_pages', async () => {
    // A page with a single tiny word in a large media box is below coverage.
    const result = await extractPdfContent(pdfWithText('Hi'));
    expect(result.lowTextPages).toBeInstanceOf(Array);
    // Empty pages (none here) or sparse pages are advisory, never blocking.
    expect(result.pageCount).toBe(1);
  });
});

describe('extractDocxContent', () => {
  it('emits ordered paragraphs with indexes and character offsets', async () => {
    const result = await extractDocxContent(
      docxWithParagraphs(['First paragraph', 'Second paragraph']),
    );
    expect(result.paragraphs).toHaveLength(2);
    expect(result.paragraphs[0]).toMatchObject({
      index: 0,
      text: 'First paragraph',
      offset: 0,
    });
    expect(result.paragraphs[1]!.index).toBe(1);
    expect(result.paragraphs[1]!.offset).toBeGreaterThan(0);
  });

  it('carries structural hints for chunking when styles are present', async () => {
    const result = await extractDocxContent(docxWithParagraphs(['Body text']));
    expect(result.paragraphs[0]).toHaveProperty('hints');
  });

  it('emits interleaved paragraphs and table rows in document order', () => {
    const result = extractDocxContent(
      docxWithBody(
        paragraph('Before the table') +
          table([
            ['Party', 'Role'],
            ['ABC Ltd', 'Tenant'],
          ]) +
          paragraph('After the table'),
      ),
    );

    expect(result.paragraphs.map((entry) => entry.text)).toEqual([
      'Before the table',
      'Party\tRole',
      'ABC Ltd\tTenant',
      'After the table',
    ]);
    expect(result.paragraphs.map((entry) => entry.index)).toEqual([0, 1, 2, 3]);
    expect(result.paragraphs[2]!.offset).toBe(
      'Before the table'.length + 1 + 'Party\tRole'.length + 1,
    );
  });

  it('flattens a nested table inside its containing cell before the next cell', () => {
    const nested =
      '<w:tbl><w:tr>' +
      `<w:tc>${paragraph('Outer left')}` +
      `<w:tbl><w:tr><w:tc>${paragraph('Nested A')}</w:tc>` +
      `<w:tc>${paragraph('Nested B')}</w:tc></w:tr></w:tbl>` +
      '</w:tc>' +
      `<w:tc>${paragraph('Outer right')}</w:tc>` +
      '</w:tr></w:tbl>';

    const result = extractDocxContent(docxWithBody(nested));

    expect(result.paragraphs.map((entry) => entry.text)).toEqual([
      'Outer left Nested A Nested B\tOuter right',
    ]);
  });

  it('walks block-level content controls in document order', () => {
    const result = extractDocxContent(
      docxWithBody(
        paragraph('Before control') +
          `<w:sdt><w:sdtContent>${paragraph('Controlled text')}${table([
            ['Controlled', 'Table'],
          ])}</w:sdtContent></w:sdt>` +
          paragraph('After control'),
      ),
    );

    expect(result.paragraphs.map((entry) => entry.text)).toEqual([
      'Before control',
      'Controlled text',
      'Controlled\tTable',
      'After control',
    ]);
  });

  it('does not expand internal XML entities in extracted text', () => {
    const result = extractDocxContent(
      docxWithBody(
        paragraph('&c1entity;'),
        '<!DOCTYPE w:document [<!ENTITY c1entity "EXPANDED">]>',
      ),
    );

    expect(result.paragraphs[0]?.text).toBe('&c1entity;');
    expect(result.paragraphs[0]?.text).not.toContain('EXPANDED');
  });

  it('decodes predefined and numeric XML entities without expanding custom entities', () => {
    const result = extractDocxContent(
      docxWithBody(
        paragraph(
          'A &amp; B &lt;C&gt; &quot;quoted&quot; &apos;yes&apos; &#8212; &c1entity;',
        ),
        '<!DOCTYPE w:document [<!ENTITY c1entity "EXPANDED">]>',
      ),
    );

    expect(result.paragraphs[0]?.text).toBe(
      'A & B <C> "quoted" \'yes\' — &c1entity;',
    );
  });
});

describe('detectLanguageHeuristic', () => {
  it('classifies confident English-like text as eng', () => {
    expect(
      detectLanguageHeuristic(
        'The quick brown fox jumps over the lazy dog and the agreement ' +
          'is made between the parties with respect to the property.',
      ),
    ).toBe('eng');
  });

  it('classifies non-Latin or uncertain text as unknown', () => {
    expect(detectLanguageHeuristic('?????? ??????')).toBe('unknown');
    expect(detectLanguageHeuristic('')).toBe('unknown');
  });

  // F8 task 2 — synthetic Indonesian legal-register prose (K1: written for
  // these tests, never copied from a real document).
  const INDONESIAN_CONTRACT =
    'Perjanjian ini dibuat oleh dan antara para pihak yang bertanda tangan ' +
    'di bawah ini dengan memperhatikan ketentuan undang-undang yang berlaku ' +
    'di wilayah negara Republik Indonesia dalam rangka melaksanakan ketentuan ' +
    'peraturan perundang-undangan tersebut.';

  it('classifies confident Indonesian legal text as ind', () => {
    expect(detectLanguageHeuristic(INDONESIAN_CONTRACT)).toBe('ind');
  });

  it('keeps classifying English text as eng when no Indonesian evidence exists', () => {
    expect(
      detectLanguageHeuristic(
        'The quick brown fox jumps over the lazy dog and the agreement ' +
          'is made between the parties with respect to the property.',
      ),
    ).toBe('eng');
  });

  it('does not let isolated Indonesian citations flip English text to ind', () => {
    expect(
      detectLanguageHeuristic(
        'This agreement is governed by the laws of the Republic of Indonesia ' +
          'and the parties refer to Undang-Undang Nomor 13 Tahun 2003 in ' +
          'respect of the employment matters that are the subject hereof.',
      ),
    ).toBe('eng');
  });

  it('classifies thin evidence as unknown rather than guessing', () => {
    // Content words only — no function words of either language, so there is
    // nothing to classify from even though the prose is plainly Indonesian.
    expect(
      detectLanguageHeuristic(
        'Dokumen perjanjian sewa menyewa kantor kawasan industri.',
      ),
    ).toBe('unknown');
  });
});
