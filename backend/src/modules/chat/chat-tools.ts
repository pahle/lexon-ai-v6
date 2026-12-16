import { z } from 'zod';
import {
  AskUserToolInputSchema,
  DeadlineCalculatorToolInputSchema,
  RenameChatToolInputSchema,
  ReadChunkToolInputSchema,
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
  return {
    chunkRef: {
      documentVersionId: match.documentVersionId,
      chunkIndex: match.chunkIndex,
    },
    documentId: match.documentId,
    snippet: snippet(match.text),
    pageNo: match.pageNo,
    ...anchor,
    ocrLowConfidence: match.ocrLowConfidence,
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
  searchDocumentsTool,
  readChunkTool,
  renameChatTool,
  proposeMemoryTool,
]);
