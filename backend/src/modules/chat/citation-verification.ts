const MAX_VERIFICATION_QUOTE_LENGTH = 1000;
const CROSS_PAGE_NEIGHBOR_LIMIT = 120;

export type CitationVerificationStatus = 'verified' | 'unverified';
export type CitationVerificationTier = 1 | 2 | 3 | 4 | null;
export type CitationVerificationFailureCategory =
  'empty-quote' | 'oversized-quote' | 'missing-chunk' | 'no-match';

export interface CitationVerificationInput {
  readonly quote: string;
  readonly chunkText: string | null | undefined;
  readonly neighborChunkText?: string | null | undefined;
  readonly ocrLowConfidence: boolean;
}

export interface CitationVerificationResult {
  readonly status: CitationVerificationStatus;
  readonly tier: CitationVerificationTier;
  readonly ocrLowConfidence: boolean;
  /** Safe category only; never quote or chunk content. */
  readonly failureCategory: CitationVerificationFailureCategory | null;
}

function normalizeTier2(value: string): string {
  return value
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .toLowerCase()
    .replace(/\p{White_Space}+/gu, ' ')
    .trim();
}

function normalizeTier3(value: string): string {
  return normalizeTier2(value)
    .replace(/\p{P}+/gu, ' ')
    .replace(/\p{White_Space}+/gu, ' ')
    .trim();
}

function joinLineEndHyphens(value: string): string {
  let previous = value;
  for (;;) {
    const next = previous.replace(
      /([\p{L}\p{N}])-[\t ]*\r?\n[\t ]*([\p{L}\p{N}])/gu,
      '$1$2',
    );
    if (next === previous) return next;
    previous = next;
  }
}

function includesCrossBoundary(
  haystack: string,
  needle: string,
  boundaryIndex: number,
): boolean {
  if (!needle) return false;
  let searchFrom = 0;
  for (;;) {
    const start = haystack.indexOf(needle, searchFrom);
    if (start < 0) return false;
    const end = start + needle.length;
    // The boundary itself is the inserted single separating space. A valid
    // cross-page span must consume text before that space and after it.
    if (start < boundaryIndex && end > boundaryIndex + 1) return true;
    searchFrom = start + 1;
  }
}

function matchesNormalizedTiers(
  chunkText: string,
  quote: string,
): 1 | 2 | 3 | null {
  if (chunkText.includes(quote)) return 1;
  const tier2Chunk = normalizeTier2(chunkText);
  const tier2Quote = normalizeTier2(quote);
  if (tier2Quote && tier2Chunk.includes(tier2Quote)) return 2;
  const tier3Chunk = normalizeTier3(chunkText);
  const tier3Quote = normalizeTier3(quote);
  if (tier3Quote && tier3Chunk.includes(tier3Quote)) return 3;
  return null;
}

function matchesCrossPage(
  chunkText: string,
  neighborChunkText: string,
  quote: string,
): boolean {
  if (!chunkText || !neighborChunkText) return false;
  const left = chunkText;
  const right = neighborChunkText.slice(0, CROSS_PAGE_NEIGHBOR_LIMIT);
  const combined = `${left} ${right}`;
  const rawBoundary = left.length;
  if (includesCrossBoundary(combined, quote, rawBoundary)) return true;

  const tier2Quote = normalizeTier2(quote);
  if (tier2Quote) {
    const tier2Combined = normalizeTier2(combined);
    const tier2Boundary = normalizeTier2(`${left} `).length;
    if (includesCrossBoundary(tier2Combined, tier2Quote, tier2Boundary))
      return true;
  }

  const tier3Quote = normalizeTier3(quote);
  if (tier3Quote) {
    const tier3Combined = normalizeTier3(combined);
    const tier3Boundary = normalizeTier3(`${left} `).length;
    if (includesCrossBoundary(tier3Combined, tier3Quote, tier3Boundary))
      return true;
  }
  return false;
}

function verified(
  tier: 1 | 2 | 3 | 4,
  ocrLowConfidence: boolean,
): CitationVerificationResult {
  return { status: 'verified', tier, ocrLowConfidence, failureCategory: null };
}

function unverified(
  failureCategory: CitationVerificationFailureCategory,
  ocrLowConfidence: boolean,
): CitationVerificationResult {
  return {
    status: 'unverified',
    tier: null,
    ocrLowConfidence,
    failureCategory,
  };
}

/**
 * Pure CPU-only quote verification. Tiers are tried in order and the first
 * match wins:
 * 1 exact substring; 2 Unicode whitespace/case/quote-folded substring;
 * 3 punctuation-tolerant substring; 4 line-end hyphen joining or a bounded
 * same-version neighbor span supplied by the caller.
 */
export function verifyCitationQuote(
  input: CitationVerificationInput,
): CitationVerificationResult {
  const ocrLowConfidence = input.ocrLowConfidence;
  if (input.quote.trim().length === 0)
    return unverified('empty-quote', ocrLowConfidence);
  if (input.quote.length > MAX_VERIFICATION_QUOTE_LENGTH)
    return unverified('oversized-quote', ocrLowConfidence);
  if (!input.chunkText) return unverified('missing-chunk', ocrLowConfidence);

  const directTier = matchesNormalizedTiers(input.chunkText, input.quote);
  if (directTier) return verified(directTier, ocrLowConfidence);

  const hyphenJoined = joinLineEndHyphens(input.chunkText);
  if (
    hyphenJoined !== input.chunkText &&
    matchesNormalizedTiers(hyphenJoined, input.quote) !== null
  ) {
    return verified(4, ocrLowConfidence);
  }

  if (
    input.neighborChunkText &&
    matchesCrossPage(hyphenJoined, input.neighborChunkText, input.quote)
  ) {
    return verified(4, ocrLowConfidence);
  }

  return unverified('no-match', ocrLowConfidence);
}
