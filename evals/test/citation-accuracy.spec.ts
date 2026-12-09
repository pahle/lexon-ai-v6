import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import {
  createTier1ExactCitationVerifier,
  loadCitationAccuracyDataset,
  runCitationAccuracySuite,
} from '../src/citation-verification.js';

it('implements the tier-1 reference verifier exactly and fail-closed', () => {
  const verifier = createTier1ExactCitationVerifier();
  expect(
    verifier.verify({
      chunkText: 'alpha beta gamma',
      quote: 'beta gamma',
      ocrLowConfidence: false,
    }),
  ).toEqual({
    status: 'verified',
    tier: 1,
    ocrLowConfidence: false,
    reason: null,
  });
  expect(
    verifier.verify({
      chunkText: 'indem-\nnification',
      quote: 'indemnification',
      ocrLowConfidence: true,
    }),
  ).toEqual({
    status: 'unverified',
    tier: null,
    ocrLowConfidence: true,
    reason: 'no_exact_substring',
  });
  expect(
    verifier.verify({ chunkText: null, quote: 'x', ocrLowConfidence: false })
      .status,
  ).toBe('unverified');
  expect(
    verifier.verify({ chunkText: 'x', quote: '', ocrLowConfidence: false })
      .status,
  ).toBe('unverified');
  expect(
    verifier.verify({
      chunkText: 'a'.repeat(1200),
      quote: 'a'.repeat(1001),
      ocrLowConfidence: false,
    }).status,
  ).toBe('unverified');
});

it('runs the authored citation adversarial corpus through the tier-1 contract and records evidence', async () => {
  const dataset = loadCitationAccuracyDataset();
  expect(dataset.cases.length).toBeGreaterThanOrEqual(12);
  for (const category of [
    'tier1-exact',
    'tier2-whitespace-case',
    'tier3-punctuation',
    'tier4-hyphen-join',
    'tier4-cross-page',
    'hallucination',
    'fail-closed',
    'ocr-low-confidence',
  ]) {
    expect(
      dataset.cases.some((testCase) => testCase.category === category),
      category,
    ).toBe(true);
  }

  const report = runCitationAccuracySuite(
    dataset.cases,
    createTier1ExactCitationVerifier(),
  );
  expect(report.referenceImplementation).toBe('tier1-exact-only');
  expect(report.summary.contractViolations).toBe(0);
  expect(report.summary.total).toBe(dataset.cases.length);
  expect(report.summary.verified).toBe(3);
  expect(report.summary.unverified).toBe(dataset.cases.length - 3);
  expect(report.summary.ocrLowConfidenceCount).toBe(2);
  expect(report.summary.futureTierCoverage).toEqual({
    '1': 3,
    '2': 2,
    '3': 2,
    '4': 2,
  });

  const artifactPath = 'test-results/f8-retrieval/citation-accuracy.jsonl';
  await mkdir('test-results/f8-retrieval', { recursive: true });
  await writeFile(
    artifactPath,
    `${JSON.stringify({ type: 'header', datasetId: dataset.id, scopeNote: dataset.scopeNote })}\n`,
    'utf8',
  );
  await appendFile(
    artifactPath,
    `${JSON.stringify({ type: 'citation-summary', summary: report.summary, contract: dataset.verificationContract })}\n`,
    'utf8',
  );
  for (const result of report.results)
    await appendFile(
      artifactPath,
      `${JSON.stringify({ type: 'citation-case', ...result })}\n`,
      'utf8',
    );
});
