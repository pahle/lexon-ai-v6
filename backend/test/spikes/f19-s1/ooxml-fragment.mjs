import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { XMLValidator } from 'fast-xml-parser';

function assertWellFormedFragment(ooxml) {
  const validation = XMLValidator.validate(ooxml);
  assert.ok(
    validation === true,
    `fragment must be well-formed XML: ${validation?.err?.msg ?? 'unknown'}`,
  );
  const declared = new Set(
    [...ooxml.matchAll(/xmlns:([A-Za-z0-9]+)="[^"]*"/g)].map((m) => m[1]),
  );
  const used = new Set();
  for (const match of ooxml.matchAll(/<\/?([A-Za-z0-9]+):[A-Za-z]/g))
    used.add(match[1]);
  for (const match of ooxml.matchAll(/\s([A-Za-z0-9]+):[A-Za-z0-9]+="/g))
    used.add(match[1]);
  used.delete('xml');
  used.delete('xmlns');
  const undeclared = [...used].filter((prefix) => !declared.has(prefix));
  assert.deepEqual(
    undeclared,
    [],
    `fragment uses undeclared namespace prefixes: ${undeclared.join(',')}`,
  );
}

const XML_PACKAGE = 'http://schemas.microsoft.com/office/2006/xmlPackage';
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
  const sourceOpenTag =
    documentXml.match(/<w:document(?:\s[^>]*)?>/)?.[0] ?? '';
  const namespaceDeclarations = [
    ...sourceOpenTag.matchAll(/xmlns(?::[A-Za-z0-9]+)?="[^"]*"/g),
  ].map((match) => match[0]);
  assert.ok(
    namespaceDeclarations.some((declaration) =>
      declaration.startsWith('xmlns:w='),
    ),
    'source document must declare the WordprocessingML namespace',
  );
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
  const ooxml = `<pkg:package xmlns:pkg="${XML_PACKAGE}"><pkg:part pkg:name="/_rels/.rels" pkg:contentType="application/vnd.openxmlformats-package.relationships+xml"><pkg:xmlData><Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="word/document.xml"/></Relationships></pkg:xmlData></pkg:part><pkg:part pkg:name="/word/document.xml" pkg:contentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"><pkg:xmlData><w:document ${namespaceDeclarations.join(' ')}><w:body>${fragmentBody}<w:sectPr/></w:body></w:document></pkg:xmlData></pkg:part></pkg:package>`;
  const bytes = Buffer.byteLength(ooxml, 'utf8');
  assert.ok(
    bytes <= maximumBytes,
    `flat OPC fragment exceeded the ${maximumBytes} byte budget`,
  );
  assertWellFormedFragment(ooxml);
  return { ooxml, bytes, revisionCount };
}
