import { z } from 'zod';
import { DocumentRetrievalScopeSchema, UuidSchema } from '@lexon/contracts';
import {
  requireSession,
  type TenantSession,
} from '../../../infrastructure/db/index.js';
import {
  compileTsqueryExpression,
  expandLegalRetrievalQuery,
  type LegalQueryInterpretation,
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
    documentIds: z.array(UuidSchema).max(32).optional(),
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
  if (normalized.includes('"')) return false;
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

export interface DocumentRetrievalCoverageDocument {
  readonly documentId: string;
  readonly displayName: string;
}
export interface DocumentRetrievalCoverage {
  readonly totalDocuments: number;
  readonly searchedDocuments: number;
  readonly processing: readonly DocumentRetrievalCoverageDocument[];
  readonly failed: readonly DocumentRetrievalCoverageDocument[];
  readonly ocrIncomplete: readonly DocumentRetrievalCoverageDocument[];
  readonly newerProcessing: readonly DocumentRetrievalCoverageDocument[];
}

export interface DocumentRetrievalMatch {
  readonly documentId: string;
  readonly displayName: string;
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
  readonly interpretation: LegalQueryInterpretation;
}

export interface DocumentChunkRead {
  readonly documentVersionId: string;
  readonly chunkIndex: number;
  readonly text: string;
  readonly anchor: unknown;
  readonly pageNo: number | null;
  readonly ocrLowConfidence: boolean;
  readonly searchConfig: string;
}

export type DocumentContextChunk = DocumentChunkRead;

export interface DocumentContextRead {
  readonly totalBytes: number;
  readonly totalChunks: number;
  readonly returnedBytes: number;
  readonly returnedChunks: number;
  readonly chunks: readonly DocumentContextChunk[];
}

const chunkInputSchema = z.strictObject({
  documentVersionId: UuidSchema,
  chunkIndex: z.number().int().min(0).max(100_000),
  documentIds: z.array(UuidSchema).max(32).optional(),
});
export type DocumentChunkReadInput = z.input<typeof chunkInputSchema>;

const contextInputSchema = z.strictObject({
  documentVersionId: UuidSchema,
  maxBytes: z.number().int().min(1).max(131_072),
});
export type DocumentContextReadInput = z.input<typeof contextInputSchema>;

const contextChunkSchema = z.strictObject({
  documentVersionId: UuidSchema,
  chunkIndex: z.number().int().min(0),
  text: z.string(),
  anchor: z.unknown(),
  pageNo: z.number().int().nullable(),
  ocrLowConfidence: z.boolean(),
  searchConfig: z.string(),
});

const contextResultSchema = z.strictObject({
  totalBytes: z.number().int().min(0),
  totalChunks: z.number().int().min(0),
  returnedBytes: z.number().int().min(0),
  returnedChunks: z.number().int().min(0),
  chunks: z.array(contextChunkSchema),
});

function emptyContextRead(): DocumentContextRead {
  return {
    totalBytes: 0,
    totalChunks: 0,
    returnedBytes: 0,
    returnedChunks: 0,
    chunks: [],
  };
}

export interface BuiltDocumentRetrievalQuery {
  readonly sql: string;
  readonly params: readonly unknown[];
  readonly expansionCount: number;
  readonly truncatedExpansions: number;
  readonly interpretation: LegalQueryInterpretation;
}

/** Builds the thin client call into the controlled retrieval boundary.
 * Expansion remains TypeScript-side and becomes parameterized tsquery leaves;
 * authorization, scope filtering, RRF fusion, coverage, and keyset pagination
 * execute inside the security-definer SQL function before chunks are read. */
export function buildDocumentRetrievalQuery(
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
  const sql = `SELECT ops.document_retrieval_search(
    ${englishQuery.sql}, ${indonesianQuery.sql},
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11
  ) AS result`;
  return {
    sql,
    params: [
      input.query,
      cursor?.rrfScore ?? null,
      cursor?.documentVersionId ?? null,
      cursor?.chunkIndex ?? null,
      input.limit,
      input.matterId ?? null,
      input.documentId ?? null,
      input.scope ?? null,
      shouldActivateDocumentRetrievalTrigram(input.query),
      DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR,
      input.documentIds ?? null,
      ...englishQuery.params,
    ],
    expansionCount: expanded.expansionCount,
    truncatedExpansions: expanded.truncatedExpansions,
    interpretation: expanded.interpretation,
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
    coverage: {
      totalDocuments: 0,
      searchedDocuments: 0,
      processing: [],
      failed: [],
      ocrIncomplete: [],
      newerProcessing: [],
    },
    nextCursor: null,
    expansionCount,
    truncatedExpansions,
    interpretation: {
      keywordCount: 0,
      articleReferenceCount: 0,
      expansions: [],
      truncatedExpansions,
    },
  };
}

/** Server-only retrieval service. It receives an already-open tenant session,
 * binds a PostgreSQL-enforced statement deadline locally to that transaction,
 * and executes the ranked search as one statement. The service never logs or
 * embeds the query text in errors. */
export class DocumentRetrievalService {
  /** Reads exactly one chunk through the controlled definer boundary. Null is
   * deliberately uniform for a missing, non-ready, or unauthorized row. */
  async readChunk(
    tx: TenantSession,
    rawInput: DocumentChunkReadInput,
  ): Promise<DocumentChunkRead | null> {
    const input = chunkInputSchema.parse(rawInput);
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return null;
    const result = await client.query<{
      document_version_id: string;
      chunk_index: number;
      text: string;
      anchor: unknown;
      page_no: number | null;
      ocr_low_confidence: boolean;
      search_config: string;
    }>('SELECT * FROM ops.document_chunk_read($1,$2,$3)', [
      input.documentVersionId,
      input.chunkIndex,
      input.documentIds ?? null,
    ]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      documentVersionId: row.document_version_id,
      chunkIndex: row.chunk_index,
      text: row.text,
      anchor: row.anchor,
      pageNo: row.page_no,
      ocrLowConfidence: row.ocr_low_confidence,
      searchConfig: row.search_config,
    };
  }

  /** Reads a ready document's ordered chunks through the controlled definer
   * boundary. Totals always describe the whole document; returned counters
   * describe the byte-capped prefix. */
  async readContext(
    tx: TenantSession,
    rawInput: DocumentContextReadInput,
  ): Promise<DocumentContextRead> {
    const input = contextInputSchema.parse(rawInput);
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return emptyContextRead();
    const result = await client.query<{ context: unknown }>(
      'SELECT ops.document_context_read($1,$2) AS context',
      [input.documentVersionId, input.maxBytes],
    );
    if (!result.rows[0]?.context) return emptyContextRead();
    return contextResultSchema.parse(result.rows[0].context);
  }

  async search(
    tx: TenantSession,
    rawInput: DocumentRetrievalSearchInput,
  ): Promise<DocumentRetrievalPage> {
    const input = parseDocumentRetrievalInput(rawInput);
    const { client, ctx } = requireSession(tx);
    if (!ctx.userId) return emptyPage();
    const built = buildDocumentRetrievalQuery(input);
    try {
      await client.query(
        `SET LOCAL statement_timeout = ${input.statementTimeoutMs}; SET LOCAL pg_trgm.word_similarity_threshold = ${DOCUMENT_RETRIEVAL_TRIGRAM_FLOOR}`,
      );
      const result = await client.query<{
        result: {
          coverage: DocumentRetrievalCoverage;
          matches: DocumentRetrievalMatch[];
        };
      }>(built.sql, [...built.params]);
      const row = result.rows[0]?.result;
      if (!row) throw new Error('Document retrieval returned no coverage row');
      const hasLookahead = row.matches.length > input.limit;
      const matches = row.matches.slice(0, input.limit);
      const last = matches.at(-1);
      return {
        matches,
        coverage: row.coverage,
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
        interpretation: built.interpretation,
      };
    } catch (error) {
      if (isStatementTimeout(error))
        throw new DocumentRetrievalTimeoutError({ cause: error });
      throw error;
    }
  }
}
