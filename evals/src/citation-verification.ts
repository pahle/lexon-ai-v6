import { readFileSync } from 'node:fs';

export const CITATION_REFERENCE_QUOTE_CAP = 1000;

export type CitationVerificationStatus = 'verified' | 'unverified';
export type CitationVerificationTier = 1 | 2 | 3 | 4;

export interface CitationVerificationInput {
  readonly chunkText: string | null;
  readonly quote: string;
  readonly ocrLowConfidence: boolean;
}

export interface CitationVerificationResult {
  readonly status: CitationVerificationStatus;
  readonly tier: CitationVerificationTier | null;
  readonly ocrLowConfidence: boolean;
  readonly reason:
    | 'missing_chunk'
    | 'empty_quote'
    | 'oversized_quote'
    | 'no_exact_substring'
    | null;
}

export interface CitationVerifier {
  verify(input: CitationVerificationInput): CitationVerificationResult;
}

export interface CitationAccuracyCase extends CitationVerificationInput {
  readonly id: string;
  readonly category: string;
  readonly neighborChunkText?: string;
  readonly referenceExpectedStatus: CitationVerificationStatus;
  readonly referenceExpectedTier: CitationVerificationTier | null;
  readonly expectedFutureStatus: CitationVerificationStatus;
  readonly expectedFutureTier: CitationVerificationTier | null;
  readonly rationale: string;
}

export interface CitationAccuracyDataset {
  readonly id: string;
  readonly scopeNote: string;
  readonly verificationContract: Record<string, unknown>;
  readonly cases: readonly CitationAccuracyCase[];
}

function fail(message: string): never {
  throw new Error(`Invalid F8 citation dataset: ${message}`);
}

function objectAt(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail(`${path} must be an object`);
  return value as Record<string, unknown>;
}

function stringAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
  allowEmpty = false,
): string {
  const value = object[key];
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0))
    fail(`${path}.${key} must be a string`);
  return value;
}

function statusAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
): CitationVerificationStatus {
  const value = object[key];
  if (value !== 'verified' && value !== 'unverified')
    fail(`${path}.${key} must be verified or unverified`);
  return value;
}

function tierAt(
  object: Record<string, unknown>,
  key: string,
  path: string,
): CitationVerificationTier | null {
  const value = object[key];
  if (value === null) return null;
  if (value !== 1 && value !== 2 && value !== 3 && value !== 4)
    fail(`${path}.${key} must be 1, 2, 3, 4, or null`);
  return value;
}

export function loadCitationAccuracyDataset(
  datasetUrl = new URL('../retrieval/citation-cases.json', import.meta.url),
): CitationAccuracyDataset {
  const raw = objectAt(JSON.parse(readFileSync(datasetUrl, 'utf8')), 'root');
  if (raw.schemaVersion !== 1) fail('schemaVersion must be 1');
  if (!Array.isArray(raw.cases)) fail('cases must be an array');
  const cases = raw.cases.map((value, index): CitationAccuracyCase => {
    const path = `cases[${index}]`;
    const item = objectAt(value, path);
    const chunkText = item.chunkText;
    if (chunkText !== null && typeof chunkText !== 'string')
      fail(`${path}.chunkText must be a string or null`);
    if (
      item.neighborChunkText !== undefined &&
      typeof item.neighborChunkText !== 'string'
    )
      fail(`${path}.neighborChunkText must be a string when present`);
    if (typeof item.ocrLowConfidence !== 'boolean')
      fail(`${path}.ocrLowConfidence must be boolean`);
    return {
      id: stringAt(item, 'id', path),
      category: stringAt(item, 'category', path),
      chunkText,
      ...(typeof item.neighborChunkText === 'string'
        ? { neighborChunkText: item.neighborChunkText }
        : {}),
      quote: stringAt(item, 'quote', path, true),
      ocrLowConfidence: item.ocrLowConfidence,
      referenceExpectedStatus: statusAt(item, 'referenceExpectedStatus', path),
      referenceExpectedTier: tierAt(item, 'referenceExpectedTier', path),
      expectedFutureStatus: statusAt(item, 'expectedFutureStatus', path),
      expectedFutureTier: tierAt(item, 'expectedFutureTier', path),
      rationale: stringAt(item, 'rationale', path),
    };
  });
  const ids = new Set<string>();
  for (const testCase of cases) {
    if (ids.has(testCase.id)) fail(`duplicate case id ${testCase.id}`);
    ids.add(testCase.id);
  }
  return {
    id: stringAt(raw, 'id', 'root'),
    scopeNote: stringAt(raw, 'scopeNote', 'root'),
    verificationContract: objectAt(raw.verificationContract, 'root.contract'),
    cases,
  };
}

/** Reference implementation for task 9 only: exact substring tier 1. This is
 * deliberately not the production four-tier engine; tier 2/3/4 behavior is
 * represented only as dataset expectations for the future task-6 engine. */
export function createTier1ExactCitationVerifier(): CitationVerifier {
  return {
    verify(input) {
      const base = {
        ocrLowConfidence: input.ocrLowConfidence,
        tier: null,
        status: 'unverified' as const,
      };
      if (input.chunkText === null) return { ...base, reason: 'missing_chunk' };
      if (input.quote.trim().length === 0)
        return { ...base, reason: 'empty_quote' };
      if (input.quote.length > CITATION_REFERENCE_QUOTE_CAP)
        return { ...base, reason: 'oversized_quote' };
      if (!input.chunkText.includes(input.quote))
        return { ...base, reason: 'no_exact_substring' };
      return {
        status: 'verified',
        tier: 1,
        ocrLowConfidence: input.ocrLowConfidence,
        reason: null,
      };
    },
  };
}

export interface CitationAccuracyCaseResult {
  readonly caseId: string;
  readonly category: string;
  readonly status: CitationVerificationStatus;
  readonly tier: CitationVerificationTier | null;
  readonly ocrLowConfidence: boolean;
  readonly referenceExpectedStatus: CitationVerificationStatus;
  readonly referenceExpectedTier: CitationVerificationTier | null;
  readonly expectedFutureStatus: CitationVerificationStatus;
  readonly expectedFutureTier: CitationVerificationTier | null;
  readonly matchesReferenceContract: boolean;
  readonly reason: CitationVerificationResult['reason'];
}

export interface CitationAccuracyReport {
  readonly referenceImplementation: 'tier1-exact-only';
  readonly summary: {
    readonly total: number;
    readonly verified: number;
    readonly unverified: number;
    readonly contractViolations: number;
    readonly ocrLowConfidenceCount: number;
    readonly futureTierCoverage: Record<'1' | '2' | '3' | '4', number>;
  };
  readonly results: readonly CitationAccuracyCaseResult[];
}

export function runCitationAccuracySuite(
  cases: readonly CitationAccuracyCase[],
  verifier: CitationVerifier,
): CitationAccuracyReport {
  const results = cases.map((testCase) => {
    const result = verifier.verify({
      chunkText: testCase.chunkText,
      quote: testCase.quote,
      ocrLowConfidence: testCase.ocrLowConfidence,
    });
    return {
      caseId: testCase.id,
      category: testCase.category,
      status: result.status,
      tier: result.tier,
      ocrLowConfidence: result.ocrLowConfidence,
      referenceExpectedStatus: testCase.referenceExpectedStatus,
      referenceExpectedTier: testCase.referenceExpectedTier,
      expectedFutureStatus: testCase.expectedFutureStatus,
      expectedFutureTier: testCase.expectedFutureTier,
      matchesReferenceContract:
        result.status === testCase.referenceExpectedStatus &&
        result.tier === testCase.referenceExpectedTier,
      reason: result.reason,
    };
  });
  const futureTierCoverage = { '1': 0, '2': 0, '3': 0, '4': 0 } as Record<
    '1' | '2' | '3' | '4',
    number
  >;
  for (const testCase of cases)
    if (testCase.expectedFutureTier)
      futureTierCoverage[
        String(testCase.expectedFutureTier) as '1' | '2' | '3' | '4'
      ] += 1;
  return {
    referenceImplementation: 'tier1-exact-only',
    summary: {
      total: results.length,
      verified: results.filter((result) => result.status === 'verified').length,
      unverified: results.filter((result) => result.status === 'unverified')
        .length,
      contractViolations: results.filter(
        (result) => !result.matchesReferenceContract,
      ).length,
      ocrLowConfidenceCount: results.filter((result) => result.ocrLowConfidence)
        .length,
      futureTierCoverage,
    },
    results,
  };
}
