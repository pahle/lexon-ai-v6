import { z } from 'zod';
import {
  DocumentRetrievalScopeSchema,
  UuidSchema,
  type DocumentRetrievalScope,
} from '@lexon/contracts';
import {
  buildAuthorizationPredicate,
  requireSession,
  type TenantSession,
} from '../../../infrastructure/db/index.js';
import {
  compileTsqueryExpression,
  expandLegalRetrievalQuery,
} from './query-expansion.js';

export const DOCUMENT_RETRIEVAL_DEFAULT_LIMIT = 10;
export const DOCUMENT_RETRIEVAL_MAX_LIMIT = 50;
export const DOCUMENT_RETRIEVAL_DEFAULT_STATEMENT_TIMEOUT_MS = 2000;
export const DOCUMENT_RETRIEVAL_MAX_STATEMENT_TIMEOUT_MS = 10_000;
/** pg_trgm word_similarity floor. A whole-chunk similarity() comparison is
 * dominated by chunk length and misses citations embedded in prose;
 * word_similarity measures the query against a continuous extent of the
 * chunk, which is exactly the article/citation-shaped recall arm in S3. */
export const DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR = 0.5;
const SHORT_QUERY_TRIGRAM_CHARACTER_LIMIT = 48;

export class DocumentRetrievalInputError extends Error {
  constructor(
    message = 'Invalid document retrieval input',
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DocumentRetrievalInputError';
  }
}

export class DocumentRetrievalTimeoutError extends Error {
  constructor(options?: ErrorOptions) {
    super('Document retrieval timed out', options);
    this.name = 'DocumentRetrievalTimeoutError';
  }
}

const inputSchema = z
  .strictObject({
    query: z.string().max(1000),
    scope: DocumentRetrievalScopeSchema.optional(),
    matterId: UuidSchema.optional(),
    documentId: UuidSchema.optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(DOCUMENT_RETRIEVAL_MAX_LIMIT)
      .default(DOCUMENT_RETRIEVAL_DEFAULT_LIMIT),
    statementTimeoutMs: z
      .number()
      .int()
      .min(1)
      .max(DOCUMENT_RETRIEVAL_MAX_STATEMENT_TIMEOUT_MS)
      .default(DOCUMENT_RETRIEVAL_DEFAULT_STATEMENT_TIMEOUT_MS),
  })
  .superRefine((value, context) => {
    const identifierIssue = (path: 'matterId' | 'documentId') =>
      context.addIssue({
        code: 'custom',
        path: [path],
        message: 'Invalid retrieval scope identifier',
      });
    if (value.scope === 'matter' && !value.matterId)
      identifierIssue('matterId');
    if (value.scope === 'document' && !value.documentId)
      identifierIssue('documentId');
    if (value.scope !== 'matter' && value.matterId) identifierIssue('matterId');
    if (value.scope !== 'document' && value.documentId)
      identifierIssue('documentId');
  });

export type DocumentRetrievalSearchInput = z.input<typeof inputSchema>;
export type ParsedDocumentRetrievalInput = z.output<typeof inputSchema>;

export function parseDocumentRetrievalInput(
  input: DocumentRetrievalSearchInput,
): ParsedDocumentRetrievalInput {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success)
    throw new DocumentRetrievalInputError(undefined, { cause: parsed.error });
  return parsed.data;
}

const cursorSchema = z.strictObject({
  rrfScore: z.string().regex(/^[0-9]+(?:\.[0-9]+)?$/),
  documentVersionId: UuidSchema,
  chunkIndex: z.number().int().min(0),
});
export type DocumentRetrievalCursor = z.infer<typeof cursorSchema>;

export function encodeDocumentRetrievalCursor(
  cursor: DocumentRetrievalCursor,
): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeDocumentRetrievalCursor(
  encoded: string,
): DocumentRetrievalCursor {
  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    );
    return cursorSchema.parse(decoded);
  } catch (error) {
    throw new DocumentRetrievalInputError('Invalid document retrieval cursor', {
      cause: error,
    });
  }
}

function normalizedQueryText(query: string): string {
  return query.trim().replace(/\s+/gu, ' ');
}

/** The trigram arm is deliberately selective: short legal lookups always use
 * it, while long narrative queries need a citation-shaped lexical anchor plus
 * digits. This keeps prose searches from paying for (and being polluted by)
 * trigram noise. */
export function shouldActivateDocumentRetrievalTrigram(query: string): boolean {
  const normalized = normalizedQueryText(query);
  if (normalized.length === 0) return false;
  // Trigram similarity has no Boolean negation semantics. Letting it run for
  // a negated websearch query would resurrect chunks the user explicitly
  // excluded (for example `alpha - UU`), so v1 uses only the operator-safe
  // FTS arm for negated queries.
  if (/(?:^|\s)-+\s*\S/u.test(normalized)) return false;
  if (normalized.length <= SHORT_QUERY_TRIGRAM_CHARACTER_LIMIT) return true;
  const citationWord =
    /(?:^|\s)(?:pasal|ayat|article|art\.?|section|sec\.?|clause|uu|pp|perpres|perma|perda|kuhper|kuhp|kuhd|tahun|no\.?)(?:\s|$)/iu;
  return citationWord.test(normalized) && /[0-9]/u.test(normalized);
}

export interface DocumentRetrievalCoverage {
  readonly total: number;
  readonly indexed: number;
  readonly pending: number;
  readonly failed: number;
  readonly ocrIncomplete: number;
}

export interface DocumentRetrievalMatch {
  readonly documentId: string;
  readonly documentVersionId: string;
  readonly chunkIndex: number;
  readonly text: string;
  readonly anchor: unknown;
  readonly pageNo: number | null;
  readonly ocrLowConfidence: boolean;
  readonly searchConfig: string;
  readonly rrfScore: string;
  readonly ftsRank: number | null;
  readonly trigramRank: number | null;
  readonly ftsScore: string | null;
  readonly trigramScore: string | null;
}

export interface DocumentRetrievalPage {
  readonly matches: readonly DocumentRetrievalMatch[];
  readonly coverage: DocumentRetrievalCoverage;
  readonly nextCursor: string | null;
  readonly expansionCount: number;
  readonly truncatedExpansions: number;
}

export interface DocumentRetrievalAuthorizationFragment {
  readonly orgId: string;
  readonly userId: string;
  readonly where: (
    alias: string,
    orgParam: string,
    userParam: string,
  ) => string;
}

export interface BuiltDocumentRetrievalQuery {
  readonly sql: string;
  readonly params: readonly unknown[];
  readonly expansionCount: number;
  readonly truncatedExpansions: number;
}

function explicitScopeFragment(
  scope: DocumentRetrievalScope | undefined,
): string {
  switch (scope) {
    case 'matter':
      return 'AND d.project_id = $8::uuid';
    case 'personal_library':
      return "AND d.project_id IS NULL AND d.library_scope = 'personal' AND d.library_kind IN ('files','templates')";
    case 'firm_library':
      return "AND d.project_id IS NULL AND d.library_scope = 'firm' AND d.library_kind IN ('files','templates')";
    case 'document':
      return 'AND d.id = $9::uuid';
    case undefined:
      return '';
  }
}

/** Builds the single ranked retrieval statement. Authorization and explicit
 * scope filtering are inside `scope_versions`, before either search arm reads
 * chunks; the application never post-filters visible rows. Both arms are
 * ranked independently and merged once by full outer join, so a chunk present
 * in both receives one summed RRF score rather than duplicate rows. */
export function buildDocumentRetrievalQuery(
  authorization: DocumentRetrievalAuthorizationFragment,
  input: ParsedDocumentRetrievalInput,
): BuiltDocumentRetrievalQuery {
  const cursor = input.cursor
    ? decodeDocumentRetrievalCursor(input.cursor)
    : null;
  const expanded = expandLegalRetrievalQuery(input.query);
  const firstLeafParameter = 12;
  const englishQuery = compileTsqueryExpression(
    expanded.root,
    'pg_catalog.english',
    firstLeafParameter,
  );
  const indonesianQuery = compileTsqueryExpression(
    expanded.root,
    'app.lexon_indonesian',
    firstLeafParameter,
  );
  const scopeFilter = explicitScopeFragment(input.scope);
  const sql = `WITH scope_versions AS MATERIALIZED (
  SELECT v.org_id, v.id AS version_id, v.document_id, v.status, v.ocr_state
  FROM app.document_versions v
  JOIN app.documents d ON d.org_id = v.org_id AND d.id = v.document_id
  WHERE ${authorization.where('d', '$1', '$2')}
  ${scopeFilter}
), coverage AS (
  SELECT jsonb_build_object(
    'total', count(*)::integer,
    'indexed', (count(*) FILTER (WHERE status='ready'))::integer,
    'pending', (count(*) FILTER (WHERE status IN ('uploaded','scanning','validating','converting','extracting','chunking')))::integer,
    'failed', (count(*) FILTER (WHERE status IN ('failed','blocked')))::integer,
    'ocr_incomplete', (count(*) FILTER (WHERE status='ready' AND ocr_state IN ('queued','waiting_capacity','running','done_partial','failed')))::integer
  ) AS coverage
  FROM scope_versions
), query_input AS MATERIALIZED (
  SELECT ${englishQuery.sql} AS english_query,
         ${indonesianQuery.sql} AS indonesian_query,
         $8::uuid AS matter_id,
         $9::uuid AS document_id
), ready_scope AS (
  SELECT org_id, version_id, document_id
  FROM scope_versions
  WHERE status='ready'
), fts_candidates AS (
  SELECT c.org_id, scope.document_id, c.document_version_id, c.chunk_index, c.text, c.anchor,
         c.page_no, c.ocr_low_confidence, c.search_config,
         ts_rank(c.search_vector,
           CASE c.search_config
             WHEN 'lexon_indonesian' THEN query_input.indonesian_query
             ELSE query_input.english_query
           END) AS arm_score
  FROM ready_scope scope
  JOIN app.document_chunks c
    ON c.org_id = scope.org_id AND c.document_version_id = scope.version_id
  CROSS JOIN query_input
  WHERE (c.search_config = 'english'
           AND query_input.english_query IS NOT NULL
           AND c.search_vector @@ query_input.english_query)
     OR (c.search_config = 'lexon_indonesian'
           AND query_input.indonesian_query IS NOT NULL
           AND c.search_vector @@ query_input.indonesian_query)
), fts_ranked AS (
  SELECT fts.*,
         row_number() OVER (
           ORDER BY fts.arm_score DESC, fts.document_version_id ASC, fts.chunk_index ASC
         )::integer AS arm_rank
  FROM fts_candidates fts
), trgm_candidates AS (
  SELECT c.org_id, scope.document_id, c.document_version_id, c.chunk_index, c.text, c.anchor,
         c.page_no, c.ocr_low_confidence, c.search_config,
         word_similarity($3, c.text) AS arm_score
  FROM ready_scope scope
  JOIN app.document_chunks c
    ON c.org_id = scope.org_id AND c.document_version_id = scope.version_id
  WHERE $10::boolean
    AND $3 <% c.text
    AND word_similarity($3, c.text) >= $11::double precision
), trgm_ranked AS (
  SELECT trgm.*,
         row_number() OVER (
           ORDER BY trgm.arm_score DESC, trgm.document_version_id ASC, trgm.chunk_index ASC
         )::integer AS arm_rank
  FROM trgm_candidates trgm
), fused AS (
  SELECT COALESCE(fts.org_id, trgm.org_id) AS org_id,
         COALESCE(fts.document_id, trgm.document_id) AS document_id,
         COALESCE(fts.document_version_id, trgm.document_version_id) AS document_version_id,
         COALESCE(fts.chunk_index, trgm.chunk_index) AS chunk_index,
         COALESCE(fts.text, trgm.text) AS text,
         COALESCE(fts.anchor, trgm.anchor) AS anchor,
         COALESCE(fts.page_no, trgm.page_no) AS page_no,
         COALESCE(fts.ocr_low_confidence, trgm.ocr_low_confidence) AS ocr_low_confidence,
         COALESCE(fts.search_config, trgm.search_config) AS search_config,
         fts.arm_score AS fts_score,
         trgm.arm_score AS trigram_score,
         fts.arm_rank AS fts_rank,
         trgm.arm_rank AS trigram_rank,
         (COALESCE(1.0/(60+fts.arm_rank), 0) +
          COALESCE(1.0/(60+trgm.arm_rank), 0))::numeric(24,18) AS rrf_score
  FROM fts_ranked fts
  FULL OUTER JOIN trgm_ranked trgm
    ON trgm.org_id = fts.org_id
   AND trgm.document_version_id = fts.document_version_id
   AND trgm.chunk_index = fts.chunk_index
), page AS (
  SELECT fused.*,
         row_number() OVER (
           ORDER BY fused.rrf_score DESC, fused.document_version_id ASC, fused.chunk_index ASC
         )::integer AS position
  FROM fused
  WHERE $4::numeric IS NULL
     OR fused.rrf_score < $4::numeric
     OR (fused.rrf_score = $4::numeric
           AND fused.document_version_id > $5::uuid)
     OR (fused.rrf_score = $4::numeric
           AND fused.document_version_id = $5::uuid
           AND fused.chunk_index > $6::integer)
  ORDER BY fused.rrf_score DESC, fused.document_version_id ASC, fused.chunk_index ASC
  LIMIT $7 + 1
)
SELECT coverage.coverage,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'documentId', page.document_id,
           'documentVersionId', page.document_version_id,
           'chunkIndex', page.chunk_index,
           'text', page.text,
           'anchor', page.anchor,
           'pageNo', page.page_no,
           'ocrLowConfidence', page.ocr_low_confidence,
           'searchConfig', page.search_config,
           'rrfScore', page.rrf_score::text,
           'ftsRank', page.fts_rank,
           'trigramRank', page.trigram_rank,
           'ftsScore', page.fts_score::text,
           'trigramScore', page.trigram_score::text
         ) ORDER BY page.position)
         FROM page
       ), '[]'::jsonb) AS matches
FROM coverage`;
  return {
    sql,
    params: [
      authorization.orgId,
      authorization.userId,
      input.query,
      cursor?.rrfScore ?? null,
      cursor?.documentVersionId ?? null,
      cursor?.chunkIndex ?? null,
      input.limit,
      input.matterId ?? null,
      input.documentId ?? null,
      shouldActivateDocumentRetrievalTrigram(input.query),
      DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
      ...englishQuery.params,
    ],
    expansionCount: expanded.expansionCount,
    truncatedExpansions: expanded.truncatedExpansions,
  };
}

function isStatementTimeout(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '57014'
  );
}

function emptyPage(
  expansionCount = 0,
  truncatedExpansions = 0,
): DocumentRetrievalPage {
  return {
    matches: [],
    coverage: { total: 0, indexed: 0, pending: 0, failed: 0, ocrIncomplete: 0 },
    nextCursor: null,
    expansionCount,
    truncatedExpansions,
  };
}

/** Server-only retrieval service. It receives an already-open tenant session,
 * binds a PostgreSQL-enforced statement deadline locally to that transaction,
 * and executes the ranked search as one statement. The service never logs or
 * embeds the query text in errors. */
export class DocumentRetrievalService {
  async search(
    tx: TenantSession,
    rawInput: DocumentRetrievalSearchInput,
  ): Promise<DocumentRetrievalPage> {
    const input = parseDocumentRetrievalInput(rawInput);
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return emptyPage();
    const authorization = buildAuthorizationPredicate({
      scope: 'document-retrieval',
      orgId: ctx.orgId,
      userId: ctx.userId,
      excludeDeleted: true,
    });
    const built = buildDocumentRetrievalQuery(authorization, input);
    try {
      await client.query(
        `SET LOCAL statement_timeout = ${input.statementTimeoutMs}; SET LOCAL pg_trgm.word_similarity_threshold = ${DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR}`,
      );
      const result = await client.query<{
        coverage: DocumentRetrievalCoverage;
        matches: DocumentRetrievalMatch[];
      }>(built.sql, [...built.params]);
      const row = result.rows[0];
      if (!row) throw new Error('Document retrieval returned no coverage row');
      const hasLookahead = row.matches.length > input.limit;
      const matches = row.matches.slice(0, input.limit);
      const last = matches.at(-1);
      const rawCoverage = row.coverage as DocumentRetrievalCoverage & {
        ocr_incomplete?: number;
      };
      return {
        matches,
        coverage: {
          total: rawCoverage.total,
          indexed: rawCoverage.indexed,
          pending: rawCoverage.pending,
          failed: rawCoverage.failed,
          ocrIncomplete:
            rawCoverage.ocrIncomplete ?? rawCoverage.ocr_incomplete ?? 0,
        },
        nextCursor:
          hasLookahead && last
            ? encodeDocumentRetrievalCursor({
                rrfScore: last.rrfScore,
                documentVersionId: last.documentVersionId,
                chunkIndex: last.chunkIndex,
              })
            : null,
        expansionCount: built.expansionCount,
        truncatedExpansions: built.truncatedExpansions,
      };
    } catch (error) {
      if (isStatementTimeout(error))
        throw new DocumentRetrievalTimeoutError({ cause: error });
      throw error;
    }
  }
}
