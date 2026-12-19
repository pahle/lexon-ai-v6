// F7 task 9 — extraction stage. PDF text comes from the pdfjs legacy Node
// build with per-item positions; DOCX from the bounded OOXML parser the
// validation stage already constrains (fflate zip members, fast-xml-parser
// with entities disabled). Positional output feeds chunk citation anchors;
// coverage and language metadata land on the version row at completion.
import { unzipSync, type Unzipped } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

export interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}
export interface PdfPageContent {
  pageNumber: number;
  items: PdfTextItem[];
}
export interface PdfExtraction {
  pageCount: number;
  lowTextPages: number[];
  pages: PdfPageContent[];
}
export interface DocxParagraph {
  index: number;
  text: string;
  offset: number;
  hints: { style?: string; numbered: boolean };
}
export interface DocxExtraction {
  paragraphs: DocxParagraph[];
}

/** Pages with fewer extracted characters than this are advisory low-text —
 * scanned/image pages yield almost nothing even when renderable. The UI
 * surfaces "No text on N pages"; readiness is never blocked. */
const LOW_TEXT_CHAR_THRESHOLD = 20;

export async function extractPdfContent(
  bytes: Uint8Array,
  onlyPages?: readonly number[],
  options?: { copyData?: boolean },
): Promise<PdfExtraction> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    // pdfjs transfers the backing buffer into its worker transport, which
    // neuters the caller's array — a second extraction of the same bytes (an
    // idempotent OCR integration retry) would otherwise see a detached,
    // zero-length buffer. Copy so extraction never mutates the caller's input.
    // Default-preserving copy: pdfjs transfers/neuters the backing buffer.
    // Batch OCR checkpoint integration may explicitly donate the artifact
    // because the durable encrypted checkpoint — not this JS buffer — is the
    // next batch's input. That removes one full-document copy at the memory
    // peak without weakening the general extraction contract.
    data: options?.copyData === false ? bytes : bytes.slice(),
    disableFontFace: true,
    verbosity: 0,
  });
  try {
    const document = await task.promise;
    const pages: PdfPageContent[] = [];
    const lowTextPages: number[] = [];
    const pageNumbers = onlyPages
      ? [...new Set(onlyPages)].sort((a, b) => a - b)
      : Array.from({ length: document.numPages }, (_, index) => index + 1);
    for (const pageNumber of pageNumbers) {
      if (pageNumber < 1 || pageNumber > document.numPages) continue;
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const items: PdfTextItem[] = [];
      let chars = 0;
      for (const raw of content.items) {
        if (!('str' in raw)) continue;
        const item = raw as {
          str: string;
          transform: number[];
          width: number;
          height: number;
        };
        chars += item.str.trim().length;
        items.push({
          str: item.str,
          transform: item.transform,
          width: item.width,
          height: item.height,
        });
      }
      if (chars < LOW_TEXT_CHAR_THRESHOLD) lowTextPages.push(pageNumber);
      pages.push({ pageNumber, items });
    }
    return { pageCount: document.numPages, lowTextPages, pages };
  } finally {
    await task.destroy();
  }
}

interface OrderedXmlElement {
  [key: string]: unknown;
}

function orderedTag(element: OrderedXmlElement): string | undefined {
  for (const key of Object.keys(element)) {
    if (key !== '#text' && key !== ':@') return key;
  }
  return undefined;
}

function isOrderedXmlElement(value: unknown): value is OrderedXmlElement {
  return typeof value === 'object' && value !== null;
}

function orderedChildren(element: OrderedXmlElement): OrderedXmlElement[] {
  const tag = orderedTag(element);
  if (!tag) return [];
  const children = element[tag];
  if (!Array.isArray(children)) return [];
  return children.filter(isOrderedXmlElement);
}

function orderedAttribute(
  element: OrderedXmlElement,
  name: string,
): unknown {
  const attributes = element[':@'];
  if (!isOrderedXmlElement(attributes)) return undefined;
  return attributes[`@_${name}`];
}

function directText(element: OrderedXmlElement): string {
  let text = '';
  for (const child of orderedChildren(element)) {
    const value = child['#text'];
    if (typeof value === 'string') text += value;
    else if (typeof value === 'number') text += String(value);
  }
  return text;
}

const INLINE_CONTAINERS = new Set([
  'r',
  'hyperlink',
  'smartTag',
  'ins',
  'sdt',
  'sdtContent',
  'customXml',
  'fldSimple',
]);

function inlineText(element: OrderedXmlElement): string {
  let text = directText(element);
  for (const child of orderedChildren(element)) {
    const tag = orderedTag(child);
    if (!tag) continue;
    if (tag === 't') text += directText(child);
    else if (tag === 'tab') text += '\t';
    else if (tag === 'br' || tag === 'cr') text += '\n';
    else if (INLINE_CONTAINERS.has(tag)) text += inlineText(child);
  }
  return text;
}

function paragraphHints(element: OrderedXmlElement): {
  style?: string;
  numbered: boolean;
} {
  const hints: { style?: string; numbered: boolean } = { numbered: false };
  const properties = orderedChildren(element).find(
    (child) => orderedTag(child) === 'pPr',
  );
  if (!properties) return hints;
  for (const child of orderedChildren(properties)) {
    const tag = orderedTag(child);
    if (tag === 'pStyle') {
      const style = orderedAttribute(child, 'val');
      if (typeof style === 'string') hints.style = style;
    } else if (tag === 'numPr') hints.numbered = true;
  }
  return hints;
}

function tableRows(element: OrderedXmlElement): string[] {
  const rows: string[] = [];
  for (const row of orderedChildren(element)) {
    if (orderedTag(row) !== 'tr') continue;
    const cells: string[] = [];
    for (const cell of orderedChildren(row)) {
      if (orderedTag(cell) !== 'tc') continue;
      const parts: string[] = [];
      for (const block of orderedChildren(cell)) {
        const tag = orderedTag(block);
        if (tag === 'p') {
          const text = inlineText(block);
          if (text.trim().length > 0) parts.push(text);
        } else if (tag === 'tbl') {
          const nested = tableRows(block)
            .map((text) => text.replaceAll('\t', ' '))
            .filter((text) => text.trim().length > 0)
            .join(' ');
          if (nested.length > 0) parts.push(nested);
        }
      }
      cells.push(parts.join(' '));
    }
    rows.push(cells.join('\t'));
  }
  return rows;
}

/** Ordered paragraphs/runs with paragraph indexes, cumulative character
 * offsets, and the structural hints (style, numbering) structure-aware
 * chunking consumes. Offsets count text characters only, paragraph by
 * paragraph in document order. */
export function extractDocxContent(bytes: Uint8Array): DocxExtraction {
  let entries: Unzipped;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error('invalid_docx');
  }
  const documentEntry = entries['word/document.xml'];
  if (!documentEntry) throw new Error('invalid_docx');
  const xml = new TextDecoder().decode(documentEntry);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    processEntities: false,
    removeNSPrefix: true,
    preserveOrder: true,
  });
  let parsed: OrderedXmlElement[];
  try {
    parsed = parser.parse(xml) as OrderedXmlElement[];
  } catch {
    throw new Error('invalid_docx');
  }
  const document = parsed.find((node) => orderedTag(node) === 'document');
  const body = document
    ? orderedChildren(document).find((node) => orderedTag(node) === 'body')
    : undefined;
  if (!body) throw new Error('invalid_docx');
  const paragraphs: DocxParagraph[] = [];
  let offset = 0;
  const pushUnit = (
    text: string,
    hints: { style?: string; numbered: boolean },
  ) => {
    const index = paragraphs.length;
    paragraphs.push({ index, text, offset, hints });
    // One separator per paragraph boundary keeps offsets stable for anchors
    // that span paragraphs — chunk text joins with the same separator.
    offset += text.length + 1;
  };
  for (const block of orderedChildren(body)) {
    const tag = orderedTag(block);
    if (tag === 'p') pushUnit(inlineText(block), paragraphHints(block));
    else if (tag === 'tbl') {
      for (const row of tableRows(block)) pushUnit(row, { numbered: false });
    }
  }
  return { paragraphs };
}

const COMMON_ENGLISH = new Set([
  'the',
  'of',
  'and',
  'to',
  'in',
  'is',
  'that',
  'for',
  'on',
  'with',
  'as',
  'are',
  'was',
  'at',
  'be',
  'by',
  'this',
  'have',
  'from',
  'or',
  'an',
]);

// F8 task 2: high-frequency Indonesian function words. These are distinct
// from the English list — there is no orthographic overlap between the two
// sets, so hits are independent evidence. Words were chosen for frequency in
// the legal register (function words only; content words carry no signal).
const COMMON_INDONESIAN = new Set([
  'yang',
  'di',
  'dan',
  'untuk',
  'dengan',
  'dalam',
  'pada',
  'adalah',
  'tidak',
  'ini',
  'itu',
  'atau',
  'dari',
  'kepada',
  'oleh',
  'sebagai',
  'tersebut',
  'akan',
  'telah',
  'para',
]);

/** Conservative script heuristic per spec, extended in F8 task 2 for
 * Indonesian: a language wins only when it has at least two function-word
 * hits AND strictly more hits than the other language. Ties and thin
 * evidence stay 'unknown' — a wrong positive classification is costlier
 * than no classification because it drives the stemming configuration the
 * chunk indexer uses. No dependency, never throws, never blocks processing.
 * Returns ISO-639-2-style tags matching the pre-existing 'eng' convention. */
export function detectLanguageHeuristic(
  text: string,
): 'eng' | 'ind' | 'unknown' {
  if (!text || text.length < 20) return 'unknown';
  let latin = 0;
  let letters = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) latin++;
    if (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code > 128
    ) {
      if (/[\p{L}]/u.test(char)) letters++;
    }
  }
  if (letters === 0 || latin / letters < 0.9) return 'unknown';
  const words = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 1);
  if (words.length < 5) return 'unknown';
  const engHits = words.filter((word) => COMMON_ENGLISH.has(word)).length;
  const indHits = words.filter((word) => COMMON_INDONESIAN.has(word)).length;
  if (indHits >= 2 && indHits > engHits) return 'ind';
  if (engHits >= 2 && engHits > indHits) return 'eng';
  return 'unknown';
}
