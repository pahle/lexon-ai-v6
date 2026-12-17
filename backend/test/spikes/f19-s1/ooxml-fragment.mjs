import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';

const XML_PACKAGE = 'http://schemas.microsoft.com/office/2006/xmlPackage';
const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function buildAttributedOoxmlFragment(input) {
  const maximumBytes = input.maximumBytes ?? 65536;
  const documentXml = strFromU8(
    unzipSync(input.bytes)['word/document.xml'] ?? new Uint8Array(),
  );
  assert.ok(documentXml, 'word/document.xml is required');
  const paragraphs =
    documentXml.match(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g) ?? [];
  const revised = paragraphs.filter(
    (paragraph) => paragraph.includes('<w:ins') || paragraph.includes('<w:del'),
  );
  assert.equal(
    revised.length,
    1,
    'spike expects exactly one paragraph carrying native revisions',
  );
  const fragmentBody = revised[0];
  assert.ok(
    fragmentBody.includes(`w:author="${input.author}"`),
    'native revision attribution must be present',
  );
  assert.ok(
    !fragmentBody.includes('TargetMode="External"'),
    'fragments must not carry external relationships',
  );
  const revisionCount =
    (fragmentBody.match(/<w:ins[\s>]/g) ?? []).length +
    (fragmentBody.match(/<w:del[\s>]/g) ?? []).length;
  const ooxml = `<pkg:package xmlns:pkg="${XML_PACKAGE}"><pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="word/document.xml"/></Relationships></pkg:xmlData></pkg:part><pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData><w:document xmlns:w="${WORD_NS}"><w:body>${fragmentBody}<w:sectPr/></w:body></w:document></pkg:xmlData></pkg:part></pkg:package>`;
  const bytes = Buffer.byteLength(ooxml, 'utf8');
  assert.ok(
    bytes <= maximumBytes,
    `flat OPC fragment exceeded the ${maximumBytes} byte budget`,
  );
  return { ooxml, bytes, revisionCount };
}
