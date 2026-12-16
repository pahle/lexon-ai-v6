import { strToU8, zipSync } from 'fflate';

const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

export function makeEditorFixtureDocx(
  text: string | readonly string[] = 'Payment is due within 7 days.',
): Uint8Array {
  const xml = (value: string) => strToU8(value);
  return zipSync({
    '[Content_Types].xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': xml(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${(Array.isArray(
        text,
      )
        ? text
        : [text]
      )
        .map(
          (paragraph) =>
            `<w:p><w:r><w:t>${escapeXml(paragraph)}</w:t></w:r></w:p>`,
        )
        .join('')}<w:sectPr/></w:body></w:document>`,
    ),
  });
}

/** Rich visual fixture for the approved r30 editor captures. Unlike the
 * minimal integration fixture above, this DOCX carries direct paragraph/run
 * formatting so the real browser editor exercises styled legal-document
 * layout instead of an artificial single-format plaintext file. */
export function makeEditorPrototypeVisualDocx(
  options: { readonly redlines?: boolean } = {},
): Uint8Array {
  const xml = (value: string) => strToU8(value);
  const run = (text: string, bold = false, size = 24) =>
    `<w:r><w:rPr><w:rFonts w:ascii="Lexon Bonum" w:hAnsi="Lexon Bonum"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  const revisionRun = (text: string, kind: 'insert' | 'delete', id: number) => {
    const tag = kind === 'insert' ? 'w:ins' : 'w:del';
    const textTag = kind === 'insert' ? 'w:t' : 'w:delText';
    return `<${tag} w:id="${id}" w:author="Lexon AI (on behalf of Andi Wijaya)" w:date="2026-11-20T08:34:00.000Z"><w:r><w:rPr><w:rFonts w:ascii="Lexon Bonum" w:hAnsi="Lexon Bonum"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><${textTag} xml:space="preserve">${escapeXml(text)}</${textTag}></w:r></${tag}>`;
  };
  const paragraph = (
    parts: readonly (readonly [text: string, bold?: boolean])[],
    options: { center?: boolean; after?: number } = {},
  ) =>
    `<w:p><w:pPr><w:spacing w:after="${options.after ?? 360}" w:line="398" w:lineRule="auto"/>${options.center ? '<w:jc w:val="center"/>' : '<w:jc w:val="both"/>'}</w:pPr>${parts
      .map(([text, bold]) => run(text, bold === true))
      .join('')}</w:p>`;
  const title = paragraph([['PERJANJIAN JUAL BELI TANAH', true]], {
    center: true,
    after: 600,
  });
  const body = [
    paragraph([
      [
        'Para pihak yang bertandatangan di bawah ini sepakat mengadakan perjanjian jual beli tanah dengan ketentuan sebagai berikut.',
      ],
    ]),
    paragraph([
      ['Pasal 1', true],
      [
        ' — Objek perjanjian adalah sebidang tanah berikut sertifikat hak milik yang tercatat atas nama penjual.',
      ],
    ]),
    options.redlines
      ? `<w:p><w:pPr><w:spacing w:after="360" w:line="398" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr>${run('Pasal 2', true)}${run(' — Harga jual disepakati para pihak dan dibayarkan dalam dua termin sesuai jadwal pada ')}${revisionRun('lampiran perjanjian ini', 'delete', 41)}${revisionRun('Lampiran A', 'insert', 42)}</w:p>`
      : paragraph([
          ['Pasal 2', true],
          [
            ' — Harga jual disepakati para pihak dan dibayarkan dalam dua termin sesuai jadwal pada lampiran perjanjian ini.',
          ],
        ]),
    options.redlines
      ? `<w:p><w:pPr><w:spacing w:after="360" w:line="398" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr>${run('Pasal 3', true)}${run(' — Penjual ')}${revisionRun('dengan ini menjamin', 'delete', 43)}${revisionRun('menjamin dengan itikad baik', 'insert', 44)}${run(' bahwa objek perjanjian bebas dari sengketa, sitaan, dan beban hak tanggungan.')}</w:p>`
      : paragraph([
          ['Pasal 3', true],
          [
            ' — Penjual menjamin dengan itikad baik bahwa objek perjanjian bebas dari sengketa, sitaan, dan beban hak tanggungan.',
          ],
        ]),
    paragraph([
      ['Pasal 4', true],
      [
        ' — Segala perselisihan yang timbul dari perjanjian ini diselesaikan terlebih dahulu secara musyawarah.',
      ],
    ]),
    paragraph([
      ['Pasal 5', true],
      [
        ' — Perjanjian ini dibuat dalam bahasa Indonesia dan ditafsirkan berdasarkan hukum Republik Indonesia.',
      ],
    ]),
  ].join('');
  return zipSync({
    '[Content_Types].xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': xml(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${title}${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
    ),
  });
}

export function makeEditorFormatRevisionFixtureDocx(): Uint8Array {
  const xml = (value: string) => strToU8(value);
  return zipSync({
    '[Content_Types].xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/><w:rPrChange w:id="41" w:author="Integration User" w:date="2026-01-02T03:04:05Z"><w:rPr/></w:rPrChange></w:rPr><w:t>Payment is due within 7 days.</w:t></w:r></w:p><w:sectPr/></w:body></w:document>',
    ),
  });
}

export function makeEditorMoveRevisionFixtureDocx(): Uint8Array {
  const xml = (value: string) => strToU8(value);
  return zipSync({
    '[Content_Types].xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': xml(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:moveFromRangeStart w:id="1" w:name="move1"/><w:moveFrom w:id="42" w:author="Integration User" w:date="2026-01-02T03:04:05Z"><w:r><w:delText>Payment is due within 7 days.</w:delText></w:r></w:moveFrom><w:moveFromRangeEnd w:id="1"/></w:p><w:p><w:moveToRangeStart w:id="2" w:name="move1"/><w:moveTo w:id="43" w:author="Integration User" w:date="2026-01-02T03:04:05Z"><w:r><w:t>Payment is due within 7 days.</w:t></w:r></w:moveTo><w:moveToRangeEnd w:id="2"/></w:p><w:sectPr/></w:body></w:document>',
    ),
  });
}
