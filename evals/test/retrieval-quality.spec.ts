import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { expect, inject, it } from 'vitest';
import { measureDocumentRetrievalQualityBenchmark } from '@lexon/backend/evaluation';
import { loadRetrievalDataset } from '../src/retrieval-dataset.js';
import {
  aggregateRetrievalScores,
  scoreRetrievalMeasurement,
  type RetrievalQueryScore,
} from '../src/retrieval-metrics.js';

function summarizeBy<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  scoreOf: (row: T) => RetrievalQueryScore,
) {
  const groups = new Map<string, RetrievalQueryScore[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key) ?? [];
    list.push(scoreOf(row));
    groups.set(key, list);
  }
  return Object.fromEntries(
    [...groups.entries()].map(([key, scores]) => [
      key,
      aggregateRetrievalScores(scores),
    ]),
  );
}

it(
  'measures controlled stock-english versus lexon_indonesian synonym expansion retrieval quality',
  { timeout: 180_000 },
  async () => {
    const dataset = loadRetrievalDataset();
    const measurement = await measureDocumentRetrievalQualityBenchmark({
      services: inject('evaluationServices'),
      dataset,
    });

    expect(measurement.controlled).toEqual({
      sameRows: true,
      sameCorpusContent: true,
      sameQueries: true,
      sameAuthorizationContext: true,
      sameTrigramArm: true,
      sameRrfFusion: true,
      lexonArmUsesProductionService: true,
      stockArmDisablesApplicationExpansion: true,
      stockArmReindexesSameRowsAsEnglish: true,
      limit: 10,
    });
    expect(measurement.corpus).toEqual({
      chunkCount: dataset.chunks.length,
      queryCount: dataset.queries.length,
      authoredChunkCount: dataset.chunks.filter(
        (chunk) => chunk.source === 'authored',
      ).length,
      fixtureChunkCount: dataset.chunks.filter(
        (chunk) => chunk.source === 'fixture',
      ).length,
    });
    expect(measurement.queries).toHaveLength(dataset.queries.length);

    const scoredRows = dataset.queries.map((query, index) => {
      const measured = measurement.queries[index]!;
      expect(measured.id).toBe(query.id);
      expect(measured.lexonRankedKeys.length).toBeLessThanOrEqual(10);
      expect(measured.stockEnglishRankedKeys.length).toBeLessThanOrEqual(10);
      return {
        ...query,
        lexon: scoreRetrievalMeasurement(
          measured.lexonRankedKeys,
          query.relevant,
        ),
        stockEnglish: scoreRetrievalMeasurement(
          measured.stockEnglishRankedKeys,
          query.relevant,
        ),
        lexonHitCount: measured.lexonRankedKeys.length,
        stockEnglishHitCount: measured.stockEnglishRankedKeys.length,
      };
    });
    const labelledRows = scoredRows.filter((row) => row.relevant.length > 0);
    const negativeControls = scoredRows.filter(
      (row) => row.relevant.length === 0,
    );
    const summary = {
      lexon: aggregateRetrievalScores(labelledRows.map((row) => row.lexon)),
      stockEnglish: aggregateRetrievalScores(
        labelledRows.map((row) => row.stockEnglish),
      ),
    };
    const comparison = {
      deltaRecallAt5: summary.lexon.recallAt5 - summary.stockEnglish.recallAt5,
      deltaRecallAt10:
        summary.lexon.recallAt10 - summary.stockEnglish.recallAt10,
      deltaMrrAt10: summary.lexon.mrrAt10 - summary.stockEnglish.mrrAt10,
    };
    const byLanguage = {
      lexon: summarizeBy(
        labelledRows,
        (row) => row.language,
        (row) => row.lexon,
      ),
      stockEnglish: summarizeBy(
        labelledRows,
        (row) => row.language,
        (row) => row.stockEnglish,
      ),
    };
    const byFamily = {
      lexon: summarizeBy(
        labelledRows,
        (row) => row.family,
        (row) => row.lexon,
      ),
      stockEnglish: summarizeBy(
        labelledRows,
        (row) => row.family,
        (row) => row.stockEnglish,
      ),
    };
    const negativeControlNoise = negativeControls.map((row) => ({
      id: row.id,
      lexonHitCount: row.lexonHitCount,
      stockEnglishHitCount: row.stockEnglishHitCount,
    }));

    for (const arm of [summary.lexon, summary.stockEnglish]) {
      expect(arm.count).toBe(labelledRows.length);
      expect(arm.recallAt5).toBeGreaterThanOrEqual(0);
      expect(arm.recallAt5).toBeLessThanOrEqual(1);
      expect(arm.recallAt10).toBeGreaterThanOrEqual(0);
      expect(arm.recallAt10).toBeLessThanOrEqual(1);
      expect(arm.mrrAt10).toBeGreaterThanOrEqual(0);
      expect(arm.mrrAt10).toBeLessThanOrEqual(1);
    }

    const artifactPath = 'test-results/f8-retrieval/retrieval-quality.jsonl';
    await mkdir('test-results/f8-retrieval', { recursive: true });
    await writeFile(
      artifactPath,
      `${JSON.stringify({ type: 'header', datasetId: dataset.id, localRun: !process.env.CI })}\n`,
      'utf8',
    );
    const record = async (value: unknown) => {
      await appendFile(artifactPath, `${JSON.stringify(value)}\n`, 'utf8');
    };
    await record({
      type: 'controlled-comparison',
      controlled: measurement.controlled,
    });
    await record({
      type: 'quality-summary',
      datasetId: dataset.id,
      corpus: measurement.corpus,
      summary,
      comparison,
      byLanguage,
      byFamily,
      negativeControlNoise,
    });
    for (const row of scoredRows)
      await record({
        type: 'query-score',
        id: row.id,
        family: row.family,
        language: row.language,
        lexon: row.lexon,
        stockEnglish: row.stockEnglish,
      });
    console.log(
      `F8 retrieval quality: lexon R@5=${summary.lexon.recallAt5} R@10=${summary.lexon.recallAt10} MRR=${summary.lexon.mrrAt10}; stock R@5=${summary.stockEnglish.recallAt5} R@10=${summary.stockEnglish.recallAt10} MRR=${summary.stockEnglish.mrrAt10}; artifact=${artifactPath}`,
    );
  },
);
