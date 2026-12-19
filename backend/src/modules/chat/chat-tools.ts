import { z } from 'zod';
import {
  AskUserToolInputSchema,
  DeadlineCalculatorToolInputSchema,
  RenameChatToolInputSchema,
  DOCUMENT_READ_CONTINUATION_MAX_BYTES,
  DocumentListToolInputSchema,
  DocumentToolListItemSchema,
  FindInDocumentToolInputSchema,
  ReadChunkToolInputSchema,
  ReadDocumentsToolInputSchema,
  SearchDocumentsToolInputSchema,
  type ChatSearchQueryInterpretation,
} from '@lexon/contracts';
import {
  AiRunRepository,
  ChatRepository,
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import { executeDeadlineCalculation } from './deadline-calculator.js';
import {
  DocumentRetrievalInputError,
  DocumentRetrievalService,
  DocumentRetrievalTimeoutError,
  type DocumentChunkRead,
  type DocumentRetrievalMatch,
} from '../documents/index.js';
import { proposeMemoryTool } from '../memory/index.js';
import {
  decodeDocumentReadContinuation,
  encodeDocumentReadContinuation,
  utf8BytePrefix,
} from '../documents/index.js';
import type {
  PauseToolDefinition,
  ReadToolDefinition,
  ToolDefinition,
  TransactionalWriteToolDefinition,
} from './run-contracts.js';

// The three F5 production tools (spec §10). `ask_user` is a pure pause tool —
// the stored decision is its result, so it has no execute. `rename_chat` is
// an approval-gated transactional write; on approve it renames the chat that
// started the run inside the step commit transaction.

const runs = new AiRunRepository();
const chats = new ChatRepository();
const documentRetrieval = new DocumentRetrievalService();

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function runChatId(resolvedConfig: unknown): string | null {
  const resources = record(resolvedConfig).resourceIds;
  if (!Array.isArray(resources)) return null;
  const chatId = resources[0];
  return typeof chatId === 'string' ? chatId : null;
}

function integerAttribute(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : null;
}

function anchorAttributes(anchor: unknown): {
  readonly pageStart: number | null;
  readonly pageEnd: number | null;
  readonly paragraphStart: number | null;
  readonly paragraphEnd: number | null;
} {
  const record =
    anchor !== null && typeof anchor === 'object' && !Array.isArray(anchor)
      ? (anchor as Record<string, unknown>)
      : {};
  return {
    pageStart: integerAttribute(record.pageStart),
    pageEnd: integerAttribute(record.pageEnd),
    paragraphStart: integerAttribute(record.paragraphStart),
    paragraphEnd: integerAttribute(record.paragraphEnd),
  };
}

function snippet(text: string): string {
  const codePoints = [...text];
  return codePoints.length <= 700
    ? text
    : `${codePoints.slice(0, 700).join('')}…`;
}

function retrievalMatchResult(match: DocumentRetrievalMatch) {
  const anchor = anchorAttributes(match.anchor);
  const pageStart = positiveInteger(anchor.pageStart) ?? positiveInteger(match.pageNo);
  const pageEnd = positiveInteger(anchor.pageEnd) ?? pageStart;
  const score = Number(match.rrfScore);
  return {
    citation: {
      documentId: match.documentId,
      documentVersionId: match.documentVersionId,
      chunkIndex: match.chunkIndex,
      displayName: match.displayName,
      pageStart,
      pageEnd,
      paragraphStart: anchor.paragraphStart,
      paragraphEnd: anchor.paragraphEnd,
    },
    excerpt: snippet(match.text),
    score: Number.isFinite(score) && score >= 0 ? score : 0,
  };
}

function chunkResult(chunk: DocumentChunkRead) {
  const anchor = anchorAttributes(chunk.anchor);
  return {
    chunkRef: {
      documentVersionId: chunk.documentVersionId,
      chunkIndex: chunk.chunkIndex,
    },
    text: chunk.text,
    pageNo: chunk.pageNo,
    ...anchor,
    ocrLowConfidence: chunk.ocrLowConfidence,
  };
}

function retrievalArmStats(matches: readonly DocumentRetrievalMatch[]) {
  return {
    fullText: matches.filter((match) => match.ftsRank !== null).length,
    trigram: matches.filter((match) => match.trigramRank !== null).length,
  };
}

function searchActivityShape(input: {
  readonly scopeLabel:
    | 'all_accessible'
    | 'matter'
    | 'personal_library'
    | 'firm_library'
    | 'document';
  readonly matchCount: number;
  readonly coverage: unknown;
  readonly armStats: { readonly fullText: number; readonly trigram: number };
  readonly errorCategory: 'invalid_input' | 'timeout' | 'unavailable' | null;
  readonly queryText: string | null;
  readonly interpretation: ChatSearchQueryInterpretation | null;
}) {
  return input;
}

const scopedDocumentIdsSchema = z.array(z.uuid()).max(32);

/** Validates the durable delegation row for a depth-one child. Null means an
 * unscoped child; an array (including empty) is the SQL-enforced document-id
 * scope for every document retrieval/read in that child. */
async function subagentDocumentIds(
  tenant: TenantSession,
  runId: string,
): Promise<string[] | undefined> {
  const run = await runs.find(tenant, runId);
  if (!run || run.depth !== 1) return undefined;
  const { client } = requireSession(tenant);
  const result = await client.query<{ document_ids: unknown }>(
    `SELECT document_ids FROM app.ai_delegations
     WHERE org_id=$1 AND child_run_id=$2`,
    [run.orgId, runId],
  );
  const value = result.rows[0]?.document_ids;
  if (value === null || value === undefined) return undefined;
  const parsed = scopedDocumentIdsSchema.safeParse(value);
  return parsed.success ? [...parsed.data] : [];
}

function retrievalError(category: 'invalid_input' | 'timeout' | 'unavailable') {
  return {
    status: 'error',
    error: { category },
    matches: [],
    coverage: null,
    nextPage: null,
    activity: searchActivityShape({
      scopeLabel: 'all_accessible',
      matchCount: 0,
      coverage: null,
      armStats: { fullText: 0, trigram: 0 },
      errorCategory: category,
      queryText: null,
      interpretation: null,
    }),
  };
}

function readChunkError(category: 'invalid_input' | 'timeout' | 'unavailable') {
  return { status: 'error', error: { category } };
}

function retrievalFailure(error: unknown) {
  if (error instanceof DocumentRetrievalTimeoutError)
    return retrievalError('timeout');
  if (
    error instanceof DocumentRetrievalInputError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'ZodError')
  )
    return retrievalError('invalid_input');
  return retrievalError('unavailable');
}

function chunkFailure(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === '57014'
  )
    return readChunkError('timeout');
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'ZodError'
  )
    return readChunkError('invalid_input');
  return readChunkError('unavailable');
}


const documentVersionIdsSchema = z.array(z.uuid()).max(32);

function configuredDocumentVersionIds(resolvedConfig: unknown): string[] {
  const value = record(resolvedConfig).documentVersionIds;
  const parsed = documentVersionIdsSchema.safeParse(value);
  return parsed.success ? [...parsed.data] : [];
}

async function documentToolScope(tenant: TenantSession, runId: string) {
  const run = await runs.find(tenant, runId);
  if (!run) return null;
  const chatId = runChatId(run.resolvedConfig);
  let matterId: string | null = null;
  if (chatId) {
    const { client } = requireSession(tenant);
    const chat = await client.query<{ project_id: string | null }>(
      'SELECT project_id FROM app.chats WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL',
      [run.orgId, chatId],
    );
    matterId = chat.rows[0]?.project_id ?? null;
  }
  return {
    matterId,
    attachedVersionIds: configuredDocumentVersionIds(run.resolvedConfig),
    documentIds: await subagentDocumentIds(tenant, runId),
  };
}

function documentListError(operationId: string) {
  return {
    status: 'error',
    documents: [],
    error: { kind: 'unavailable', message: 'Document list unavailable' },
    activity: {
      operationId,
      state: 'error',
      errorKind: 'unavailable',
      documentCount: 0,
      readyCount: 0,
    },
  };
}

const listDocumentsTool: ReadToolDefinition = {
  id: 'list_documents',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: DocumentListToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    try {
      if (!context.tenant) return documentListError(context.operationId);
      DocumentListToolInputSchema.parse(input);
      const scope = await documentToolScope(context.tenant, context.runId);
      if (!scope) return documentListError(context.operationId);
      const { client } = requireSession(context.tenant);
      const result = await client.query<{ result: unknown }>(
        'SELECT ops.document_tool_list($1,$2,$3) AS result',
        [scope.matterId, scope.attachedVersionIds, scope.documentIds ?? null],
      );
      const documents = z
        .array(DocumentToolListItemSchema)
        .parse(result.rows[0]?.result ?? []);
      return {
        status: 'ok',
        documents,
        activity: {
          operationId: context.operationId,
          state: 'done',
          documentCount: documents.length,
          readyCount: documents.filter((document) => document.status === 'ready')
            .length,
        },
      };
    } catch {
      return documentListError(context.operationId);
    }
  },
};


interface ControlledReadChunk {
  readonly chunkIndex: number;
  readonly text: string;
  readonly anchor: unknown;
  readonly pageNo: number | null;
}
interface ControlledReadRow {
  readonly found: boolean;
  readonly current?: boolean;
  readonly documentId?: string;
  readonly documentVersionId?: string;
  readonly versionNumber?: number;
  readonly displayName?: string;
  readonly mediaType?: string;
  readonly status?: string;
  readonly pageCount?: number | null;
  readonly maxChunkIndex?: number | null;
  readonly chunks?: ControlledReadChunk[];
}

function positiveInteger(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0
    ? (value as number)
    : null;
}
function anchorPage(anchor: unknown): number | null {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) return null;
  return positiveInteger((anchor as Record<string, unknown>).pageStart);
}
function readRangeLabel(
  positionKind: 'page' | 'chunk',
  chunks: readonly ControlledReadChunk[],
): string {
  if (positionKind === 'page') {
    const first = anchorPage(chunks[0]?.anchor) ?? chunks[0]?.pageNo ?? 1;
    const last =
      anchorPage(chunks[chunks.length - 1]?.anchor) ??
      chunks[chunks.length - 1]?.pageNo ??
      first;
    return first === last ? `page ${first}` : `pages ${first}-${last}`;
  }
  const first = (chunks[0]?.chunkIndex ?? 0) + 1;
  const last = (chunks[chunks.length - 1]?.chunkIndex ?? 0) + 1;
  return first === last ? `chunk ${first}` : `chunks ${first}-${last}`;
}
function invalidContinuationResult() {
  return {
    status: 'error',
    documents: [],
    unavailable: [],
    error: { kind: 'invalid_continuation', message: 'Invalid continuation token' },
  };
}

// Read/find executors are implemented in the following C1 steps. Registering
// their strict input contracts here keeps tool advertisement atomic with the
// capability gate; until their controlled SQL lands they fail closed.
const readDocumentsTool: ReadToolDefinition = {
  id: 'read_documents',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: ReadDocumentsToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 270_336,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    try {
      if (!context.tenant)
        return {
          status: 'error',
          documents: [],
          unavailable: [],
          error: { kind: 'unavailable', message: 'Document read unavailable' },
        };
      const args = ReadDocumentsToolInputSchema.parse(input);
      const positions = args.documents.map((item) =>
        item.continuationToken
          ? decodeDocumentReadContinuation(
              item.continuationToken,
              item.documentVersionId,
            )
          : null,
      );
      if (
        positions.some(
          (position, index) =>
            args.documents[index]!.continuationToken !== undefined &&
            position === null,
        )
      )
        return invalidContinuationResult();
      const scope = await documentToolScope(context.tenant, context.runId);
      if (!scope)
        return {
          status: 'error',
          documents: [],
          unavailable: [],
          error: { kind: 'unavailable', message: 'Document read unavailable' },
        };
      const { client } = requireSession(context.tenant);
      const documents: unknown[] = [];
      const unavailable: unknown[] = [];
      const activityDocuments: unknown[] = [];
      for (const [index, item] of args.documents.entries()) {
        const position = positions[index];
        const startChunk = position?.nextChunkIndex ?? 0;
        const result = await client.query<{ result: ControlledReadRow }>(
          'SELECT ops.document_tool_read($1,$2,$3,$4,$5) AS result',
          [
            item.documentVersionId,
            startChunk,
            scope.matterId,
            scope.attachedVersionIds,
            scope.documentIds ?? null,
          ],
        );
        const row = result.rows[0]?.result;
        if (!row?.found) {
          unavailable.push({ documentVersionId: item.documentVersionId, reason: 'not_found' });
          continue;
        }
        if (!row.current) {
          unavailable.push({
            documentVersionId: item.documentVersionId,
            reason: 'not_current_version',
          });
          continue;
        }
        if (row.status !== 'ready') {
          unavailable.push({
            documentVersionId: item.documentVersionId,
            reason: row.status === 'failed' || row.status === 'blocked' ? 'failed' : 'processing',
          });
          continue;
        }
        const chunks = row.chunks ?? [];
        if (chunks.length === 0) {
          unavailable.push({ documentVersionId: item.documentVersionId, reason: 'empty' });
          continue;
        }
        const positionKind: 'page' | 'chunk' = row.pageCount ? 'page' : 'chunk';
        if (position && position.positionKind !== positionKind)
          return invalidContinuationResult();
        const parts: string[] = [];
        const consumed: ControlledReadChunk[] = [];
        let used = 0;
        let next: {
          nextChunkIndex: number;
          byteOffset: number;
          page: number | null;
        } | null = null;
        let stoppedWithinSqlWindow = false;
        for (const [chunkPosition, chunk] of chunks.entries()) {
          const byteStart = chunkPosition === 0 ? (position?.byteOffset ?? 0) : 0;
          const chunkBytes = Buffer.byteLength(chunk.text, 'utf8');
          const separator = parts.length > 0 ? 2 : 0;
          const remaining = DOCUMENT_READ_CONTINUATION_MAX_BYTES - used - separator;
          if (remaining <= 0) {
            stoppedWithinSqlWindow = true;
            next = {
              nextChunkIndex: chunk.chunkIndex,
              byteOffset: 0,
              page: anchorPage(chunk.anchor) ?? chunk.pageNo,
            };
            break;
          }
          const available = chunkBytes - byteStart;
          const take = Math.min(available, remaining);
          if (take > 0) {
            if (separator) parts.push('\n\n');
            parts.push(utf8BytePrefix(chunk.text, byteStart, byteStart + take));
            used += separator + take;
            consumed.push(chunk);
          }
          const finishedChunk = byteStart + take >= chunkBytes;
          if (!finishedChunk) {
            next = {
              nextChunkIndex: chunk.chunkIndex,
              byteOffset: byteStart + take,
              page: anchorPage(chunk.anchor) ?? chunk.pageNo,
            };
            break;
          }
          if (take < available || used >= DOCUMENT_READ_CONTINUATION_MAX_BYTES) {
            next = {
              nextChunkIndex: chunk.chunkIndex + 1,
              byteOffset: 0,
              page: (anchorPage(chunk.anchor) ?? chunk.pageNo ?? 0) + 1 || null,
            };
            break;
          }
          if (chunkPosition === chunks.length - 1) {
            const maxChunk = row.maxChunkIndex;
            if (maxChunk !== null && maxChunk !== undefined && chunk.chunkIndex < maxChunk)
              next = {
                nextChunkIndex: chunk.chunkIndex + 1,
                byteOffset: 0,
                page: (anchorPage(chunk.anchor) ?? chunk.pageNo ?? 0) + 1 || null,
              };
          }
        }
        if (parts.length === 0) {
          unavailable.push({ documentVersionId: item.documentVersionId, reason: 'empty' });
          continue;
        }
        if (stoppedWithinSqlWindow && consumed.length === chunks.length)
          next = null;
        const continuation = next
          ? {
              token: encodeDocumentReadContinuation({
                documentVersionId: item.documentVersionId,
                nextChunkIndex: next.nextChunkIndex,
                positionKind,
                byteOffset: next.byteOffset,
              }),
              label:
                positionKind === 'page'
                  ? `page ${next.page ?? 1}`
                  : `chunk ${next.nextChunkIndex + 1}`,
              positionKind,
              page: positionKind === 'page' ? next.page : null,
              chunkIndex: positionKind === 'chunk' ? next.nextChunkIndex : null,
            }
          : null;
        const rangeLabel = readRangeLabel(positionKind, consumed);
        documents.push({
          documentId: row.documentId,
          documentVersionId: row.documentVersionId,
          versionNumber: row.versionNumber,
          displayName: row.displayName,
          text: parts.join(''),
          positionKind,
          rangeLabel,
          continuation,
        });
        activityDocuments.push({
          documentVersionId: item.documentVersionId,
          displayName: row.displayName,
          positionKind,
          rangeLabel,
          continued: item.continuationToken !== undefined,
        });
      }
      return {
        status:
          unavailable.length === 0
            ? 'ok'
            : documents.length > 0
              ? 'partial'
              : 'error',
        documents,
        unavailable,
        activity: {
          operationId: context.operationId,
          state: unavailable.length === 0 ? 'done' : 'error',
          documents: activityDocuments,
        },
      };
    } catch {
      return {
        status: 'error',
        documents: [],
        unavailable: [],
        error: { kind: 'unavailable', message: 'Document read unavailable' },
      };
    }
  },
};

const findInDocumentTool: ReadToolDefinition = {
  id: 'find_in_document',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: FindInDocumentToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    let args: ReturnType<typeof FindInDocumentToolInputSchema.parse> | null = null;
    try {
      args = FindInDocumentToolInputSchema.parse(input);
      if (!context.tenant) throw new Error('tenant unavailable');
      const scope = await documentToolScope(context.tenant, context.runId);
      if (!scope) throw new Error('scope unavailable');
      const { client } = requireSession(context.tenant);
      const result = await client.query<{
        result:
          | {
              found: false;
            }
          | {
              found: true;
              current: boolean;
              documentId: string;
              documentVersionId: string;
              displayName: string;
              matches: unknown[];
            };
      }>('SELECT ops.document_tool_find($1,$2,$3,$4,$5,$6) AS result', [
        args.documentVersionId,
        args.phrase,
        args.maxMatches,
        scope.matterId,
        scope.attachedVersionIds,
        scope.documentIds ?? null,
      ]);
      const row = result.rows[0]?.result;
      if (!row?.found)
        return {
          status: 'error',
          documentId: args.documentVersionId,
          documentVersionId: args.documentVersionId,
          displayName: 'document',
          phrase: args.phrase,
          matches: [],
          error: { kind: 'not_found', message: 'Document not found' },
        };
      if (!row.current)
        return {
          status: 'error',
          documentId: row.documentId,
          documentVersionId: row.documentVersionId,
          displayName: row.displayName,
          phrase: args.phrase,
          matches: [],
          error: { kind: 'not_current_version', message: 'Document version is not current' },
        };
      return {
        status: 'ok',
        documentId: row.documentId,
        documentVersionId: row.documentVersionId,
        displayName: row.displayName,
        phrase: args.phrase,
        matches: row.matches,
        activity: {
          operationId: context.operationId,
          state: 'done',
          documentVersionId: row.documentVersionId,
          displayName: row.displayName,
          phrase: args.phrase,
          matchCount: row.matches.length,
        },
      };
    } catch {
      const versionId =
        args?.documentVersionId ?? '00000000-0000-4000-8000-000000000000';
      return {
        status: 'error',
        documentId: versionId,
        documentVersionId: versionId,
        displayName: 'document',
        phrase: args?.phrase ?? 'x',
        matches: [],
        error: { kind: 'unavailable', message: 'Document find unavailable' },
      };
    }
  },
};

const searchDocumentsTool: ReadToolDefinition = {
  id: 'search_documents',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: SearchDocumentsToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    try {
      if (!context.tenant) return retrievalError('unavailable');
      const args = SearchDocumentsToolInputSchema.parse(input);
      const documentIds = await subagentDocumentIds(
        context.tenant,
        context.runId,
      );
      const page = await documentRetrieval.search(context.tenant, {
        query: args.query,
        ...(documentIds ? { documentIds } : { documentIds: undefined }),
        ...(args.scope ? { scope: args.scope } : {}),
        ...(args.matterId ? { matterId: args.matterId } : {}),
        ...(args.documentId ? { documentId: args.documentId } : {}),
        ...(args.page ? { cursor: args.page } : {}),
      });
      return {
        status: 'ok',
        matches: page.matches.map(retrievalMatchResult),
        // Coverage honesty is the contract boundary: pass the service's exact
        // counts through without rounding, omitting, or inferring success.
        coverage: page.coverage,
        nextPage: page.nextCursor,
        expansionCount: page.expansionCount,
        truncatedExpansions: page.truncatedExpansions,
        activity: searchActivityShape({
          scopeLabel: args.scope ?? 'all_accessible',
          matchCount: page.matches.length,
          coverage: page.coverage,
          armStats: retrievalArmStats(page.matches),
          errorCategory: null,
          queryText: args.query,
          interpretation: page.interpretation,
        }),
      };
    } catch (error) {
      return retrievalFailure(error);
    }
  },
};

const readChunkTool: ReadToolDefinition = {
  id: 'read_chunk',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: ReadChunkToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    try {
      if (!context.tenant) return readChunkError('unavailable');
      const args = ReadChunkToolInputSchema.parse(input);
      const documentIds = await subagentDocumentIds(
        context.tenant,
        context.runId,
      );
      const target = await documentRetrieval.readChunk(context.tenant, {
        ...args.chunkRef,
        ...(documentIds ? { documentIds } : { documentIds: undefined }),
      });
      // Missing and unauthorized are deliberately indistinguishable, and no
      // neighbor read happens unless the target itself is visible.
      if (!target) return { status: 'not_found' };
      const neighbors: { before?: unknown; after?: unknown } = {};
      if (args.includeNeighbors) {
        if (args.chunkRef.chunkIndex > 0) {
          const before = await documentRetrieval.readChunk(context.tenant, {
            documentVersionId: args.chunkRef.documentVersionId,
            chunkIndex: args.chunkRef.chunkIndex - 1,
            ...(documentIds ? { documentIds } : { documentIds: undefined }),
          });
          if (before) neighbors.before = chunkResult(before);
        }
        const after = await documentRetrieval.readChunk(context.tenant, {
          documentVersionId: args.chunkRef.documentVersionId,
          chunkIndex: args.chunkRef.chunkIndex + 1,
          ...(documentIds ? { documentIds } : { documentIds: undefined }),
        });
        if (after) neighbors.after = chunkResult(after);
      }
      return { status: 'ok', chunk: chunkResult(target), neighbors };
    } catch (error) {
      return chunkFailure(error);
    }
  },
};

const askUserTool: PauseToolDefinition = {
  id: 'ask_user',
  version: 1,
  kind: 'pause',
  interaction: 'question',
  pauseKind: 'question',
  idempotency: { mode: 'transactional' },
  inputSchema: AskUserToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['chat.ask'],
  maxPerRun: 2,
};

const deadlineCalculatorTool: ReadToolDefinition = {
  id: 'deadline_calculator',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: DeadlineCalculatorToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['chat.deadline'],
  execute: (input) => executeDeadlineCalculation(input),
};

const renameChatTool: TransactionalWriteToolDefinition = {
  id: 'rename_chat',
  version: 1,
  kind: 'write',
  pauseKind: 'approval',
  idempotency: { mode: 'transactional' },
  inputSchema: RenameChatToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: 16_384,
  capabilities: ['chat.rename'],
  async execute(
    input: unknown,
    context: { runId: string; tenant: TenantSession },
  ) {
    const args = RenameChatToolInputSchema.parse(input);
    const run = await runs.find(context.tenant, context.runId);
    const chatId = run ? runChatId(run.resolvedConfig) : null;
    if (!chatId) throw new Error('AI run chat unavailable');
    const chat = await chats.lockLive(context.tenant, chatId);
    if (!chat) throw new Error('AI run chat unavailable');
    if (!(await chats.rename(context.tenant, chatId, args.newTitle)))
      throw new Error('AI chat rename refused');
    return { renamed: true, previousTitle: chat.title };
  },
};

export const CHAT_TOOLS: readonly ToolDefinition[] = Object.freeze([
  askUserTool,
  deadlineCalculatorTool,
  listDocumentsTool,
  readDocumentsTool,
  findInDocumentTool,
  searchDocumentsTool,
  readChunkTool,
  renameChatTool,
  proposeMemoryTool,
]);
