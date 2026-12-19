import type { EvaluationServices } from './evaluation-contracts.js';
import { openRetrievalQualityStore } from '../infrastructure/db/testing/document-retrieval-quality-store.js';
import {
  DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
  DocumentRetrievalService,
  shouldActivateDocumentRetrievalTrigram,
} from '../modules/documents/retrieval/document-retrieval.service.js';
import { LEGAL_ABBREVIATIONS } from '../modules/documents/retrieval/legal-abbreviations.generated.js';
import {
  compileTsqueryExpression,
  expandLegalRetrievalQuery,
  type LegalTsqueryNode,
} from '../modules/documents/retrieval/query-expansion.js';

export interface RetrievalQualityBenchmarkDataset {
  readonly chunks: readonly {
    readonly key: string;
    readonly language: 'eng' | 'ind';
    readonly text: string;
    readonly source?: string;
  }[];
  readonly queries: readonly {
    readonly id: string;
    readonly query: string;
    readonly relevant: readonly string[];
  }[];
}

export interface RetrievalQualityBenchmarkMeasurement {
  readonly controlled: {
    readonly sameRows: true;
    readonly sameCorpusContent: true;
    readonly sameQueries: true;
    readonly sameAuthorizationContext: true;
    readonly sameTrigramArm: true;
    readonly sameRrfFusion: true;
    readonly lexonArmUsesProductionService: true;
    readonly stockArmDisablesApplicationExpansion: true;
    readonly stockArmReindexesSameRowsAsEnglish: true;
    readonly limit: 10;
  };
  readonly corpus: {
    readonly chunkCount: number;
    readonly queryCount: number;
    readonly authoredChunkCount?: number;
    readonly fixtureChunkCount?: number;
  };
  readonly queries: readonly {
    readonly id: string;
    readonly lexonRankedKeys: readonly string[];
    readonly stockEnglishRankedKeys: readonly string[];
    readonly lexonExpansionCount: number;
    readonly lexonTruncatedExpansions: number;
  }[];
}

function validateDataset(dataset: RetrievalQualityBenchmarkDataset): void {
  if (dataset.chunks.length === 0 || dataset.queries.length === 0)
    throw new Error('Retrieval quality dataset is empty');
  const keys = new Set<string>();
  for (const chunk of dataset.chunks) {
    if (!chunk.key || keys.has(chunk.key) || chunk.text.trim().length === 0)
      throw new Error('Invalid retrieval quality chunk');
    keys.add(chunk.key);
  }
  const queryIds = new Set<string>();
  for (const query of dataset.queries) {
    if (!query.id || queryIds.has(query.id) || query.query.trim().length === 0)
      throw new Error('Invalid retrieval quality query');
    queryIds.add(query.id);
    for (const key of query.relevant)
      if (!keys.has(key))
        throw new Error('Retrieval quality query references an unknown chunk');
  }
}

/** Measures raw top-10 rankings for the controlled F8 S3 comparison. The
 * lexon arm is the production DocumentRetrievalService. The stock arm is a
 * counterfactual controlled probe over the same rows after reindexing those
 * rows as english and compiling the unexpanded user query; every other part
 * of the controlled SQL function (authorization, scope, trigram, RRF, limit)
 * is unchanged. Metrics are intentionally computed by the evals package so
 * this layer stays a measurement harness rather than a scoring policy. */
export async function measureDocumentRetrievalQualityBenchmark(options: {
  readonly services: EvaluationServices;
  readonly dataset: RetrievalQualityBenchmarkDataset;
}): Promise<RetrievalQualityBenchmarkMeasurement> {
  validateDataset(options.dataset);
  const store = await openRetrievalQualityStore({
    postgresUrl: options.services.postgresUrl,
  });
  try {
    const seed = await store.seedCorpus(options.dataset.chunks);
    const actor = {
      orgId: seed.scenario.orgId,
      userId: seed.scenario.users.viewer,
    };
    const matterId = seed.scenario.projectId;
    const service = new DocumentRetrievalService();

    const lexonMeasurements = await store.withTenant(actor, async (session) => {
      const rows: {
        id: string;
        rankedKeys: string[];
        expansionCount: number;
        truncatedExpansions: number;
      }[] = [];
      for (const query of options.dataset.queries) {
        const page = await service.search(session, {
          query: query.query,
          scope: 'matter',
          matterId,
          limit: 10,
          statementTimeoutMs: 5000,
        });
        rows.push({
          id: query.id,
          rankedKeys: page.matches.map((match) => {
            const key = seed.keyByVersionId.get(match.documentVersionId);
            if (!key)
              throw new Error('Retrieval measurement returned an unknown row');
            return key;
          }),
          expansionCount: page.expansionCount,
          truncatedExpansions: page.truncatedExpansions,
        });
      }
      return rows;
    });

    await store.reindexCorpusAsStockEnglish();
    const stockMeasurements = await store.withTenant(actor, async (session) => {
      const rows: { id: string; rankedKeys: string[] }[] = [];
      for (const query of options.dataset.queries) {
        const matches = await store.searchStockEnglish(session, {
          query: query.query,
          matterId,
          limit: 10,
          trigramActive: shouldActivateDocumentRetrievalTrigram(query.query),
          trigramFloor: DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
        });
        rows.push({
          id: query.id,
          rankedKeys: matches.map((match) => {
            const key = seed.keyByVersionId.get(match.documentVersionId);
            if (!key)
              throw new Error('Retrieval measurement returned an unknown row');
            return key;
          }),
        });
      }
      return rows;
    });

    const authoredChunkCount = options.dataset.chunks.filter(
      (chunk) => chunk.source === 'authored',
    ).length;
    const fixtureChunkCount = options.dataset.chunks.filter(
      (chunk) => chunk.source === 'fixture',
    ).length;
    return {
      controlled: {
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
      },
      corpus: {
        chunkCount: options.dataset.chunks.length,
        queryCount: options.dataset.queries.length,
        authoredChunkCount,
        fixtureChunkCount,
      },
      queries: options.dataset.queries.map((query, index) => ({
        id: query.id,
        lexonRankedKeys: lexonMeasurements[index]!.rankedKeys,
        stockEnglishRankedKeys: stockMeasurements[index]!.rankedKeys,
        lexonExpansionCount: lexonMeasurements[index]!.expansionCount,
        lexonTruncatedExpansions: lexonMeasurements[index]!.truncatedExpansions,
      })),
    };
  } finally {
    await store.close().catch(() => undefined);
  }
}


export interface C1AnyTermBenchmarkMeasurement {
  readonly controlled: {
    readonly sameRows: true;
    readonly sameCorpusContent: true;
    readonly sameQueries: true;
    readonly sameAuthorizationContext: true;
    readonly sameTrigramArm: true;
    readonly sameRrfFusion: true;
    readonly sameCurrentVersionRule: true;
    readonly beforeArmUsesLegacyConjunctivePositiveTerms: true;
    readonly afterArmUsesProductionService: true;
    readonly limit: 10;
  };
  readonly corpus: {
    readonly chunkCount: number;
    readonly queryCount: number;
  };
  readonly queries: readonly {
    readonly id: string;
    readonly beforeConjunctiveRankedKeys: readonly string[];
    readonly afterAnyTermRankedKeys: readonly string[];
  }[];
}

function isExpansionGroup(node: LegalTsqueryNode): boolean {
  if (node.type !== 'or' || node.children.length !== 2) return false;
  const [abbreviation, expansion] = node.children;
  if (abbreviation?.type !== 'leaf' || expansion?.type !== 'leaf') return false;
  return LEGAL_ABBREVIATIONS.some(
    (entry) =>
      entry.abbreviationLower === abbreviation.text &&
      expansion.text === `"${entry.expansion}"`,
  );
}

/** Counterfactual pre-C1 Boolean shape: positive adjacent terms are conjunctive,
 * while abbreviation groups retain their abbreviation/full-form OR. The C1
 * parser deliberately no longer preserves explicit user OR placement, so this
 * measurement is documented as isolating the shipped implicit-adjacency change
 * rather than resurrecting legacy explicit-OR parsing. The evaluation corpus
 * contains no explicit OR operators. */
function legacyConjunctiveTree(node: LegalTsqueryNode): LegalTsqueryNode {
  if (node.type === 'leaf' || isExpansionGroup(node)) return node;
  if (node.type === 'not')
    return { type: 'not', child: legacyConjunctiveTree(node.child) };
  return {
    type: 'and',
    children: node.children.map(legacyConjunctiveTree),
  };
}

/** Measures pre/post C1 implicit-Boolean retrieval on identical rows. The
 * after arm is production. The before arm reuses the same tokenization and
 * abbreviation expansion, then converts positive any-term groups back to the
 * pre-C1 conjunctive shape and compiles through the same parameterized leaf
 * compiler/current-version SQL function. */
export async function measureC1AnyTermRetrievalBenchmark(options: {
  readonly services: EvaluationServices;
  readonly dataset: RetrievalQualityBenchmarkDataset;
}): Promise<C1AnyTermBenchmarkMeasurement> {
  validateDataset(options.dataset);
  const store = await openRetrievalQualityStore({
    postgresUrl: options.services.postgresUrl,
  });
  try {
    const seed = await store.seedCorpus(options.dataset.chunks);
    const actor = {
      orgId: seed.scenario.orgId,
      userId: seed.scenario.users.viewer,
    };
    const matterId = seed.scenario.projectId;
    const service = new DocumentRetrievalService();
    const queries: C1AnyTermBenchmarkMeasurement['queries'][number][] = [];
    await store.withTenant(actor, async (session) => {
      for (const query of options.dataset.queries) {
        const after = await service.search(session, {
          query: query.query,
          scope: 'matter',
          matterId,
          limit: 10,
          statementTimeoutMs: 5000,
        });
        const expanded = expandLegalRetrievalQuery(query.query);
        const legacyRoot = expanded.root
          ? legacyConjunctiveTree(expanded.root)
          : null;
        const indonesian = compileTsqueryExpression(
          legacyRoot,
          'app.lexon_indonesian',
          1,
        );
        const english = compileTsqueryExpression(
          legacyRoot,
          'pg_catalog.english',
          indonesian.nextParamIndex,
        );
        const before = await store.searchCompiledTsquery(session, {
          indonesian,
          english,
          query: query.query,
          matterId,
          limit: 10,
          trigramActive: shouldActivateDocumentRetrievalTrigram(query.query),
          trigramFloor: DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
        });
        const keysOf = (
          rows: readonly { documentVersionId: string }[],
        ): string[] =>
          rows.map((match) => {
            const key = seed.keyByVersionId.get(match.documentVersionId);
            if (!key)
              throw new Error('Retrieval measurement returned an unknown row');
            return key;
          });
        queries.push({
          id: query.id,
          beforeConjunctiveRankedKeys: keysOf(before),
          afterAnyTermRankedKeys: keysOf(after.matches),
        });
      }
    });
    return {
      controlled: {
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
      },
      corpus: {
        chunkCount: options.dataset.chunks.length,
        queryCount: options.dataset.queries.length,
      },
      queries,
    };
  } finally {
    await store.close().catch(() => undefined);
  }
}
