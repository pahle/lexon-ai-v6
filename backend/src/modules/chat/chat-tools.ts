import { z } from 'zod';
import {
  AskUserToolInputSchema,
  DeadlineCalculatorToolInputSchema,
  RenameChatToolInputSchema,
  DOCUMENT_READ_TOOL_MAX_RESULT_BYTES,
  DocumentListToolInputSchema,
  DocumentToolListItemSchema,
  FindInDocumentToolInputSchema,
  FindInDocumentToolResultSchema,
  ReadChunkToolInputSchema,
  ReadDocumentsToolInputSchema,
  ReadDocumentsToolResultSchema,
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

const uploadReferenceShapeSchema = z.array(
  z.looseObject({
    uploadSessionId: z.uuid(),
    fileId: z.uuid(),
    documentVersionId: z.uuid().optional(),
  }),
);

function configuredAttachmentInputs(resolvedConfig: unknown): {
  readonly versionIds: string[];
  readonly uploadReferences: readonly {
    readonly uploadSessionId: string;
    readonly fileId: string;
    readonly documentVersionId?: string | undefined;
  }[];
} {
  const uploads = uploadReferenceShapeSchema.safeParse(
    record(resolvedConfig).documentUploads,
  );
  return {
    versionIds: configuredDocumentVersionIds(resolvedConfig),
    uploadReferences: uploads.success ? uploads.data : [],
  };
}

async function resolveUploadReferenceVersionIds(
  tenant: TenantSession,
  references: readonly {
    readonly uploadSessionId: string;
    readonly fileId: string;
    readonly documentVersionId?: string | undefined;
  }[],
): Promise<string[]> {
  const missing = [
    ...new Map(
      references
        .filter((reference) => reference.documentVersionId === undefined)
        .map((reference) => [
          `${reference.uploadSessionId}:${reference.fileId}`,
          reference,
        ]),
    ).values(),
  ];
  if (missing.length === 0) return [];
  const { client, ctx } = requireSession(tenant);
  const values = missing
    .map((_, index) => `($${index * 2 + 2}::uuid,$${index * 2 + 3}::uuid)`)
    .join(',');
  const result = await client.query<{ resulting_version_id: string | null }>(
    `SELECT f.resulting_version_id
     FROM app.document_upload_session_files f
     JOIN (VALUES ${values}) AS refs(session_id,file_id)
       ON refs.session_id=f.session_id AND refs.file_id=f.id
     WHERE f.org_id=$1 AND f.resulting_version_id IS NOT NULL`,
    [
      ctx.orgId,
      ...missing.flatMap((reference) => [
        reference.uploadSessionId,
        reference.fileId,
      ]),
    ],
  );
  return result.rows.flatMap((row) =>
    row.resulting_version_id ? [row.resulting_version_id] : [],
  );
}

async function documentIdsForVersions(
  tenant: TenantSession,
  versionIds: readonly string[],
): Promise<string[]> {
  if (versionIds.length === 0) return [];
  const { client, ctx } = requireSession(tenant);
  const result = await client.query<{ document_id: string }>(
    `SELECT DISTINCT document_id FROM app.document_versions
     WHERE org_id=$1 AND id=ANY($2::uuid[])`,
    [ctx.orgId, versionIds],
  );
  return result.rows.map((row) => row.document_id);
}

async function documentToolScope(tenant: TenantSession, runId: string) {
  const run = await runs.find(tenant, runId);
  if (!run) return null;
  const chatId = runChatId(run.resolvedConfig);
  const { client } = requireSession(tenant);
  let matterId: string | null = null;
  const configs: unknown[] = [run.resolvedConfig];
  if (chatId) {
    const chat = await client.query<{ project_id: string | null }>(
      'SELECT project_id FROM app.chats WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL',
      [run.orgId, chatId],
    );
    matterId = chat.rows[0]?.project_id ?? null;
    const earlier = await client.query<{ resolved_config: unknown }>(
      `SELECT r.resolved_config
       FROM app.chat_runs cr
       JOIN app.ai_runs r ON r.org_id=cr.org_id AND r.id=cr.run_id
       WHERE cr.org_id=$1 AND cr.chat_id=$2 AND cr.run_id<>$3`,
      [run.orgId, chatId, runId],
    );
    configs.push(...earlier.rows.map((row) => row.resolved_config));
  }
  const versionIds = new Set<string>();
  const uploadReferences: Array<{
    uploadSessionId: string;
    fileId: string;
    documentVersionId?: string | undefined;
  }> = [];
  for (const config of configs) {
    const configured = configuredAttachmentInputs(config);
    for (const id of configured.versionIds) versionIds.add(id);
    uploadReferences.push(...configured.uploadReferences);
    for (const reference of configured.uploadReferences)
      if (reference.documentVersionId) versionIds.add(reference.documentVersionId);
  }
  for (const id of await resolveUploadReferenceVersionIds(tenant, uploadReferences))
    versionIds.add(id);
  const attachedVersionIds = [...versionIds];
  const attachedDocumentIds = await documentIdsForVersions(
    tenant,
    attachedVersionIds,
  );
  let matterDocumentIds: string[] = [];
  if (matterId) {
    const matterDocuments = await client.query<{ id: string }>(
      `SELECT id FROM app.documents
       WHERE org_id=$1 AND project_id=$2 AND deleted_at IS NULL`,
      [run.orgId, matterId],
    );
    matterDocumentIds = matterDocuments.rows.map((row) => row.id);
  }
  return {
    matterId,
    attachedVersionIds,
    documentIds: await subagentDocumentIds(tenant, runId),
    runSearchDocumentIds: [
      ...new Set([...matterDocumentIds, ...attachedDocumentIds]),
    ],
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
  readonly logicalPage: number;
  readonly logicalParagraph: number;
  readonly logicalChar: number;
  readonly nextLogicalPage: number | null;
  readonly nextLogicalParagraph: number | null;
  readonly nextLogicalChar: number | null;
  readonly nextChunkIndex: number | null;
}
interface ControlledReadRow {
  readonly found: boolean;
  readonly current?: boolean;
  readonly documentId?: string;
  readonly documentVersionId?: string | undefined;
  readonly versionNumber?: number;
  readonly displayName?: string;
  readonly mediaType?: string;
  readonly status?: string;
  readonly pageCount?: number | null;
  readonly chunks?: ControlledReadChunk[];
}

interface PreparedDocumentRead {
  readonly item: {
    readonly documentVersionId: string;
    readonly continuationToken?: string | undefined;
  };
  readonly position: ReturnType<typeof decodeDocumentReadContinuation>;
  readonly row: ControlledReadRow;
  readonly chunks: readonly ControlledReadChunk[];
  readonly positionKind: 'page' | 'chunk';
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

async function freshReadVersionIds(
  tenant: TenantSession,
  runId: string,
  excludeOperationId: string,
): Promise<ReadonlySet<string>> {
  const { client, ctx } = requireSession(tenant);
  const result = await client.query<{ args: unknown; result: unknown }>(
    `SELECT args,result FROM app.ai_operations
     WHERE org_id=$1 AND run_id=$2 AND id<>$3 AND tool_name='read_documents'
       AND status='succeeded'`,
    [ctx.orgId, runId, excludeOperationId],
  );
  const read = new Set<string>();
  for (const row of result.rows) {
    const args = record(row.args).documents;
    const documents = record(row.result).documents;
    if (!Array.isArray(args) || !Array.isArray(documents)) continue;
    const returned = new Set(
      documents
        .map((document) => record(document).documentVersionId)
        .filter((id): id is string => typeof id === 'string'),
    );
    for (const item of args) {
      const itemRecord = record(item);
      const versionId = itemRecord.documentVersionId;
      if (
        typeof versionId === 'string' &&
        itemRecord.continuationToken === undefined &&
        returned.has(versionId)
      )
        read.add(versionId);
    }
  }
  return read;
}

function continuationAt(
  documentVersionId: string,
  positionKind: 'page' | 'chunk',
  keys: {
    readonly pageKey: number;
    readonly paragraphKey: number;
    readonly charKey: number;
    readonly chunkIndex: number;
  },
  byteOffset: number,
) {
  const page =
    positionKind === 'page' && keys.pageKey < 2_147_483_647
      ? keys.pageKey
      : null;
  return {
    token: encodeDocumentReadContinuation({
      documentVersionId,
      pageKey: keys.pageKey,
      paragraphKey: keys.paragraphKey,
      charKey: keys.charKey,
      chunkIndex: keys.chunkIndex,
      positionKind,
      byteOffset,
    }),
    label:
      positionKind === 'page'
        ? `page ${page ?? 1}`
        : `chunk ${keys.chunkIndex + 1}`,
    positionKind,
    page,
    chunkIndex: positionKind === 'chunk' ? keys.chunkIndex : null,
  };
}

function keyOfChunk(chunk: ControlledReadChunk) {
  return {
    pageKey: chunk.logicalPage,
    paragraphKey: chunk.logicalParagraph,
    charKey: chunk.logicalChar,
    chunkIndex: chunk.chunkIndex,
  };
}
function keyAfterChunk(chunk: ControlledReadChunk) {
  if (
    chunk.nextLogicalPage === null ||
    chunk.nextLogicalParagraph === null ||
    chunk.nextLogicalChar === null ||
    chunk.nextChunkIndex === null
  )
    return null;
  return {
    pageKey: chunk.nextLogicalPage,
    paragraphKey: chunk.nextLogicalParagraph,
    charKey: chunk.nextLogicalChar,
    chunkIndex: chunk.nextChunkIndex,
  };
}

function segmentFor(
  documentVersionId: string,
  chunk: ControlledReadChunk,
  byteStart: number,
  byteEnd: number,
) {
  const anchor = anchorAttributes(chunk.anchor);
  return {
    chunkRef: { documentVersionId, chunkIndex: chunk.chunkIndex },
    pageStart: positiveInteger(anchor.pageStart) ?? positiveInteger(chunk.pageNo),
    pageEnd:
      positiveInteger(anchor.pageEnd) ??
      positiveInteger(anchor.pageStart) ??
      positiveInteger(chunk.pageNo),
    paragraphStart: anchor.paragraphStart,
    paragraphEnd: anchor.paragraphEnd,
    text: utf8BytePrefix(chunk.text, byteStart, byteEnd),
  };
}

const readDocumentsTool: ReadToolDefinition = {
  id: 'read_documents',
  version: 1,
  kind: 'read',
  pauseKind: null,
  inputSchema: ReadDocumentsToolInputSchema,
  timeoutMs: 5_000,
  maxResultBytes: DOCUMENT_READ_TOOL_MAX_RESULT_BYTES,
  capabilities: ['documents.retrieve'],
  async execute(input, context) {
    const unavailableBase: Array<{ documentVersionId: string; reason: string }> = [];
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
      const alreadyRead = await freshReadVersionIds(
        context.tenant,
        context.runId,
        context.operationId,
      );
      const prepared: PreparedDocumentRead[] = [];
      for (const [index, item] of args.documents.entries()) {
        const position = positions[index] ?? null;
        if (!item.continuationToken && alreadyRead.has(item.documentVersionId)) {
          unavailableBase.push({
            documentVersionId: item.documentVersionId,
            reason: 'already_read',
          });
          continue;
        }
        const result = await client.query<{ result: ControlledReadRow }>(
          'SELECT ops.document_tool_read($1,$2,$3,$4,$5,$6,$7,$8) AS result',
          [
            item.documentVersionId,
            position?.pageKey ?? null,
            position?.paragraphKey ?? null,
            position?.charKey ?? null,
            position?.chunkIndex ?? null,
            scope.matterId,
            scope.attachedVersionIds,
            scope.documentIds ?? null,
          ],
        );
        const row = result.rows[0]?.result;
        if (!row?.found) {
          unavailableBase.push({ documentVersionId: item.documentVersionId, reason: 'not_found' });
          continue;
        }
        if (!row.current) {
          unavailableBase.push({
            documentVersionId: item.documentVersionId,
            reason: 'not_current_version',
          });
          continue;
        }
        if (row.status !== 'ready') {
          unavailableBase.push({
            documentVersionId: item.documentVersionId,
            reason: row.status === 'failed' || row.status === 'blocked' ? 'failed' : 'processing',
          });
          continue;
        }
        const chunks = row.chunks ?? [];
        if (chunks.length === 0) {
          unavailableBase.push({ documentVersionId: item.documentVersionId, reason: 'empty' });
          continue;
        }
        const positionKind: 'page' | 'chunk' = row.pageCount ? 'page' : 'chunk';
        if (position && position.positionKind !== positionKind)
          return invalidContinuationResult();
        if (
          position &&
          position.byteOffset >= Buffer.byteLength(chunks[0]!.text, 'utf8') &&
          position.byteOffset !== 0
        )
          return invalidContinuationResult();
        prepared.push({ item, position, row, chunks, positionKind });
      }

      const buildCandidate = (textBudget: number) => {
        const documents: unknown[] = [];
        const unavailable = unavailableBase.map((entry) => ({ ...entry }));
        const activityDocuments: unknown[] = [];
        const perDocumentBudget = Math.floor(textBudget / Math.max(prepared.length, 1));
        for (const read of prepared) {
          const segments: unknown[] = [];
          const consumed: ControlledReadChunk[] = [];
          let used = 0;
          let continuation: unknown = null;
          for (const [chunkPosition, chunk] of read.chunks.entries()) {
            const byteStart = chunkPosition === 0 ? (read.position?.byteOffset ?? 0) : 0;
            const chunkBytes = Buffer.byteLength(chunk.text, 'utf8');
            const remaining = perDocumentBudget - used;
            if (remaining <= 0) {
              continuation = continuationAt(
                read.item.documentVersionId,
                read.positionKind,
                keyOfChunk(chunk),
                0,
              );
              break;
            }
            const available = chunkBytes - byteStart;
            const take = Math.min(available, remaining);
            if (take > 0) {
              segments.push(
                segmentFor(
                  read.item.documentVersionId,
                  chunk,
                  byteStart,
                  byteStart + take,
                ),
              );
              consumed.push(chunk);
              used += take;
            }
            const end = byteStart + take;
            if (end < chunkBytes) {
              continuation = continuationAt(
                read.item.documentVersionId,
                read.positionKind,
                keyOfChunk(chunk),
                end,
              );
              break;
            }
            if (chunkPosition === read.chunks.length - 1) {
              const nextKeys = keyAfterChunk(chunk);
              if (nextKeys)
                continuation = continuationAt(
                  read.item.documentVersionId,
                  read.positionKind,
                  nextKeys,
                  0,
                );
            }
          }
          if (segments.length === 0) {
            unavailable.push({
              documentVersionId: read.item.documentVersionId,
              reason: 'budget_exhausted',
            });
            continue;
          }
          const rangeLabel = readRangeLabel(read.positionKind, consumed);
          documents.push({
            documentId: read.row.documentId,
            documentVersionId: read.row.documentVersionId,
            versionNumber: read.row.versionNumber,
            displayName: read.row.displayName,
            segments,
            positionKind: read.positionKind,
            rangeLabel,
            continuation,
          });
          activityDocuments.push({
            documentVersionId: read.item.documentVersionId,
            displayName: read.row.displayName,
            positionKind: read.positionKind,
            rangeLabel,
            continued: read.item.continuationToken !== undefined,
          });
        }
        const status =
          unavailable.length === 0 && documents.length > 0
            ? 'ok'
            : documents.length > 0
              ? 'partial'
              : 'error';
        const contract = {
          status,
          documents,
          unavailable,
        };
        return {
          contract,
          payload: {
            ...contract,
            activity: {
              operationId: context.operationId,
              state: unavailable.length === 0 ? 'done' : 'error',
              documents: activityDocuments,
            },
          },
        };
      };

      // The run budget is denominated in tokens while tool results are byte
      // capped. Four UTF-8 bytes per token is the conservative planning
      // conversion used by the context providers; the hard 24 KiB tool cap
      // still bounds the result independently of the remaining run budget.
      const remainingTokenBytes = Math.max(
        0,
        (context.remainingBudgetTokens ?? DOCUMENT_READ_TOOL_MAX_RESULT_BYTES) * 4,
      );
      const outputBudget = Math.min(
        DOCUMENT_READ_TOOL_MAX_RESULT_BYTES,
        remainingTokenBytes,
      );
      let best = buildCandidate(0);
      let low = 0;
      let high = outputBudget;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const candidate = buildCandidate(middle);
        const bytes = Buffer.byteLength(JSON.stringify(candidate.payload), 'utf8');
        if (bytes <= outputBudget) {
          best = candidate;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      const contract = ReadDocumentsToolResultSchema.parse(best.contract);
      return { ...contract, activity: best.payload.activity };
    } catch {
      return {
        status: 'error',
        documents: [],
        unavailable: unavailableBase,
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
        return FindInDocumentToolResultSchema.parse({
          status: 'error',
          documentId: null,
          documentVersionId: args.documentVersionId,
          displayName: null,
          phrase: args.phrase,
          matches: [],
          error: { kind: 'not_found', message: 'Document not found' },
        });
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
      const contract = FindInDocumentToolResultSchema.parse({
        status: 'ok',
        documentId: row.documentId,
        documentVersionId: row.documentVersionId,
        displayName: row.displayName,
        phrase: args.phrase,
        matches: row.matches,
      });
      return {
        ...contract,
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
      if (!args) throw new Error('Document find input invalid');
      return FindInDocumentToolResultSchema.parse({
        status: 'error',
        documentId: null,
        documentVersionId: args.documentVersionId,
        displayName: null,
        phrase: args.phrase,
        matches: [],
        error: { kind: 'unavailable', message: 'Document find unavailable' },
      });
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
      const toolScope = await documentToolScope(context.tenant, context.runId);
      const delegatedDocumentIds = toolScope?.documentIds;
      const documentIds = args.scope
        ? delegatedDocumentIds
        : (delegatedDocumentIds ?? toolScope?.runSearchDocumentIds);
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
          scopeLabel: args.scope ?? (toolScope?.matterId ? 'matter' : 'all_accessible'),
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
