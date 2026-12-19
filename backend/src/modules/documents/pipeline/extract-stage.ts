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

interface PositionedLine {
  item: PdfTextItem;
  x: number;
  y: number;
  xEnd: number;
  height: number;
}

function pdfItemX(item: PdfTextItem): number {
  return item.transform[4] ?? 0;
}

function pdfItemY(item: PdfTextItem): number {
  return item.transform[5] ?? 0;
}

function compareLines(a: PositionedLine, b: PositionedLine): number {
  return b.y - a.y || a.x - b.x;
}

function makePositionedLine(items: PdfTextItem[]): PositionedLine {
  const sorted = [...items].sort((a, b) => pdfItemX(a) - pdfItemX(b));
  let text = '';
  let previousEnd: number | null = null;
  for (const item of sorted) {
    const x = pdfItemX(item);
    if (
      text.length > 0 &&
      previousEnd !== null &&
      x - previousEnd > 0.5 &&
      !text.endsWith(' ') &&
      !item.str.startsWith(' ')
    ) {
      text += ' ';
    }
    text += item.str;
    previousEnd = Math.max(previousEnd ?? x + item.width, x + item.width);
  }
  const x = Math.min(...sorted.map(pdfItemX));
  const y = Math.max(...sorted.map(pdfItemY));
  const xEnd = Math.max(...sorted.map((item) => pdfItemX(item) + item.width));
  const height = Math.max(...sorted.map((item) => item.height));
  const transform = [...sorted[0]!.transform];
  transform[4] = x;
  transform[5] = y;
  return {
    item: {
      str: text,
      transform,
      width: xEnd - x,
      height,
    },
    x,
    y,
    xEnd,
    height,
  };
}

function groupPdfLines(items: PdfTextItem[]): PositionedLine[] {
  const nonempty = items
    .filter((item) => item.str.trim().length > 0)
    .sort((a, b) => pdfItemY(b) - pdfItemY(a) || pdfItemX(a) - pdfItemX(b));
  const rows: Array<{ items: PdfTextItem[]; maxY: number; maxHeight: number }> =
    [];
  for (const item of nonempty) {
    const y = pdfItemY(item);
    const row = rows.at(-1);
    const tolerance = Math.max(
      1.5,
      Math.max(row?.maxHeight ?? item.height, item.height) * 0.3,
    );
    if (row && row.maxY - y <= tolerance) {
      row.items.push(item);
      row.maxHeight = Math.max(row.maxHeight, item.height);
    } else {
      rows.push({ items: [item], maxY: y, maxHeight: item.height });
    }
  }
  const lines: PositionedLine[] = [];
  for (const row of rows) {
    const sorted = row.items.sort((a, b) => pdfItemX(a) - pdfItemX(b));
    let current: PdfTextItem[] = [];
    let currentEnd = 0;
    let currentHeight = 0;
    const flush = () => {
      if (current.length > 0) lines.push(makePositionedLine(current));
      current = [];
      currentEnd = 0;
      currentHeight = 0;
    };
    for (const item of sorted) {
      const x = pdfItemX(item);
      const gapLimit = Math.max(16, Math.max(currentHeight, item.height) * 1.5);
      if (current.length > 0 && x - currentEnd > gapLimit) flush();
      current.push(item);
      currentEnd = Math.max(currentEnd, x + item.width);
      currentHeight = Math.max(currentHeight, item.height);
    }
    flush();
  }
  return lines;
}

interface XCluster {
  lines: PositionedLine[];
  minX: number;
  meanX: number;
  maxXEnd: number;
  minY: number;
  maxY: number;
}

function clusterStats(lines: PositionedLine[]): XCluster {
  return {
    lines,
    minX: Math.min(...lines.map((line) => line.x)),
    meanX:
      lines.reduce((total, line) => total + line.x, 0) /
      Math.max(lines.length, 1),
    maxXEnd: Math.max(...lines.map((line) => line.xEnd)),
    minY: Math.min(...lines.map((line) => line.y)),
    maxY: Math.max(...lines.map((line) => line.y)),
  };
}

function orderPdfLines(
  lines: PositionedLine[],
  pageWidth: number,
): PositionedLine[] {
  if (lines.length < 4) return [...lines].sort(compareLines);
  const clusterDistance = Math.max(32, pageWidth * 0.065);
  const clusters: PositionedLine[][] = [];
  for (const line of [...lines].sort((a, b) => a.x - b.x)) {
    const cluster = clusters.at(-1);
    if (!cluster || line.x - cluster.at(-1)!.x > clusterDistance) {
      clusters.push([line]);
    } else {
      cluster.push(line);
    }
  }
  const stats = clusters.map(clusterStats);
  const seeds = stats
    .map((stat, index) => ({ stat, index }))
    .filter(({ stat }) => stat.lines.length >= 2);
  const participating = new Set<number>();
  const gutterMinimum = Math.max(24, pageWidth * 0.04);
  for (let left = 0; left < seeds.length; left++) {
    for (let right = left + 1; right < seeds.length; right++) {
      const a = seeds[left]!;
      const b = seeds[right]!;
      const gutter = b.stat.minX - a.stat.maxXEnd;
      const verticalOverlap =
        Math.min(a.stat.maxY, b.stat.maxY) - Math.max(a.stat.minY, b.stat.minY);
      if (gutter >= gutterMinimum && verticalOverlap > 0) {
        participating.add(a.index);
        participating.add(b.index);
      }
    }
  }
  if (participating.size < 2) return [...lines].sort(compareLines);
  const seedStats = stats.filter((_, index) => participating.has(index));
  const bandMinY = Math.min(...seedStats.map((stat) => stat.minY));
  const bandMaxY = Math.max(...seedStats.map((stat) => stat.maxY));
  const bandPadding = Math.max(...lines.map((line) => line.height));
  const columnStats = stats.filter((stat, index) => {
    if (participating.has(index)) return true;
    const centerY = (stat.minY + stat.maxY) / 2;
    if (centerY < bandMinY - bandPadding || centerY > bandMaxY + bandPadding) {
      return false;
    }
    return seedStats.some(
      (seed) => Math.abs(stat.meanX - seed.meanX) <= clusterDistance,
    );
  });
  if (columnStats.length < 2) return [...lines].sort(compareLines);
  columnStats.sort((a, b) => a.minX - b.minX);
  const columnOf = new Map<PositionedLine, number>();
  columnStats.forEach((stat, index) => {
    for (const line of stat.lines) columnOf.set(line, index);
  });
  const ordered: PositionedLine[] = [];
  let band: PositionedLine[] = [];
  const flushBand = () => {
    if (band.length === 0) return;
    for (let index = 0; index < columnStats.length; index++) {
      const columnLines = band
        .filter((line) => columnOf.get(line) === index)
        .sort(compareLines);
      ordered.push(...columnLines);
    }
    band = [];
  };
  for (const line of [...lines].sort(compareLines)) {
    if (columnOf.has(line)) {
      band.push(line);
    } else {
      flushBand();
      ordered.push(line);
    }
  }
  flushBand();
  return ordered;
}

function orderedPdfTextItems(
  items: PdfTextItem[],
  pageWidth: number,
): PdfTextItem[] {
  return orderPdfLines(groupPdfLines(items), pageWidth).map(
    (line) => line.item,
  );
}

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
      const rawItems: PdfTextItem[] = [];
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
        rawItems.push({
          str: item.str,
          transform: item.transform,
          width: item.width,
          height: item.height,
        });
      }
      const viewport = page.getViewport({ scale: 1 });
      const items = orderedPdfTextItems(rawItems, viewport.width);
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

function orderedAttribute(element: OrderedXmlElement, name: string): unknown {
  const attributes = element[':@'];
  if (!isOrderedXmlElement(attributes)) return undefined;
  return attributes[`@_${name}`];
}

const XML_ENTITY_PATTERN = /&(amp|lt|gt|quot|apos|#[0-9]+|#[xX][0-9a-fA-F]+);/g;

/** Decode the references every conforming XML processor must decode, while
 * leaving general entity references untouched. fast-xml-parser's
 * processEntities switch is all-or-nothing; Lexon cannot enable it because
 * internal DOCTYPE entities would expand attacker-controlled OOXML content. */
function decodeStandardXmlEntities(text: string): string {
  return text.replaceAll(XML_ENTITY_PATTERN, (raw, entity: string) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const codePoint =
      entity.startsWith('#x') || entity.startsWith('#X')
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
    const validXmlChar =
      codePoint === 0x9 ||
      codePoint === 0xa ||
      codePoint === 0xd ||
      (codePoint >= 0x20 && codePoint <= 0xd7ff) ||
      (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
      (codePoint >= 0x10000 && codePoint <= 0x10ffff);
    return validXmlChar ? String.fromCodePoint(codePoint) : raw;
  });
}

function directText(element: OrderedXmlElement): string {
  let text = '';
  for (const child of orderedChildren(element)) {
    const value = child['#text'];
    if (typeof value === 'string') text += decodeStandardXmlEntities(value);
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

const BLOCK_CONTAINERS = new Set(['sdt', 'sdtContent', 'customXml', 'ins']);

function walkBlocks(
  element: OrderedXmlElement,
  visit: (tag: 'p' | 'tbl', block: OrderedXmlElement) => void,
): void {
  for (const child of orderedChildren(element)) {
    const tag = orderedTag(child);
    if (tag === 'p' || tag === 'tbl') visit(tag, child);
    else if (tag && BLOCK_CONTAINERS.has(tag)) walkBlocks(child, visit);
  }
}

function tableRows(element: OrderedXmlElement): string[] {
  const rows: string[] = [];
  for (const row of orderedChildren(element)) {
    if (orderedTag(row) !== 'tr') continue;
    const cells: string[] = [];
    for (const cell of orderedChildren(row)) {
      if (orderedTag(cell) !== 'tc') continue;
      const parts: string[] = [];
      walkBlocks(cell, (tag, block) => {
        if (tag === 'p') {
          const text = inlineText(block);
          if (text.trim().length > 0) parts.push(text);
        } else {
          const nested = tableRows(block)
            .map((text) => text.replaceAll('\t', ' '))
            .filter((text) => text.trim().length > 0)
            .join(' ');
          if (nested.length > 0) parts.push(nested);
        }
      });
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
  walkBlocks(body, (tag, block) => {
    if (tag === 'p') pushUnit(inlineText(block), paragraphHints(block));
    else {
      for (const row of tableRows(block)) pushUnit(row, { numbered: false });
    }
  });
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
