import { expect, it } from 'vitest';
import {
  aggregateRetrievalScores,
  scoreRetrievalMeasurement,
} from '../src/retrieval-metrics.js';

it('scores first relevant rank, reciprocal rank, and Recall@5/@10 by hand-computed cases', () => {
  expect(scoreRetrievalMeasurement(['a', 'b', 'c'], ['b', 'd'])).toEqual({
    firstRelevantRank: 2,
    reciprocalRank: 0.5,
    recallAt5: true,
    recallAt10: true,
  });

  expect(scoreRetrievalMeasurement(['x', 'y'], ['z'])).toEqual({
    firstRelevantRank: null,
    reciprocalRank: 0,
    recallAt5: false,
    recallAt10: false,
  });

  expect(
    scoreRetrievalMeasurement(['a', 'b', 'c', 'd', 'e', 'target'], ['target']),
  ).toEqual({
    firstRelevantRank: 6,
    reciprocalRank: 1 / 6,
    recallAt5: false,
    recallAt10: true,
  });
});

it('treats MRR as MRR@10 even when a caller supplies a longer ranking', () => {
  const ranked = Array.from({ length: 11 }, (_, index) => `noise-${index}`);
  ranked[10] = 'target';
  expect(scoreRetrievalMeasurement(ranked, ['target'])).toEqual({
    firstRelevantRank: null,
    reciprocalRank: 0,
    recallAt5: false,
    recallAt10: false,
  });
});

it('aggregates exact fractions instead of rounded display values', () => {
  const summary = aggregateRetrievalScores([
    scoreRetrievalMeasurement(['hit'], ['hit']),
    scoreRetrievalMeasurement(['miss'], ['hit']),
    scoreRetrievalMeasurement(['no', 'hit'], ['hit']),
    scoreRetrievalMeasurement(['n1', 'n2', 'n3', 'n4', 'n5', 'hit'], ['hit']),
  ]);
  expect(summary.count).toBe(4);
  expect(summary.recallAt5).toBe(0.5);
  expect(summary.recallAt10).toBe(0.75);
  expect(summary.mrrAt10).toBe((1 + 0 + 1 / 2 + 1 / 6) / 4);
});
