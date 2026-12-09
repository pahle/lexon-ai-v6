import type {
  ChatCitationData,
  ChatSearchActivityData,
} from '@lexon/contracts';
import {
  requireSession,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  verifyCitationQuote,
  type CitationVerificationTier,
} from './citation-verification.js';

export interface CitationMarkerReference {
  readonly documentVersionId: string;
  readonly chunkIndex: number;
  readonly quote: string;
  readonly position: number;
}

export interface PersistedCitationReceipt {
  readonly citationSeq: number;
  readonly citationId: string;
  readonly chunkRef: {
    readonly documentVersionId: string;
    readonly chunkIndex: number;
  };
  readonly quote: string;
  readonly status: 'verified' | 'unverified';
  readonly tier: CitationVerificationTier;
  readonly ocrLowConfidence: boolean;
  readonly anchor: Record<string, unknown> | null;
  readonly position: number;
}

export interface PersistedSearchActivity extends ChatSearchActivityData {
  readonly activitySeq: number;
}

interface ChunkReadRow {
  readonly text: string;
  readonly anchor: Record<string, unknown> | null;
  readonly ocr_low_confidence: boolean;
}

async function assistantMessageId(
  tx: TenantSession,
  runId: string,
): Promise<string | null> {
  const { client, ctx } = requireSession(tx);
  const result = await client.query<{ id: string }>(
    `SELECT id FROM app.chat_messages
     WHERE org_id=$1 AND run_id=$2 AND role='assistant' LIMIT 1`,
    [ctx.orgId, runId],
  );
  return result.rows[0]?.id ?? null;
}

async function readReadyChunk(
  tx: TenantSession,
  documentVersionId: string,
  chunkIndex: number,
): Promise<ChunkReadRow | null> {
  const { client } = requireSession(tx);
  const result = await client.query<ChunkReadRow>(
    `SELECT c.text,c.anchor,c.ocr_low_confidence
     FROM ops.document_chunk_read($1,$2) c
     JOIN app.document_versions v
       ON v.org_id=c.org_id AND v.id=c.document_version_id
     WHERE v.status='ready'`,
    [documentVersionId, chunkIndex],
  );
  return result.rows[0] ?? null;
}

/**
 * Verifies parsed markers through the controlled chunk-read boundary and
 * writes durable receipts in the same tenant transaction. Missing,
 * unauthorized, non-ready, and otherwise unreadable chunks all take the same
 * fail-closed unverified path; readback never re-verifies.
 */
export async function verifyAndPersistMessageCitations(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly citations: readonly CitationMarkerReference[];
  },
): Promise<readonly PersistedCitationReceipt[]> {
  if (input.citations.length === 0) return [];
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return [];
  const { client, ctx } = requireSession(tx);
  const existing = await client.query<{ next: number | null }>(
    `SELECT COALESCE(max(citation_seq),0)+1 AS next
     FROM app.message_citations WHERE org_id=$1 AND message_id=$2`,
    [ctx.orgId, messageId],
  );
  const firstSeq = existing.rows[0]?.next ?? 1;
  const receipts: PersistedCitationReceipt[] = [];
  for (const [index, citation] of input.citations.entries()) {
    const citationSeq = firstSeq + index;
    const chunk = await readReadyChunk(
      tx,
      citation.documentVersionId,
      citation.chunkIndex,
    );
    const neighbor = chunk
      ? await readReadyChunk(
          tx,
          citation.documentVersionId,
          citation.chunkIndex + 1,
        )
      : null;
    const verification = verifyCitationQuote({
      quote: citation.quote,
      chunkText: chunk?.text ?? null,
      neighborChunkText: neighbor?.text ?? null,
      ocrLowConfidence: chunk?.ocr_low_confidence ?? false,
    });
    const receipt: PersistedCitationReceipt = {
      citationSeq,
      citationId: `${messageId}:${citationSeq}`,
      chunkRef: {
        documentVersionId: citation.documentVersionId,
        chunkIndex: citation.chunkIndex,
      },
      quote: citation.quote,
      status: verification.status,
      tier: verification.tier,
      ocrLowConfidence: verification.ocrLowConfidence,
      anchor: chunk?.anchor ?? null,
      position: citation.position,
    };
    const inserted = await client.query(
      `INSERT INTO app.message_citations
        (org_id,message_id,citation_seq,document_version_id,chunk_index,quote,
         char_offset,status,tier,ocr_low_confidence,anchor,verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,clock_timestamp())`,
      [
        ctx.orgId,
        messageId,
        citationSeq,
        citation.documentVersionId,
        citation.chunkIndex,
        citation.quote,
        citation.position,
        receipt.status,
        receipt.tier,
        receipt.ocrLowConfidence,
        receipt.anchor ? JSON.stringify(receipt.anchor) : null,
      ],
    );
    if (inserted.rowCount !== 1)
      throw new Error('Message citation persistence failed');
    receipts.push(receipt);
  }
  return receipts;
}

/** Persists aggregate retrieval activity only — never the raw search query. */
export async function persistMessageSearchActivity(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly operationId: string;
    readonly activity: Omit<ChatSearchActivityData, 'operationId'>;
  },
): Promise<PersistedSearchActivity | null> {
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return null;
  const { client, ctx } = requireSession(tx);
  const inserted = await client.query<{ activity_seq: number }>(
    `INSERT INTO app.message_search_activity
      (org_id,message_id,activity_seq,operation_id,scope_label,match_count,
       coverage,arm_stats,error_category)
     VALUES ($1,$2,
       (SELECT COALESCE(max(activity_seq),0)+1 FROM app.message_search_activity
        WHERE org_id=$1 AND message_id=$2),
       $3,$4,$5,$6::jsonb,$7::jsonb,$8)
     RETURNING activity_seq`,
    [
      ctx.orgId,
      messageId,
      input.operationId,
      input.activity.scopeLabel,
      input.activity.matchCount,
      input.activity.coverage ? JSON.stringify(input.activity.coverage) : null,
      JSON.stringify(input.activity.armStats),
      input.activity.errorCategory,
    ],
  );
  const activitySeq = inserted.rows[0]?.activity_seq;
  if (typeof activitySeq !== 'number' || !Number.isSafeInteger(activitySeq))
    throw new Error('Message search activity persistence failed');
  return {
    activitySeq,
    operationId: input.operationId,
    ...input.activity,
  };
}

export function citationWireData(
  receipt: PersistedCitationReceipt,
): ChatCitationData {
  return {
    citationId: receipt.citationId,
    chunkRef: receipt.chunkRef,
    quote: receipt.quote,
    status: receipt.status,
    tier: receipt.tier,
    ocrLowConfidence: receipt.ocrLowConfidence,
    anchor: receipt.anchor,
    position: receipt.position,
  };
}
