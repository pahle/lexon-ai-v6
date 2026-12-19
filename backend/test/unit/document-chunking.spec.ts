import { describe, expect, it } from 'vitest';
import {
  chunkUnits,
  CHUNK_TARGET_CHARS,
  CHUNK_OVERLAP_CHARS,
  type PositionedUnit,
} from '../../src/modules/documents/pipeline/chunk.js';

const VERSION = '11111111-1111-1111-1111-111111111111';

const unit = (
  text: string,
  page: number | null = null,
  paragraphIndex: number | null = null,
  bbox: PositionedUnit['bbox'] = null,
): PositionedUnit => ({ text, page, bbox, paragraphIndex });

describe('chunkUnits', () => {
  it('returns zero chunks for empty input and empty units', () => {
    expect(chunkUnits([], VERSION)).toEqual([]);
    expect(chunkUnits([unit(''), unit('')], VERSION)).toEqual([]);
  });

  it('targets the configured size at unit boundaries', () => {
    // Ten paragraphs of 300 characters each: 1200 target fits 3-4 per chunk
    // and never splits a paragraph.
    const units = Array.from({ length: 10 }, (_, index) =>
      unit('x'.repeat(300), null, index),
    );
    const chunks = chunkUnits(units, VERSION);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(CHUNK_TARGET_CHARS + 1);
    }
    // Total coverage: every paragraph appears in at least one chunk.
    const joined = chunks.map((chunk) => chunk.text).join(' ');
    expect(joined.length).toBeGreaterThanOrEqual(3000);
  });

  it('splits an oversized unit without inventing characters and keeps contiguous offsets', () => {
    const big = 'y'.repeat(CHUNK_TARGET_CHARS * 2);
    const chunks = chunkUnits([unit(big, 1)], VERSION);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.text).toBe(big.slice(0, CHUNK_TARGET_CHARS));
    expect(chunks[1]?.text).toBe(big.slice(CHUNK_TARGET_CHARS));
    expect(chunks[0]?.text.length).toBeLessThanOrEqual(CHUNK_TARGET_CHARS);
    expect(chunks[1]?.text.length).toBeLessThanOrEqual(CHUNK_TARGET_CHARS);
    expect(chunks[0]?.anchor.charStart).toBe(0);
    expect(chunks[0]?.anchor.charEnd).toBe(CHUNK_TARGET_CHARS);
    expect(chunks[1]?.anchor.charStart).toBe(CHUNK_TARGET_CHARS);
    expect(chunks[1]?.anchor.charEnd).toBe(big.length);
    expect(chunks[0]?.anchor.pageStart).toBe(1);
    expect(chunks[1]?.anchor.pageStart).toBe(1);
  });

  it('splits long table-row and PDF-line units while preserving anchors', () => {
    const row = `Party\t${'r'.repeat(CHUNK_TARGET_CHARS + 80)}`;
    const line = `PDF line ${'l'.repeat(CHUNK_TARGET_CHARS + 90)}`;
    const chunks = chunkUnits(
      [unit(row, null, 4), unit(line, 2)],
      VERSION,
    );

    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of chunks)
      expect(chunk.text.length).toBeLessThanOrEqual(CHUNK_TARGET_CHARS + 1);
    expect(chunks[0]?.anchor.paragraphStart).toBe(4);
    expect(chunks.at(-1)?.anchor.pageStart).toBe(2);
    expect(JSON.stringify(chunks)).not.toContain('\u0000');
  });

  it('overlaps trailing units within the overlap budget', () => {
    // Chunks sized so the first fills the target; the second must re-include
    // trailing units worth at most CHUNK_OVERLAP_CHARS.
    const units = Array.from({ length: 20 }, (_, index) =>
      unit(
        `${String.fromCharCode(97 + (index % 26))}`.repeat(100),
        null,
        index,
      ),
    );
    const chunks = chunkUnits(units, VERSION);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    const firstEnd = chunks[0]!.anchor.paragraphEnd!;
    const secondStart = chunks[1]!.anchor.paragraphStart!;
    const overlapParagraphs = firstEnd - secondStart + 1;
    // Units are 100 chars: at least one trailing unit re-includes, and the
    // overlap never exceeds the budget plus one unit boundary.
    expect(overlapParagraphs).toBeGreaterThanOrEqual(1);
    expect(overlapParagraphs * 101).toBeLessThanOrEqual(
      CHUNK_OVERLAP_CHARS + 101,
    );
  });

  it('anchors carry version, pages, offsets, and single-page bbox union', () => {
    const units = [
      unit('first item', 2, null, { x: 10, y: 20, width: 50, height: 8 }),
      unit('second item', 2, null, { x: 10, y: 30, width: 60, height: 8 }),
    ];
    const chunks = chunkUnits(units, VERSION);
    expect(chunks).toHaveLength(1);
    const anchor = chunks[0]!.anchor;
    expect(anchor.versionId).toBe(VERSION);
    expect(anchor.pageStart).toBe(2);
    expect(anchor.pageEnd).toBe(2);
    expect(anchor.charStart).toBe(0);
    expect(anchor.charEnd).toBe('first item second item'.length);
    expect(anchor.bbox).toEqual({ x: 10, y: 20, width: 60, height: 18 });
    expect(JSON.stringify(anchor)).not.toContain('.pdf');
  });

  it('nulls bbox for multi-page chunks and anchors DOCX paragraphs', () => {
    const units = [unit('a'.repeat(500), 1), unit('b'.repeat(500), 2)];
    const chunks = chunkUnits(units, VERSION);
    expect(chunks[0]?.anchor.pageStart).toBe(1);
    expect(chunks[0]?.anchor.pageEnd).toBe(2);
    expect(chunks[0]?.anchor.bbox).toBeNull();

    const docx = chunkUnits(
      [unit('para zero', null, 0), unit('para one', null, 1)],
      VERSION,
    );
    expect(docx[0]?.anchor.paragraphStart).toBe(0);
    expect(docx[0]?.anchor.paragraphEnd).toBe(1);
    expect(docx[0]?.anchor.pageStart).toBeNull();
  });

  it('anchor offsets survive JSONB round-trip exactly', () => {
    const chunks = chunkUnits(
      [unit('round trip text', 3, null, { x: 1, y: 2, width: 3, height: 4 })],
      VERSION,
    );
    const roundTripped = JSON.parse(JSON.stringify(chunks[0]!.anchor));
    expect(roundTripped).toEqual(chunks[0]!.anchor);
  });
});
