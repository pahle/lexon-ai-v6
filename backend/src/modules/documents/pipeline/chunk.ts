/** Structure-aware chunking per spec section 7.4: chunks split only at unit
 * boundaries except for a unit that itself exceeds the target, target 1,200
 * characters with 200-character overlap, and
 * every chunk carries citation anchors — version id, page/character offsets,
 * PDF bounding boxes where precisely locatable, or DOCX paragraph index and
 * offsets. Anchors never contain file names. Chunk text itself is stored in
 * the row; the database writes search_vector as to_tsvector('english', text).
 */

export interface PositionedUnit {
  text: string;
  page: number | null;
  bbox: { x: number; y: number; width: number; height: number } | null;
  paragraphIndex: number | null;
  /** Internal split marker: continuation pieces of one oversized extraction
   * unit concatenate directly, unlike separate extraction units which the
   * chunker joins with one synthetic space. */
  readonly splitContinuation?: boolean;
}

export interface DocumentChunkInput {
  chunk_index: number;
  text: string;
  anchor: {
    versionId: string;
    pageStart: number | null;
    pageEnd: number | null;
    charStart: number;
    charEnd: number;
    bbox: { x: number; y: number; width: number; height: number } | null;
    paragraphStart: number | null;
    paragraphEnd: number | null;
  };
}

/** Measured on the generated fixtures (ledger F7-evidence/task-9.md): legal
 * prose paragraphs run 300–900 characters, so a 1,200 target lands 1–3
 * paragraphs per chunk and the 200 overlap keeps sentence context across
 * boundaries without duplicating whole paragraphs. */
export const CHUNK_TARGET_CHARS = 1200;
export const CHUNK_OVERLAP_CHARS = 200;

const unionBox = (
  a: { x: number; y: number; width: number; height: number } | null,
  b: { x: number; y: number; width: number; height: number },
) => {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
};


function splitOversizedUnit(unit: PositionedUnit): PositionedUnit[] {
  if (unit.text.length <= CHUNK_TARGET_CHARS) return [unit];
  const pieces: PositionedUnit[] = [];
  let offset = 0;
  while (offset < unit.text.length) {
    const remaining = unit.text.length - offset;
    if (remaining <= CHUNK_TARGET_CHARS) {
      pieces.push({ ...unit, text: unit.text.slice(offset), splitContinuation: pieces.length > 0 });
      break;
    }
    const hardEnd = offset + CHUNK_TARGET_CHARS;
    const window = unit.text.slice(offset, hardEnd);
    // Prefer sentence and clause whitespace in the second half of the
    // window; use the hard target only when the source has no usable break.
    let width = -1;
    for (const pattern of ['. ', '; ', ', ', ' ']) {
      const at = window.lastIndexOf(pattern);
      if (at >= Math.floor(CHUNK_TARGET_CHARS / 2)) {
        width = at + pattern.length;
        break;
      }
    }
    if (width < 0) width = CHUNK_TARGET_CHARS;
    pieces.push({ ...unit, text: unit.text.slice(offset, offset + width), splitContinuation: pieces.length > 0 });
    offset += width;
  }
  return pieces.filter((piece) => piece.text.length > 0);
}

export function chunkUnits(
  units: PositionedUnit[],
  versionId: string,
): DocumentChunkInput[] {
  const nonempty = units
    .filter((unit) => unit.text.length > 0)
    .flatMap(splitOversizedUnit);
  if (nonempty.length === 0) return [];
  const chunks: DocumentChunkInput[] = [];
  let start = 0;
  // Cumulative character offsets count joined text with one space between
  // units, matching how extraction joins paragraphs/spans downstream.
  const offsets: number[] = [];
  let cursor = 0;
  for (const [index, unit] of nonempty.entries()) {
    offsets.push(cursor);
    const nextJoin =
      index + 1 < nonempty.length && nonempty[index + 1]!.splitContinuation !== true
        ? 1
        : 0;
    cursor += unit.text.length + nextJoin;
  }

  while (start < nonempty.length) {
    let end = start;
    let length = 0;
    while (end < nonempty.length) {
      const next = nonempty[end]!.text.length + (end > start ? 1 : 0);
      if (length > 0 && length + next > CHUNK_TARGET_CHARS) break;
      length += next;
      end += 1;
      if (length >= CHUNK_TARGET_CHARS) break;
    }
    if (end === start) end = start + 1;
    const slice = nonempty.slice(start, end);
    const text = slice
      .map((unit, index) =>
        index > 0 && unit.splitContinuation === true ? unit.text : `${index > 0 ? ' ' : ''}${unit.text}`,
      )
      .join('');
    const pages = slice
      .map((unit) => unit.page)
      .filter((page): page is number => page !== null);
    const paragraphs = slice
      .map((unit) => unit.paragraphIndex)
      .filter((index): index is number => index !== null);
    const singlePage =
      pages.length > 0 && Math.min(...pages) === Math.max(...pages);
    const bbox = singlePage
      ? slice.reduce(
          (box, unit) => (unit.bbox ? unionBox(box, unit.bbox) : box),
          null as {
            x: number;
            y: number;
            width: number;
            height: number;
          } | null,
        )
      : null;
    chunks.push({
      chunk_index: chunks.length,
      text,
      anchor: {
        versionId,
        pageStart: pages.length > 0 ? Math.min(...pages) : null,
        pageEnd: pages.length > 0 ? Math.max(...pages) : null,
        charStart: offsets[start]!,
        charEnd: offsets[end - 1]! + nonempty[end - 1]!.text.length,
        bbox,
        paragraphStart: paragraphs.length > 0 ? Math.min(...paragraphs) : null,
        paragraphEnd: paragraphs.length > 0 ? Math.max(...paragraphs) : null,
      },
    });
    if (end >= nonempty.length) break;
    // Overlap: seed the next chunk with trailing units of this one whose
    // combined length stays within the overlap budget.
    let overlap = 0;
    let nextStart = end;
    while (nextStart - 1 > start && overlap < CHUNK_OVERLAP_CHARS) {
      const unitLength = nonempty[nextStart - 1]!.text.length + 1;
      if (overlap + unitLength > CHUNK_OVERLAP_CHARS) break;
      overlap += unitLength;
      nextStart -= 1;
    }
    start = nextStart === end ? end : nextStart;
  }
  return chunks;
}
