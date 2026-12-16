import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { TabularCell, TabularTypedValue } from '@lexon/contracts';
import { TenantDatabase } from '../../infrastructure/db/index.js';
import { DocumentRetrievalService } from '../documents/index.js';
import { mapProviderError } from '../../infrastructure/ai/index.js';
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

function citations(
  cell: TabularExtractionCellOutput,
  documentVersionId: string,
): TabularCell['citations'] {
  return cell.citations.map((citation) => ({
    id: randomUUID(),
    documentVersionId,
    page: citation.page,
    paragraph: citation.paragraph,
    excerpt: citation.excerpt,
    verificationState: 'pending' as const,
  }));
}

/** Executes the row-local extraction groups planned by the estimator. Model
 * calls happen outside database transactions; terminal cell writes and run
 * usage/count reconciliation happen in one conditional tenant transaction. */
export class TabularStructuredRowExtractor implements TabularRowExtractor {
  constructor(
    private readonly database: TenantDatabase,
    private readonly caller: TabularStructuredModelCaller,
    private readonly repository = new TabularReviewRepository(),
    private readonly retrieval = new DocumentRetrievalService(),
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
    const snapshot = await this.database.withTenant(ctx, async (tx) => {
      const value = await this.repository.executionSnapshot(
        tx,
        input.reviewId,
        input.rowId,
      );
      if (value.row)
        await this.repository.markRowCellsRunning(tx, {
          reviewId: input.reviewId,
          runId: input.runId,
          rowId: input.rowId,
        });
      return value;
    });
    if (!snapshot.row) return;
    const targeted = snapshot.cells.filter(
      (cell) =>
        cell.runId === input.runId &&
        (cell.status === 'pending' || cell.status === 'running'),
    );
    if (targeted.length === 0) return;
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
      try {
        result = await this.caller.call({
          model: group.model,
          instructions: built.instructions,
          messages: built.messages,
          schema: built.schema,
          maxOutputTokens,
          signal: input.signal,
        });
      } catch (error) {
        if (input.signal.aborted) throw input.signal.reason;
        const mapped = mapProviderError(error);
        if (mapped.retryable)
          // eslint-disable-next-line preserve-caught-error -- Provider causes may contain untrusted prompt/response detail; retain only the fixed safe symptom.
          throw new Error('Tabular extraction provider unavailable');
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
      (tx) =>
        this.repository.completeExtractionGroup(tx, {
          reviewId: input.reviewId,
          runId: input.runId,
          rowId: input.rowId,
          generation: input.generation,
          usage,
          cells: columnIds.map((columnId, index) => {
            const parsedCell =
              outcome.kind === 'partial' ? outcome.cells[columnId] : undefined;
            const cellDone = parsedCell?.outcome === 'done';
            const value: TabularTypedValue | null = cellDone
              ? parsedCell.value
              : null;
            return {
              columnId,
              outcome: cellDone ? 'done' : 'error',
              value,
              citations:
                outcome.kind === 'partial' && cellDone
                  ? citations(parsedCell, outcome.documentVersionId)
                  : [],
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
            };
          }),
        }),
    );
  }
}
