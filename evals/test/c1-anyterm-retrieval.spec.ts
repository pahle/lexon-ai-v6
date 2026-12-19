import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { expect, inject, it } from 'vitest';
import { measureC1AnyTermRetrievalBenchmark } from '@lexon/backend/evaluation';
import { loadRetrievalDataset } from '../src/retrieval-dataset.js';
import {
  aggregateRetrievalScores,
  scoreRetrievalMeasurement,
} from '../src/retrieval-metrics.js';

it(
  'measures Recall@5 before and after C1 any-term retrieval on the right-document corpus',
  { timeout: 180_000 },
  async () => {
    const dataset = loadRetrievalDataset();
    const measurement = await measureC1AnyTermRetrievalBenchmark({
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
      sameCurrentVersionRule: true,
      beforeArmUsesLegacyConjunctivePositiveTerms: true,
      afterArmUsesProductionService: true,
      limit: 10,
    });
    expect(measurement.queries).toHaveLength(dataset.queries.length);

    const rows = dataset.queries.map((query, index) => {
      const measured = measurement.queries[index]!;
      expect(measured.id).toBe(query.id);
      return {
        id: query.id,
        query: query.query,
        family: query.family,
        language: query.language,
        relevant: query.relevant,
        before: scoreRetrievalMeasurement(
          measured.beforeConjunctiveRankedKeys,
          query.relevant,
        ),
        after: scoreRetrievalMeasurement(
          measured.afterAnyTermRankedKeys,
          query.relevant,
        ),
        beforeConjunctiveRankedKeys: measured.beforeConjunctiveRankedKeys,
        afterAnyTermRankedKeys: measured.afterAnyTermRankedKeys,
      };
    });
    const labelled = rows.filter((row) => row.relevant.length > 0);
    const summary = {
      beforeConjunctive: aggregateRetrievalScores(
        labelled.map((row) => row.before),
      ),
      afterAnyTerm: aggregateRetrievalScores(labelled.map((row) => row.after)),
    };
    const comparison = {
      deltaRecallAt5:
        summary.afterAnyTerm.recallAt5 - summary.beforeConjunctive.recallAt5,
      deltaRecallAt10:
        summary.afterAnyTerm.recallAt10 - summary.beforeConjunctive.recallAt10,
      deltaMrrAt10:
        summary.afterAnyTerm.mrrAt10 - summary.beforeConjunctive.mrrAt10,
    };
    expect(comparison.deltaRecallAt5).toBeGreaterThanOrEqual(0);
    for (const arm of Object.values(summary)) {
      expect(arm.count).toBe(labelled.length);
      expect(arm.recallAt5).toBeGreaterThanOrEqual(0);
      expect(arm.recallAt5).toBeLessThanOrEqual(1);
    }

    const directory = 'test-results/c1-retrieval';
    const artifactPath = `${directory}/any-term-before-after.jsonl`;
    const reportPath = `${directory}/any-term-before-after-report.md`;
    await mkdir(directory, { recursive: true });
    await writeFile(
      artifactPath,
      `${JSON.stringify({ type: 'header', datasetId: dataset.id, localRun: !process.env.CI })}\n`,
      'utf8',
    );
    const record = async (value: unknown) => {
      await appendFile(artifactPath, `${JSON.stringify(value)}\n`, 'utf8');
    };
    await record({ type: 'controlled-comparison', controlled: measurement.controlled });
    await record({ type: 'quality-summary', corpus: measurement.corpus, summary, comparison });
    for (const row of rows) await record({ type: 'query-score', ...row });
    await writeFile(
      reportPath,
      [
        '# C1 any-term retrieval before/after report',
        '',
        `Dataset: \`${dataset.id}\` (${measurement.corpus.chunkCount} chunks, ${measurement.corpus.queryCount} queries, ${labelled.length} labelled).`,
        '',
        '| arm | Recall@5 | Recall@10 | MRR@10 |',
        '| --- | ---: | ---: | ---: |',
        `| before conjunctive | ${summary.beforeConjunctive.recallAt5} | ${summary.beforeConjunctive.recallAt10} | ${summary.beforeConjunctive.mrrAt10} |`,
        `| after any-term | ${summary.afterAnyTerm.recallAt5} | ${summary.afterAnyTerm.recallAt10} | ${summary.afterAnyTerm.mrrAt10} |`,
        `| delta | ${comparison.deltaRecallAt5} | ${comparison.deltaRecallAt10} | ${comparison.deltaMrrAt10} |`,
        '',
        'The before arm uses identical rows, authorization, legal token expansion, trigram arm, RRF fusion, current-version rule, and parameterized leaf compilation; only implicit positive-term adjacency is restored to the pre-C1 conjunctive shape. Explicit user OR placement is not resurrected; the corpus contains no explicit OR operators.',
        '',
        `Machine-readable per-query right-document evidence: \`${artifactPath}\`.`,
        '',
      ].join('\n'),
      'utf8',
    );
    console.log(
      `C1 retrieval any-term: before R@5=${summary.beforeConjunctive.recallAt5}; after R@5=${summary.afterAnyTerm.recallAt5}; delta=${comparison.deltaRecallAt5}; report=${reportPath}`,
    );
  },
);
