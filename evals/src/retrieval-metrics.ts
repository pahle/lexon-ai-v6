export interface RetrievalQueryScore {
  readonly firstRelevantRank: number | null;
  readonly reciprocalRank: number;
  readonly recallAt5: boolean;
  readonly recallAt10: boolean;
}

export interface RetrievalMetricsSummary {
  readonly count: number;
  readonly recallAt5: number;
  readonly recallAt10: number;
  readonly mrrAt10: number;
}

/** Scores one ranked result list as Recall@5/@10 plus MRR@10. The ranked
 * list may be longer than ten for diagnostic reasons, but ranks past the
 * cutoff are intentionally invisible to the metric. */
export function scoreRetrievalMeasurement(
  rankedKeys: readonly string[],
  relevantKeys: readonly string[],
): RetrievalQueryScore {
  const relevant = new Set(relevantKeys);
  let firstRelevantRank: number | null = null;
  const limit = Math.min(rankedKeys.length, 10);
  for (let index = 0; index < limit; index += 1) {
    if (relevant.has(rankedKeys[index]!)) {
      firstRelevantRank = index + 1;
      break;
    }
  }
  return {
    firstRelevantRank,
    reciprocalRank: firstRelevantRank === null ? 0 : 1 / firstRelevantRank,
    recallAt5: firstRelevantRank !== null && firstRelevantRank <= 5,
    recallAt10: firstRelevantRank !== null && firstRelevantRank <= 10,
  };
}

export function aggregateRetrievalScores(
  scores: readonly RetrievalQueryScore[],
): RetrievalMetricsSummary {
  const count = scores.length;
  if (count === 0) return { count: 0, recallAt5: 0, recallAt10: 0, mrrAt10: 0 };
  const recall5Hits = scores.filter((score) => score.recallAt5).length;
  const recall10Hits = scores.filter((score) => score.recallAt10).length;
  const reciprocalRankTotal = scores.reduce(
    (total, score) => total + score.reciprocalRank,
    0,
  );
  return {
    count,
    recallAt5: recall5Hits / count,
    recallAt10: recall10Hits / count,
    mrrAt10: reciprocalRankTotal / count,
  };
}
