import { describe, expect, it } from 'vitest';
import { createCitationMarkerParser } from '../../src/modules/chat/citation-marker-parser.js';

const versionId = '123e4567-e89b-42d3-a456-426614174000';
const marker = (quote: string, chunkIndex = 2) =>
  `〔cite c="${versionId}:${chunkIndex}" q="${quote}"〕`;

function feed(chunks: readonly string[]): {
  text: string;
  citations: readonly {
    documentVersionId: string;
    chunkIndex: number;
    quote: string;
    position: number;
  }[];
  perPush: readonly string[];
} {
  const parser = createCitationMarkerParser();
  let text = '';
  const citations: {
    documentVersionId: string;
    chunkIndex: number;
    quote: string;
    position: number;
  }[] = [];
  const perPush: string[] = [];
  for (const chunk of chunks) {
    const out = parser.push(chunk);
    perPush.push(out.text);
    text += out.text;
    citations.push(...out.citations);
  }
  const end = parser.finish();
  text += end.text;
  citations.push(...end.citations);
  return { text, citations, perPush };
}

describe('citation marker parser', () => {
  it('strips a complete marker and reports its position in the stripped text', () => {
    const quote = 'Supplier shall indemnify Customer';
    const result = feed([
      `The supplier must defend the claim. ${marker(quote)} The obligation survives.`,
    ]);

    expect(result.text).toBe(
      'The supplier must defend the claim.  The obligation survives.',
    );
    expect(result.citations).toEqual([
      {
        documentVersionId: versionId,
        chunkIndex: 2,
        quote,
        position: 'The supplier must defend the claim. '.length,
      },
    ]);
  });

  it('A2: parses a marker exactly once when it arrives one character per stream event', () => {
    const quote = 'Pasal 12 berlaku bagi para pihak';
    const source = `Before ${marker(quote, 7)} after`;
    const result = feed([...source]);

    expect(result.text).toBe('Before  after');
    expect(result.citations).toEqual([
      {
        documentVersionId: versionId,
        chunkIndex: 7,
        quote,
        position: 'Before '.length,
      },
    ]);
    expect(
      result.citations.length,
      'the byte-by-byte marker must complete exactly once',
    ).toBe(1);
  });

  it('A2: positions remain exact when one-character events contain text on both sides of a marker', () => {
    const quote = 'indemnification';
    const prefix = 'abc [1] def';
    const suffix = 'xyz [Pasal 12]';
    const result = feed([...`${prefix}${marker(quote, 0)}${suffix}`]);

    expect(result.text).toBe(`${prefix}${suffix}`);
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]!.position).toBe(prefix.length);
    expect(result.text.slice(0, result.citations[0]!.position)).toBe(prefix);
  });

  it.each(['[1]', '[Pasal 12]', '[REDACTED]', '[sic]'])(
    'A2: ordinary legal bracketed text %s passes through without holdback',
    (bracketed) => {
      const parser = createCitationMarkerParser();
      const first = parser.push(bracketed);
      expect(first.text).toBe(bracketed);
      expect(first.citations).toEqual([]);
      expect(parser.finish().text).toBe('');
    },
  );

  it('A2: mixed square-bracket legal prose never triggers the parser holdback window', () => {
    const chunks = [
      'See [1]',
      ' and [Pasal 12]',
      ' plus [REDACTED]',
      ' or [sic]',
    ];
    const result = feed(chunks);

    expect(result.text).toBe(chunks.join(''));
    expect(result.citations).toEqual([]);
    expect(result.perPush).toEqual(chunks);
  });

  it('unescapes JSON string escapes inside the quote attribute', () => {
    const quote = 'The term "Confidential\\Information"\nmeans records';
    const encoded = JSON.stringify(quote).slice(1, -1);
    const result = feed([`x ${marker(encoded)}`]);

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]!.quote).toBe(quote);
  });

  it('does not parse an oversized quote as a citation', () => {
    const quote = 'x'.repeat(241);
    const result = feed([`before ${marker(quote)} after`]);

    expect(result.citations).toEqual([]);
    expect(result.text).toContain('〔cite c=');
    expect(result.text).toContain('after');
  });

  it('releases an incomplete trailing marker verbatim at finish instead of dropping it', () => {
    const partial = `before 〔cite c="${versionId}:`;
    const result = feed([partial]);

    expect(result.text).toBe(partial);
    expect(result.citations).toEqual([]);
  });
});
