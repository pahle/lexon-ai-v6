import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { DocumentRetrievalService } from '../documents/index.js';
import type { RunActor } from '../identity-access/index.js';
import { DOCUMENTS_CONTEXT_ID } from './chat-profiles.js';
import type { ContextPiece, ContextProvider } from './run-contracts.js';
import type {
  DocumentContextChunk,
  DocumentContextRead,
} from '../documents/retrieval/document-retrieval.service.js';

/** Reserve room for the provider's fixed introduction and per-chunk anchor
 * markers. The final serialized piece is checked against the full byte budget
 * again below; this reserve only decides how much raw chunk text SQL may
 * return before the provider chooses the retrieval path. */
const DOCUMENT_MARKER_RESERVE_BYTES = 4_096;

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function anchorRecord(anchor: unknown): Record<string, unknown> {
  return anchor !== null && typeof anchor === 'object' && !Array.isArray(anchor)
    ? (anchor as Record<string, unknown>)
    : {};
}

function chunkMarker(chunk: DocumentContextChunk): string {
  const anchor = anchorRecord(chunk.anchor);
  const attributes = [`chunkIndex="${chunk.chunkIndex}"`];
  const pageStart = positiveInteger(anchor.pageStart)
    ? anchor.pageStart
    : positiveInteger(chunk.pageNo)
      ? chunk.pageNo
      : null;
  const pageEnd = positiveInteger(anchor.pageEnd)
    ? anchor.pageEnd
    : pageStart;
  if (pageStart !== null) attributes.push(`pageStart="${pageStart}"`);
  if (pageEnd !== null) attributes.push(`pageEnd="${pageEnd}"`);
  for (const key of ['paragraphStart', 'paragraphEnd'] as const) {
    const value = anchor[key];
    if (positiveInteger(value)) attributes.push(`${key}="${value}"`);
  }
  return `[document-chunk ${attributes.join(' ')}]`;
}

function composeDocumentText(
  chunks: readonly DocumentContextChunk[],
): string {
  const body = chunks
    .map((chunk) => `${chunkMarker(chunk)}\n${chunk.text}`)
    .join('\n\n');
  return [
    'Selected document transcript. Chunk overlap may repeat text; use the chunkIndex, page, and paragraph attributes as citation locations.',
    body,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function complete(
  payload: DocumentContextRead,
  maxBytes: number,
): payload is DocumentContextRead & {
  chunks: readonly DocumentContextChunk[];
} {
  if (payload.totalChunks < 1 || payload.chunks.length !== payload.totalChunks)
    return false;
  if (payload.returnedChunks !== payload.totalChunks) return false;
  if (payload.totalBytes > maxBytes || payload.returnedBytes > maxBytes)
    return false;
  const textBytes = payload.chunks.reduce(
    (sum, chunk) => sum + Buffer.byteLength(chunk.text, 'utf8'),
    0,
  );
  return (
    textBytes === payload.totalBytes &&
    payload.returnedBytes === payload.totalBytes
  );
}

/**
 * F8 §S7 path selector: exactly one composer-selected, still-visible ready
 * document whose complete ordered text fits the provider byte budget is emitted
 * as one context piece. Every other shape emits nothing, which is the retrieval
 * path — the model then uses search_documents/read_chunk. The executor fences
 * this piece through the existing canonical untrusted-context renderer.
 */
@Injectable()
export class DocumentsContextProvider implements ContextProvider {
  readonly id = DOCUMENTS_CONTEXT_ID;
  readonly version = 1;
  private readonly retrieval = new DocumentRetrievalService();

  constructor(private readonly database: TenantDatabase) {}

  async collect(args: {
    readonly actor: RunActor;
    readonly runId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly budget: number;
  }): Promise<ContextPiece[]> {
    if (
      !Number.isSafeInteger(args.budget) ||
      args.budget < 1 ||
      typeof args.input.prompt !== 'string' ||
      !args.input.prompt.trim()
    )
      throw new Error('AI context request denied');
    const rawIds = args.input.documentVersionIds;
    if (rawIds === undefined) return [];
    if (!Array.isArray(rawIds)) throw new Error('AI context request denied');
    if (rawIds.length !== 1) return [];
    const parsedId = z.uuid().safeParse(rawIds[0]);
    if (!parsedId.success) throw new Error('AI context request denied');
    const documentVersionId = parsedId.data.toLowerCase();
    const maxBytes = Math.min(
      131_072,
      Math.max(1, args.budget - DOCUMENT_MARKER_RESERVE_BYTES),
    );
    const payload = await this.database.withTenant(
      { orgId: args.actor.orgId, userId: args.actor.userId },
      (tx) => this.retrieval.readContext(tx, { documentVersionId, maxBytes }),
    );
    if (!complete(payload, maxBytes)) return [];
    const label = `selected document ${documentVersionId}`;
    const text = composeDocumentText(payload.chunks);
    if (
      Buffer.byteLength(label, 'utf8') + Buffer.byteLength(text, 'utf8') >
      args.budget
    )
      return [];
    return [{ label, text }];
  }
}
