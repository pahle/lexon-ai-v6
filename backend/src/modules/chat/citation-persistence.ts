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
  /** UTF-16 offset in the final stripped assistant text. */
  readonly position: number;
}

export interface CitationVerificationSnapshot {
  readonly status: 'verified' | 'unverified';
  readonly tier: CitationVerificationTier;
  readonly ocrLowConfidence: boolean;
  readonly anchor: Record<string, unknown> | null;
  readonly document?: {
    readonly documentId: string;
    readonly projectId: string | null;
    readonly title: string;
  };
}

export interface PreparedCitationMarkerReference extends CitationMarkerReference {
  /** Progressive stream verification supplies the sequence/receipt snapshot;
   * direct callers omit both and verification happens inside the commit. */
  readonly citationSeq?: number;
  readonly verification?: CitationVerificationSnapshot;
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
  readonly document?: {
    readonly documentId: string;
    readonly projectId: string | null;
    readonly title: string;
  };
}

export interface PersistedSearchActivity extends ChatSearchActivityData {
  readonly activitySeq: number;
}

interface ChunkReadRow {
  readonly text: string;
  readonly anchor: Record<string, unknown> | null;
  readonly ocr_low_confidence: boolean;
  readonly document_id: string;
  readonly project_id: string | null;
  readonly display_name: string;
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
    `SELECT c.text,c.anchor,c.ocr_low_confidence,
       d.id AS document_id,d.project_id,d.display_name
     FROM ops.document_chunk_read($1,$2) c
     JOIN app.document_versions v
       ON v.org_id=c.org_id AND v.id=c.document_version_id
     JOIN app.documents d
       ON d.org_id=v.org_id AND d.id=v.document_id
     WHERE v.status='ready'`,
    [documentVersionId, chunkIndex],
  );
  return result.rows[0] ?? null;
}

/** Reads only the target and same-version neighbor chunks needed by the
 * four-tier verifier, through the controlled author-context boundary. */
export async function verifyCitationReference(
  tx: TenantSession,
  citation: CitationMarkerReference,
): Promise<CitationVerificationSnapshot> {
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
  return {
    status: verification.status,
    tier: verification.tier,
    ocrLowConfidence: verification.ocrLowConfidence,
    anchor: chunk?.anchor ?? null,
    ...(chunk
      ? {
          document: {
            documentId: chunk.document_id,
            projectId: chunk.project_id,
            title: chunk.display_name,
          },
        }
      : {}),
  };
}

/** Progressive-stream verification lookup. Returning null means there is no
 * assistant message audience row to key the receipt to; callers degrade to
 * commit-time no-op persistence exactly like non-chat runs. */
export async function verifyMessageCitation(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly citation: CitationMarkerReference;
  },
): Promise<{
  readonly messageId: string;
  readonly verification: CitationVerificationSnapshot;
} | null> {
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return null;
  return {
    messageId,
    verification: await verifyCitationReference(tx, input.citation),
  };
}

export async function nextMessageCitationSeq(
  tx: TenantSession,
  messageId: string,
): Promise<number> {
  const { client, ctx } = requireSession(tx);
  const existing = await client.query<{ next: number | null }>(
    `SELECT COALESCE(max(citation_seq),0)+1 AS next
     FROM app.message_citations WHERE org_id=$1 AND message_id=$2`,
    [ctx.orgId, messageId],
  );
  return existing.rows[0]?.next ?? 1;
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
    readonly citations: readonly PreparedCitationMarkerReference[];
  },
): Promise<readonly PersistedCitationReceipt[]> {
  if (input.citations.length === 0) return [];
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return [];
  const { client, ctx } = requireSession(tx);
  const firstSeq = await nextMessageCitationSeq(tx, messageId);
  const receipts: PersistedCitationReceipt[] = [];
  for (const [index, citation] of input.citations.entries()) {
    const citationSeq = citation.citationSeq ?? firstSeq + index;
    const verification =
      citation.verification ?? (await verifyCitationReference(tx, citation));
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
      anchor: verification.anchor,
      position: citation.position,
      ...(verification.document ? { document: verification.document } : {}),
    };
    const inserted = await client.query(
      `INSERT INTO app.message_citations
        (org_id,message_id,citation_seq,document_version_id,chunk_index,quote,
         char_offset,status,tier,ocr_low_confidence,anchor,document_id,project_id,document_title,verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,clock_timestamp())`,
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
        receipt.document?.documentId ?? null,
        receipt.document?.projectId ?? null,
        receipt.document?.title ?? null,
      ],
    );
    if (inserted.rowCount !== 1)
      throw new Error('Message citation persistence failed');
    receipts.push(receipt);
  }
  return receipts;
}

/** Persists the categorized retrieval activity receipt. F8/S5 explicitly
 * permits the searcher-visible query text because it belongs to the chat's own
 * audience; raw SQL and retrieved chunk content remain prohibited. */
/** F11 S8: persists a web research activity receipt. The payload is the
 * wire shape minus operationId — queries/URLs are conversation content here
 * (adjudicated boundary) and never cross into observability. */
export async function persistMessageWebActivity(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly operationId: string;
    readonly kind: 'web_search' | 'web_read';
    readonly payload: Record<string, unknown>;
  },
): Promise<{ activitySeq: number } | null> {
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return null;
  const { client, ctx } = requireSession(tx);
  const inserted = await client.query<{ activity_seq: number }>(
    `INSERT INTO app.message_web_activity
      (org_id,message_id,activity_seq,operation_id,kind,payload)
     VALUES ($1,$2,
       (SELECT COALESCE(max(activity_seq),0)+1 FROM app.message_web_activity
        WHERE org_id=$1 AND message_id=$2),
       $3,$4,$5::jsonb)
     RETURNING activity_seq`,
    [
      ctx.orgId,
      messageId,
      input.operationId,
      input.kind,
      JSON.stringify(input.payload),
    ],
  );
  if (inserted.rowCount !== 1)
    throw new Error('Web activity persistence failed');
  return { activitySeq: inserted.rows[0]!.activity_seq };
}

/** F21 S5: skill tool activity receipts — same shape discipline as web
 * activity, into the dedicated message_skill_activity table (migration 0130).
 * Skill names and reference paths are conversation content: permitted here,
 * forbidden in observability. */
export async function persistMessageSkillActivity(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly operationId: string;
    readonly kind: 'skill_load' | 'skill_reference';
    readonly payload: Record<string, unknown>;
  },
): Promise<{ activitySeq: number } | null> {
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return null;
  const { client, ctx } = requireSession(tx);
  const inserted = await client.query<{ activity_seq: number }>(
    `INSERT INTO app.message_skill_activity
      (org_id,message_id,activity_seq,operation_id,kind,payload)
     VALUES ($1,$2,
       (SELECT COALESCE(max(activity_seq),0)+1 FROM app.message_skill_activity
        WHERE org_id=$1 AND message_id=$2),
       $3,$4,$5::jsonb)
     RETURNING activity_seq`,
    [
      ctx.orgId,
      messageId,
      input.operationId,
      input.kind,
      JSON.stringify(input.payload),
    ],
  );
  if (inserted.rowCount !== 1)
    throw new Error('Skill activity persistence failed');
  return { activitySeq: inserted.rows[0]!.activity_seq };
}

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
       coverage,arm_stats,error_category,query_text,interpretation)
     VALUES ($1,$2,
       (SELECT COALESCE(max(activity_seq),0)+1 FROM app.message_search_activity
        WHERE org_id=$1 AND message_id=$2),
       $3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10::jsonb)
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
      input.activity.queryText,
      input.activity.interpretation
        ? JSON.stringify(input.activity.interpretation)
        : null,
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

/** F10 §6: persists the applied-workflow receipt on the assistant message.
 * Denormalized title/scope survive later deletion of the workflow; the
 * primary key dedupes repeat applications per (message, workflow, source). */
export async function persistMessageWorkflowApplication(
  tx: TenantSession,
  input: {
    readonly runId: string;
    readonly operationId: string | null;
    readonly application: {
      readonly workflowId: string;
      readonly title: string;
      readonly scope: 'built_in' | 'organization' | 'personal';
      readonly source: 'attached' | 'tool';
    };
  },
): Promise<{
  workflowId: string;
  title: string;
  scope: 'built_in' | 'organization' | 'personal';
  source: 'attached' | 'tool';
  operationId: string | null;
} | null> {
  const messageId = await assistantMessageId(tx, input.runId);
  if (!messageId) return null;
  const { client, ctx } = requireSession(tx);
  const inserted = await client.query(
    `INSERT INTO app.message_workflow_applications
      (org_id,message_id,workflow_id,workflow_title,workflow_scope,source,operation_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (org_id,message_id,workflow_id,source) DO NOTHING
     RETURNING workflow_id`,
    [
      ctx.orgId,
      messageId,
      input.application.workflowId,
      input.application.title,
      input.application.scope,
      input.application.source,
      input.operationId,
    ],
  );
  if (!inserted.rows.length) return null; // already recorded — dedupe
  return { operationId: input.operationId, ...input.application };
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
    ...(receipt.document ? { document: receipt.document } : {}),
  };
}
