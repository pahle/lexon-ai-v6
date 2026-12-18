import { z } from 'zod';
import * as contracts from '@lexon/contracts';
import { chatClientError, ChatClientError } from './chat-errors';
import { notifyIdentityFallbackHint } from './identity-client';
import { parseJsonResponse, requestJson } from './request-json';

export interface TabularClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
}

const ListResponseSchema = contracts.TabularReviewListResponseSchema;
const DetailSchema = contracts.TabularReviewDetailSchema;
const EstimateSchema = contracts.TabularRunEstimateSchema;
const RunSchema = contracts.TabularRunSchema;
const CellSchema = contracts.TabularCellSchema;
const ShareListSchema = z.strictObject({
  items: z.array(contracts.TabularShareSchema),
});
const ExportSchema = contracts.TabularExportSchema;

export interface TabularApi {
  list(
    input: {
      q?: string;
      scope?: contracts.TabularReviewScope;
      matterId?: string;
      cursor?: string;
      limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<contracts.TabularReviewListResponse>;
  create(
    input: contracts.TabularReviewCreateInput,
  ): Promise<contracts.TabularReviewDetail>;
  detail(
    reviewId: string,
    signal?: AbortSignal,
  ): Promise<contracts.TabularReviewDetail>;
  update(
    reviewId: string,
    input: contracts.TabularReviewUpdateInput,
  ): Promise<contracts.TabularReviewDetail>;
  remove(reviewId: string): Promise<void>;
  createColumn(
    reviewId: string,
    input: contracts.TabularColumnCreateInput,
  ): Promise<contracts.TabularColumn>;
  updateColumn(
    reviewId: string,
    columnId: string,
    input: contracts.TabularColumnUpdateInput,
  ): Promise<contracts.TabularColumn>;
  reorderColumns(
    reviewId: string,
    input: contracts.TabularColumnReorderInput,
  ): Promise<void>;
  deleteColumn(reviewId: string, columnId: string): Promise<void>;
  addRow(
    reviewId: string,
    input: contracts.TabularRowAddInput,
  ): Promise<contracts.TabularRow>;
  reorderRows(
    reviewId: string,
    input: contracts.TabularRowReorderInput,
  ): Promise<void>;
  deleteRow(reviewId: string, rowId: string): Promise<void>;
  estimateRun(
    reviewId: string,
    input: contracts.TabularRunEstimateInput,
  ): Promise<contracts.TabularRunEstimate>;
  startRun(
    reviewId: string,
    input: contracts.TabularRunStartInput,
  ): Promise<contracts.TabularRun>;
  cancelRun(reviewId: string, runId: string): Promise<void>;
  cell(
    reviewId: string,
    rowId: string,
    columnId: string,
  ): Promise<contracts.TabularCell>;
  editCell(
    reviewId: string,
    rowId: string,
    columnId: string,
    input: contracts.TabularManualEditInput,
  ): Promise<contracts.TabularCell>;
  retryCells(
    reviewId: string,
    input: contracts.TabularCellRetryInput,
  ): Promise<void>;
  listShares(reviewId: string): Promise<contracts.TabularShare[]>;
  grantShare(
    reviewId: string,
    input: contracts.TabularShareInput,
  ): Promise<contracts.TabularShare>;
  updateShare(
    reviewId: string,
    userId: string,
    input: contracts.TabularShareUpdateInput,
  ): Promise<contracts.TabularShare>;
  removeShare(reviewId: string, userId: string): Promise<void>;
  requestExport(
    reviewId: string,
    input: contracts.TabularExportRequestInput,
  ): Promise<contracts.TabularExport>;
  exportStatus(
    reviewId: string,
    exportId: string,
  ): Promise<contracts.TabularExport>;
  exportDownloadUrl(reviewId: string, exportId: string): string;
  reviewChat(reviewId: string): Promise<contracts.TabularReviewChat>;
  documentOptions(
    signal?: AbortSignal,
  ): Promise<contracts.ChatDocumentOption[]>;
  eventsUrl(reviewId: string): string;
}

export function createTabularClient(options: TabularClientOptions): TabularApi {
  if (
    !options.baseUrl.startsWith('/') ||
    options.baseUrl.startsWith('//') ||
    /[\\?#]/.test(options.baseUrl)
  )
    throw new Error('Tabular API must use the same origin');

  const base = `${options.baseUrl.replace(/\/$/, '')}/tabular-reviews`;
  const id = (value: string) => contracts.UuidSchema.parse(value);

  async function call<T>(
    path: string,
    schema: z.ZodType<T> | null,
    method = 'GET',
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await requestJson(
      base + path,
      { fetch: options.fetch, method, body, signal },
      () => new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
    );
    if (notifyIdentityFallbackHint(response))
      throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
    if (!response.ok) throw await chatClientError(response);
    if (schema === null) return undefined as T;
    return parseJsonResponse(
      response,
      schema,
      () => new ChatClientError('AI_INTERNAL', 503),
    );
  }

  const review = (reviewId: string) => `/${id(reviewId)}`;

  return {
    async list(input, signal) {
      const params = new URLSearchParams();
      if (input.q) params.set('q', input.q);
      if (input.scope) params.set('scope', input.scope);
      if (input.matterId) params.set('matterId', input.matterId);
      if (input.cursor) params.set('cursor', input.cursor);
      if (input.limit) params.set('limit', String(input.limit));
      const query = params.toString();
      return call(
        query ? `?${query}` : '',
        ListResponseSchema,
        'GET',
        undefined,
        signal,
      );
    },
    create: (input) => call('', DetailSchema, 'POST', input),
    detail: (reviewId, signal) =>
      call(review(reviewId), DetailSchema, 'GET', undefined, signal),
    update: (reviewId, input) =>
      call(review(reviewId), DetailSchema, 'PATCH', input),
    remove: (reviewId) => call(review(reviewId), null, 'DELETE'),
    createColumn: (reviewId, input) =>
      call(
        `${review(reviewId)}/columns`,
        contracts.TabularColumnSchema,
        'POST',
        input,
      ),
    updateColumn: (reviewId, columnId, input) =>
      call(
        `${review(reviewId)}/columns/${id(columnId)}`,
        contracts.TabularColumnSchema,
        'PATCH',
        input,
      ),
    reorderColumns: (reviewId, input) =>
      call(`${review(reviewId)}/columns/reorder`, null, 'POST', input),
    deleteColumn: (reviewId, columnId) =>
      call(`${review(reviewId)}/columns/${id(columnId)}`, null, 'DELETE'),
    addRow: (reviewId, input) =>
      call(
        `${review(reviewId)}/rows`,
        contracts.TabularRowSchema,
        'POST',
        input,
      ),
    reorderRows: (reviewId, input) =>
      call(`${review(reviewId)}/rows/reorder`, null, 'POST', input),
    deleteRow: (reviewId, rowId) =>
      call(`${review(reviewId)}/rows/${id(rowId)}`, null, 'DELETE'),
    estimateRun: (reviewId, input) =>
      call(`${review(reviewId)}/runs/estimate`, EstimateSchema, 'POST', input),
    startRun: (reviewId, input) =>
      call(`${review(reviewId)}/runs`, RunSchema, 'POST', input),
    cancelRun: (reviewId, runId) =>
      call(`${review(reviewId)}/runs/${id(runId)}/cancel`, null, 'POST'),
    cell: (reviewId, rowId, columnId) =>
      call(
        `${review(reviewId)}/cells/${id(rowId)}/${id(columnId)}`,
        CellSchema,
        'GET',
      ),
    editCell: (reviewId, rowId, columnId, input) =>
      call(
        `${review(reviewId)}/cells/${id(rowId)}/${id(columnId)}`,
        CellSchema,
        'PATCH',
        input,
      ),
    retryCells: (reviewId, input) =>
      call(`${review(reviewId)}/cells/retry`, null, 'POST', input),
    async listShares(reviewId) {
      const result = await call(`${review(reviewId)}/shares`, ShareListSchema);
      return result.items;
    },
    grantShare: (reviewId, input) =>
      call(
        `${review(reviewId)}/shares`,
        contracts.TabularShareSchema,
        'POST',
        input,
      ),
    updateShare: (reviewId, userId, input) =>
      call(
        `${review(reviewId)}/shares/${id(userId)}`,
        contracts.TabularShareSchema,
        'PATCH',
        input,
      ),
    removeShare: (reviewId, userId) =>
      call(`${review(reviewId)}/shares/${id(userId)}`, null, 'DELETE'),
    requestExport: (reviewId, input) =>
      call(`${review(reviewId)}/exports`, ExportSchema, 'POST', input),
    exportStatus: (reviewId, exportId) =>
      call(`${review(reviewId)}/exports/${id(exportId)}`, ExportSchema),
    exportDownloadUrl: (reviewId, exportId) =>
      `${base}/${id(reviewId)}/exports/${id(exportId)}/download`,
    reviewChat: (reviewId) =>
      call(
        `${review(reviewId)}/chat`,
        contracts.TabularReviewChatSchema,
        'GET',
      ),
    documentOptions: async (signal) => {
      const response = await requestJson(
        `${options.baseUrl.replace(/\/$/, '')}/chats/document-options`,
        { fetch: options.fetch, method: 'GET', signal },
        () => new ChatClientError('AI_PROVIDER_UNAVAILABLE', 503),
      );
      if (notifyIdentityFallbackHint(response))
        throw new ChatClientError('AI_ACCESS_REVOKED', response.status);
      if (!response.ok) throw await chatClientError(response);
      return parseJsonResponse(
        response,
        contracts.ChatDocumentOptionsSchema,
        () => new ChatClientError('AI_INTERNAL', 503),
      );
    },

    eventsUrl: (reviewId) => `${base}/${id(reviewId)}/events`,
  };
}
