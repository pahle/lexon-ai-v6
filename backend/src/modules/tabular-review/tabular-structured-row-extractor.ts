import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { TabularCell, TabularTypedValue } from '@lexon/contracts';
import {
  requireSession,
  TenantDatabase,
  type TenantSession,
  UsageEventRepository,
} from '../../infrastructure/db/index.js';
import { DocumentRetrievalService } from '../documents/index.js';
import { verifyCitationReference } from '../chat/index.js';
import { mapProviderError } from '../../infrastructure/ai/index.js';
import { estimateInputTokens } from '../usage/index.js';
import {
  estimateTabularRun,
  TABULAR_OUTPUT_TOKENS_PER_CALL,
  TABULAR_OUTPUT_TOKENS_PER_CELL,
  TABULAR_RETRIEVAL_CONTEXT_TOKENS,
} from './tabular-review-estimator.js';
import {
  buildTabularExtractionPrompt,
  type TabularExtractionCellOutput,
  type TabularExtractionParsedCellOutput,
} from './tabular-extraction-plan.js';
import type { TabularRowExtractor } from './tabular-extraction-worker.js';
import { TabularReviewRepository } from './tabular-review.repository.js';
import type { ReviewStreamPublisher } from './tabular-review-streams.js';

export interface TabularStructuredModelCall {
  readonly model: string;
  readonly instructions: string;
  readonly messages: readonly {
    readonly role: 'user';
    readonly content: string;
  }[];
  readonly schema: z.ZodTypeAny;
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
}

export interface TabularStructuredModelResult {
  readonly output: unknown;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedInputTokens?: number | undefined;
  };
  readonly costUsd?: string | undefined;
  readonly generationId?: string | undefined;
  readonly provider?: string | undefined;
}

export interface TabularStructuredModelCaller {
  call(
    input: TabularStructuredModelCall,
  ): Promise<TabularStructuredModelResult>;
}

const RETRIEVAL_QUESTION_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'be',
  'by',
  'can',
  'does',
  'for',
  'from',
  'how',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'when',
  'where',
  'which',
  'who',
  'with',
]);

function retrievalQuery(question: string): string {
  const terms = [
    ...new Set(
      question
        .toLocaleLowerCase('en-US')
        .replace(/[\p{Punctuation}\p{Symbol}]+/gu, ' ')
        .split(/\s+/u)
        .filter(
          (term) =>
            term.length > 1 &&
            !RETRIEVAL_QUESTION_STOPWORDS.has(term) &&
            !/^\d+$/u.test(term),
        ),
    ),
  ];
  return terms.length === 0
    ? question.slice(0, 1000)
    : terms.join(' OR ').slice(0, 1000);
}

function integers(total: number, count: number, index: number): number {
  const base = Math.floor(total / count);
  return base + (index < total % count ? 1 : 0);
}

function costShare(total: string | undefined, count: number): string | null {
  if (total === undefined) return null;
  const value = Number(total) / count;
  if (!Number.isFinite(value) || value < 0) return null;
  return value.toFixed(9).replace(/0+$/, '').replace(/\.$/, '');
}

function anchorRange(
  anchor: Record<string, unknown> | null,
  start: string,
  end: string,
): { start: number; end: number } | null {
  const low = anchor?.[start];
  const high = anchor?.[end];
  return typeof low === 'number' && typeof high === 'number'
    ? { start: low, end: high }
    : null;
}

function anchorConsistent(
  citation: TabularExtractionCellOutput['citations'][number],
  anchor: Record<string, unknown> | null,
): boolean {
  if (citation.page !== null) {
    const pages = anchorRange(anchor, 'pageStart', 'pageEnd');
    if (!pages || citation.page < pages.start || citation.page > pages.end)
      return false;
  }
  if (citation.paragraph !== null) {
    const paragraphs = anchorRange(anchor, 'paragraphStart', 'paragraphEnd');
    if (
      !paragraphs ||
      citation.paragraph < paragraphs.start ||
      citation.paragraph > paragraphs.end
    )
      return false;
  }
  return true;
}

/** Verifies every model-supplied citation through the shared F8 server-side
 * verifier inside the tenant transaction. Missing chunk references, failed
 * quote matches, and page/paragraph claims the chunk anchor cannot corroborate
 * all fail closed as unverified; low-confidence OCR evidence is never reported
 * as fully verified. */
async function verifiedCitations(
  tx: TenantSession,
  cell: TabularExtractionCellOutput,
  documentVersionId: string,
): Promise<{
  citations: TabularCell['citations'];
  verificationState: TabularCell['verificationState'];
}> {
  // Verification reads run sequentially: one tenant transaction uses one pg
  // client, and overlapping queries on it are deprecated/unsafe.
  const citations: TabularCell['citations'] = [];
  for (const citation of cell.citations) {
    const verification =
      citation.chunkIndex === null
        ? null
        : await verifyCitationReference(tx, {
            documentVersionId,
            chunkIndex: citation.chunkIndex,
            quote: citation.excerpt,
            position: 0,
          });
    const matched =
      verification !== null &&
      verification.status === 'verified' &&
      anchorConsistent(citation, verification.anchor);
    const verificationState: TabularCell['verificationState'] = !matched
      ? 'unverified'
      : verification.ocrLowConfidence
        ? 'low_confidence'
        : 'verified';
    citations.push({
      id: randomUUID(),
      documentVersionId,
      page: citation.page,
      paragraph: citation.paragraph,
      excerpt: citation.excerpt,
      verificationState,
    });
  }
  if (citations.length === 0)
    return { citations, verificationState: 'not_applicable' };
  if (citations.some((citation) => citation.verificationState === 'unverified'))
    return { citations, verificationState: 'unverified' };
  if (
    citations.some(
      (citation) => citation.verificationState === 'low_confidence',
    )
  )
    return { citations, verificationState: 'low_confidence' };
  return { citations, verificationState: 'verified' };
}

/** Executes the row-local extraction groups planned by the estimator. Model
 * calls happen outside database transactions; terminal cell writes and run
 * usage/count reconciliation happen in one conditional tenant transaction. */
export class TabularStructuredRowExtractor implements TabularRowExtractor {
  private readonly usageEvents = new UsageEventRepository();
  constructor(
    private readonly database: TenantDatabase,
    private readonly caller: TabularStructuredModelCaller,
    private readonly repository = new TabularReviewRepository(),
    private readonly retrieval = new DocumentRetrievalService(),
    private readonly publisher?: ReviewStreamPublisher,
  ) {}

  async extractRow(input: {
    orgId: string;
    userId: string;
    reviewId: string;
    runId: string;
    rowId: string;
    generation: number;
    signal: AbortSignal;
  }): Promise<void> {
    const ctx = { orgId: input.orgId, userId: input.userId };
    const { snapshot, newlyRunningColumnIds } = await this.database.withTenant(
      ctx,
      async (tx) => {
        const value = await this.repository.executionSnapshot(
          tx,
          input.reviewId,
          input.rowId,
        );
        const runningColumnIds = value.row
          ? await this.repository.markRowCellsRunning(tx, {
              reviewId: input.reviewId,
              runId: input.runId,
              rowId: input.rowId,
            })
          : [];
        return { snapshot: value, newlyRunningColumnIds: runningColumnIds };
      },
    );
    if (!snapshot.row) return;
    const targeted = snapshot.cells.filter(
      (cell) =>
        cell.runId === input.runId &&
        (cell.status === 'pending' || cell.status === 'running'),
    );
    if (this.publisher && targeted.length > 0) {
      const newlyRunning = new Set(newlyRunningColumnIds);
      const publishable = targeted.filter(
        (cell) => cell.status === 'running' || newlyRunning.has(cell.columnId),
      );
      const occurredAt = new Date().toISOString();
      for (const cell of publishable)
        await this.publisher.publish(input.reviewId, {
          type: 'cell_status',
          reviewId: input.reviewId,
          rowId: input.rowId,
          columnId: cell.columnId,
          status: 'running',
          version: cell.version,
          occurredAt,
        });
    }
    if (targeted.length === 0) {
      await this.database.withTenant(ctx, (tx) =>
        this.repository.completeExtractionGroup(tx, {
          reviewId: input.reviewId,
          runId: input.runId,
          rowId: input.rowId,
          generation: input.generation,
          usage: {
            modelCalls: 0,
            inputTokens: 0,
            outputTokens: 0,
            cachedInputTokens: 0,
            costUsd: '0',
          },
          cells: [],
        }),
      );
      return;
    }
    const estimate = estimateTabularRun({
      rows: [snapshot.row],
      columns: snapshot.columns.map((column) => ({
        ...column,
        modelOverride: column.modelOverride ?? undefined,
      })),
      cells: targeted.map((cell) => ({ ...cell, status: 'pending' as const })),
      overwriteManualEdits: true,
    });
    const rowGroups = estimate.groups.filter(
      (group) => group.rowId === input.rowId,
    );
    for (const group of rowGroups) {
      if (input.signal.aborted) throw input.signal.reason;
      const columns = group.columnIds.map((id) =>
        snapshot.columns.find((column) => column.id === id)!,
      );
      const chunks =
        group.contextMode === 'full_document'
          ? (
              await this.database.withTenant(ctx, (tx) =>
                this.retrieval.readContext(tx, {
                  documentVersionId: snapshot.row!.documentVersionId,
                  maxBytes: 131_072,
                }),
              )
            ).chunks
          : await this.retrievalChunks(ctx, {
              documentId: snapshot.row.documentId,
              documentVersionId: snapshot.row.documentVersionId,
              columns,
            });
      const built = buildTabularExtractionPrompt({
        documentLabel: snapshot.row.documentVersionId,
        nonce: randomUUID(),
        retrieval: group.contextMode === 'retrieval',
        chunks,
        columns,
      });
      const maxOutputTokens =
        TABULAR_OUTPUT_TOKENS_PER_CALL +
        columns.length * TABULAR_OUTPUT_TOKENS_PER_CELL;
      let result: TabularStructuredModelResult;
      const inputEstimate = estimateInputTokens({
        model: group.model,
        provider: 'openrouter',
        messages: [
          { role: 'system' as const, content: built.instructions },
          ...built.messages,
        ],
        schemas: { tabular_extraction: 'typed-cell-v1' },
        maxOutputTokens,
        signal: input.signal,
      }).inputTokens;
      const usageAttemptId = await this.reserveUsageEvent(
        input,
        group,
        maxOutputTokens,
        inputEstimate,
      );
      try {
        result = await this.caller.call({
          model: group.model,
          instructions: built.instructions,
          messages: built.messages,
          schema: built.schema,
          maxOutputTokens,
          signal: input.signal,
        });
        await this.settleUsageEvent(input, usageAttemptId, 'succeeded', result);
      } catch (error) {
        if (input.signal.aborted) {
          await this.settleUsageEvent(input, usageAttemptId, 'unknown');
          throw input.signal.reason;
        }
        const mapped = mapProviderError(error);
        if (mapped.retryable) {
          await this.settleUsageEvent(input, usageAttemptId, 'unknown');
          // eslint-disable-next-line preserve-caught-error -- Provider causes may contain untrusted prompt/response detail; retain only the fixed safe symptom.
          throw new Error('Tabular extraction provider unavailable');
        }
        await this.settleUsageEvent(input, usageAttemptId, 'failed');
        await this.writeGroup(
          input,
          group.model,
          columns.map((column) => column.id),
          null,
          {
            kind: 'error',
            errorCode: mapped.safeCode,
          },
        );
        continue;
      }
      const parsed = built.parseOutputPartial(result.output);
      await this.writeGroup(
        input,
        group.model,
        columns.map((column) => column.id),
        result,
        {
          kind: 'partial',
          cells: parsed,
          documentVersionId: snapshot.row.documentVersionId,
        },
      );
    }
  }

  private async reserveUsageEvent(
    input: { orgId: string; userId: string; runId: string; rowId: string },
    group: { model: string },
    maxOutputTokens: number,
    inputEstimate: number,
  ): Promise<string> {
    const attemptId = randomUUID();
    await this.database.withTenant(
      { orgId: input.orgId, userId: input.userId },
      async (tx) => {
        const { client, ctx } = requireSession(tx);
        await client.query(
          `INSERT INTO app.usage_events
             (attempt_id,org_id,actor_user_id,run_id,step_id,model_id,requested_provider,
              profile_id,resolved_effort,estimated_input_tokens,reserved_input_tokens,
              reserved_output_tokens,estimator_version,instruction_version,outcome)
           VALUES ($1,$2,$3,$4,$5,$6,'openrouter','tabular-extraction',NULL,$8,$8,$7,'tabular-v1',NULL,'reserved')`,
          [
            attemptId,
            ctx.orgId,
            ctx.userId,
            input.runId,
            input.rowId,
            group.model,
            maxOutputTokens,
            inputEstimate,
          ],
        );
      },
    );
    return attemptId;
  }

  private async settleUsageEvent(
    input: { orgId: string; userId: string },
    attemptId: string,
    outcome: 'succeeded' | 'failed' | 'unknown',
    result?: TabularStructuredModelResult,
  ): Promise<void> {
    await this.database.withTenant(
      { orgId: input.orgId, userId: input.userId },
      async (tx) => {
        if (result?.generationId !== undefined)
          await this.usageEvents.metadata(tx, attemptId, {
            generationId: result.generationId,
            ...(result.provider !== undefined
              ? { provider: result.provider }
              : {}),
          });
        await this.usageEvents.settle(tx, attemptId, {
          outcome,
          ...(result?.usage.inputTokens === undefined
            ? {}
            : { inputTokens: result.usage.inputTokens }),
          ...(result?.usage.outputTokens === undefined
            ? {}
            : { outputTokens: result.usage.outputTokens }),
          ...(result?.usage.cachedInputTokens === undefined
            ? {}
            : { cachedInputTokens: result.usage.cachedInputTokens }),
          ...(result?.costUsd === undefined ? {} : { costUsd: result.costUsd }),
        });
      },
    );
  }

  private async retrievalChunks(
    ctx: { orgId: string; userId: string },
    input: {
      documentId: string;
      documentVersionId: string;
      columns: readonly { question: string }[];
    },
  ) {
    return this.database.withTenant(ctx, async (tx) => {
      const chunks = new Map<
        string,
        {
          documentVersionId: string;
          chunkIndex: number;
          text: string;
          anchor: unknown;
          pageNo: number | null;
          ocrLowConfidence: boolean;
          searchConfig: string;
        }
      >();
      for (const column of input.columns) {
        const page = await this.retrieval.search(tx, {
          query: retrievalQuery(column.question),
          scope: 'document',
          documentId: input.documentId,
          limit: 10,
        });
        for (const match of page.matches) {
          if (match.documentVersionId !== input.documentVersionId) continue;
          const key = `${match.documentVersionId}:${match.chunkIndex}`;
          if (!chunks.has(key))
            chunks.set(key, {
              documentVersionId: match.documentVersionId,
              chunkIndex: match.chunkIndex,
              text: match.text,
              anchor: match.anchor,
              pageNo: match.pageNo,
              ocrLowConfidence: match.ocrLowConfidence,
              searchConfig: match.searchConfig,
            });
        }
      }
      const selected: (typeof chunks extends Map<string, infer T>
        ? T
        : never)[] = [];
      let tokens = 0;
      for (const chunk of chunks.values()) {
        const cost = Math.max(
          1,
          Math.ceil(Buffer.byteLength(chunk.text, 'utf8') / 4),
        );
        if (tokens + cost > TABULAR_RETRIEVAL_CONTEXT_TOKENS) continue;
        selected.push(chunk);
        tokens += cost;
      }
      return selected;
    });
  }

  private async writeGroup(
    input: {
      orgId: string;
      userId: string;
      reviewId: string;
      runId: string;
      rowId: string;
      generation: number;
    },
    modelId: string,
    columnIds: readonly string[],
    result: TabularStructuredModelResult | null,
    outcome:
      | { kind: 'error'; errorCode: string }
      | {
          kind: 'partial';
          cells: Record<string, TabularExtractionParsedCellOutput>;
          documentVersionId: string;
        },
  ): Promise<void> {
    const count = Math.max(1, columnIds.length);
    const usage = {
      modelCalls: 1,
      inputTokens: result?.usage.inputTokens ?? 0,
      outputTokens: result?.usage.outputTokens ?? 0,
      cachedInputTokens: result?.usage.cachedInputTokens ?? 0,
      costUsd: result?.costUsd ?? '0',
    };
    await this.database.withTenant(
      { orgId: input.orgId, userId: input.userId },
      async (tx) => {
        const cells = [];
        for (const [index, columnId] of columnIds.entries()) {
          const parsedCell =
            outcome.kind === 'partial' ? outcome.cells[columnId] : undefined;
          const cellDone = parsedCell?.outcome === 'done';
          const value: TabularTypedValue | null = cellDone
            ? parsedCell.value
            : null;
          const citationResult =
            outcome.kind === 'partial' && cellDone
              ? await verifiedCitations(
                  tx,
                  parsedCell,
                  outcome.documentVersionId,
                )
              : {
                  citations: [] as TabularCell['citations'],
                  verificationState: 'not_applicable' as const,
                };
          cells.push({
            columnId,
            outcome: (cellDone ? 'done' : 'error') as 'done' | 'error',
            value,
            citations: citationResult.citations,
            verificationState: citationResult.verificationState,
            errorCode:
              outcome.kind === 'error'
                ? outcome.errorCode
                : cellDone
                  ? null
                  : 'AI_INTERNAL',
            modelId,
            inputTokens: result
              ? integers(usage.inputTokens, count, index)
              : null,
            outputTokens: result
              ? integers(usage.outputTokens, count, index)
              : null,
            cachedInputTokens: result
              ? integers(usage.cachedInputTokens, count, index)
              : null,
            costUsd: costShare(result?.costUsd, count),
          });
        }
        return this.repository.completeExtractionGroup(tx, {
          reviewId: input.reviewId,
          runId: input.runId,
          rowId: input.rowId,
          generation: input.generation,
          usage,
          cells,
        });
      },
    );
    if (this.publisher) {
      // Frames carry the post-write content versions, so read the settled
      // cells back before publishing; publication itself is best-effort.
      const settled = await this.database.withTenant(
        { orgId: input.orgId, userId: input.userId },
        async (tx) => {
          const rows = [];
          for (const columnId of columnIds) {
            const value = await this.repository.cell(
              tx,
              input.reviewId,
              input.rowId,
              columnId,
            );
            if (value) rows.push(value);
          }
          return rows;
        },
      );
      const occurredAt = new Date().toISOString();
      for (const cell of settled)
        void this.publisher.publish(input.reviewId, {
          type: 'cell_status',
          reviewId: input.reviewId,
          rowId: input.rowId,
          columnId: cell.columnId,
          status: cell.status,
          version: cell.version,
          occurredAt,
        });
    }
  }
}
