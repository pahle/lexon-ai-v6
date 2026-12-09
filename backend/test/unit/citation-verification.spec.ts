import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { verifyCitationQuote } from '../../src/modules/chat/citation-verification.js';

interface AdversarialCase {
  id: string;
  category: string;
  chunkText: string | null;
  neighborChunkText?: string;
  quote: string;
  ocrLowConfidence: boolean;
  expectedFutureStatus: 'verified' | 'unverified';
  expectedFutureTier: 1 | 2 | 3 | 4 | null;
}

const corpus = JSON.parse(
  readFileSync(
    new URL('../../../evals/retrieval/citation-cases.json', import.meta.url),
    'utf8',
  ),
) as { cases: AdversarialCase[] };

describe('four-tier citation verification', () => {
  it.each(corpus.cases.map((testCase) => [testCase.id, testCase] as const))(
    'adversarial corpus case %s has the expected future status and tier',
    (_id, testCase) => {
      const result = verifyCitationQuote({
        quote: testCase.quote,
        chunkText: testCase.chunkText,
        neighborChunkText: testCase.neighborChunkText,
        ocrLowConfidence: testCase.ocrLowConfidence,
      });

      expect(result.status).toBe(testCase.expectedFutureStatus);
      expect(result.tier).toBe(testCase.expectedFutureTier);
      expect(result.ocrLowConfidence).toBe(testCase.ocrLowConfidence);
    },
  );

  it('uses tier 1 before any normalization when the exact substring exists', () => {
    const result = verifyCitationQuote({
      quote: 'Supplier shall defend, indemnify, and hold harmless Customer.',
      chunkText:
        'Section 8. Supplier shall defend, indemnify, and hold harmless Customer. More text.',
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'verified', tier: 1 });
  });

  it('does not let punctuation tolerance collapse distinct words into a match', () => {
    const result = verifyCitationQuote({
      quote: 'Customer may terminate without notice',
      chunkText: 'Customer may not terminate without notice.',
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'unverified', tier: null });
  });

  it('treats an empty chunk as unreadable and fails closed', () => {
    const result = verifyCitationQuote({
      quote: 'Section 12 Confidential Information.',
      chunkText: '',
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'unverified', tier: null });
  });

  it('fails closed for a quote over 1000 characters even when it is an exact substring', () => {
    const quote = 'a'.repeat(1001);
    const result = verifyCitationQuote({
      quote,
      chunkText: `xx${quote}yy`,
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'unverified', tier: null });
  });

  it('bounds cross-page matching to the first 120 characters of the neighbor chunk', () => {
    const result = verifyCitationQuote({
      quote: 'customer data',
      chunkText: 'The receiving party must protect customer',
      neighborChunkText: `${'x'.repeat(121)}data`,
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'unverified', tier: null });
  });

  it('does not verify a quote wholly inside the neighbor as a cross-page span', () => {
    const result = verifyCitationQuote({
      quote: 'security designs',
      chunkText: 'The receiving party must protect customer',
      neighborChunkText:
        'data, security designs, and other non-public information',
      ocrLowConfidence: false,
    });

    expect(result).toMatchObject({ status: 'unverified', tier: null });
  });
});
