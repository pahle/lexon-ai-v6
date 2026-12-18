import { AuditRepository } from '../../infrastructure/db/index.js';
import {
  TABULAR_REVIEW_COLUMNS_MAX,
  TABULAR_REVIEW_ROWS_MAX,
  TabularCellRetryInputSchema,
  TabularColumnCreateInputSchema,
  TabularColumnReorderInputSchema,
  TabularColumnUpdateInputSchema,
  TabularReviewCreateInputSchema,
  TabularRunEstimateInputSchema,
  TabularRunStartInputSchema,
  TabularReviewListRequestSchema,
  TabularReviewUpdateInputSchema,
  TabularShareInputSchema,
  TabularShareUpdateInputSchema,
  TabularManualEditInputSchema,
  TabularRowAddInputSchema,
  TabularRowReorderInputSchema,
  type TabularCell,
  type TabularColumn,
  type TabularOutputType,
  type TabularTypedValue,
  type TabularReviewDetail,
  type TabularReviewListResponse,
  type TabularReviewStatus,
  type TabularRun,
  type TabularReviewSummary,
  type TabularRole,
} from '@lexon/contracts';
import {
  TenantDatabase,
  type TenantSession,
} from '../../infrastructure/db/index.js';
import {
  IdentityError,
  type TenantRequestContext,
} from '../identity-access/index.js';
import { legalHoldConflict } from '../lifecycle/index.js';
import { TabularReviewAccessService } from './tabular-review-access.service.js';
import { estimateTabularRun } from './tabular-review-estimator.js';
import { tabularExtractionJobId } from './tabular-extraction-job-id.js';
import { assertRunAdmission } from '../usage/index.js';
import { OutboxRepository } from '../../infrastructure/db/index.js';
import { randomUUID } from 'node:crypto';
import {
  TabularReviewRepository,
  type ReviewListRecord,
  type ReviewRecord,
} from './tabular-review.repository.js';
import type { ReviewStreamPublisher } from './tabular-review-streams.js';

const invalid = () => new IdentityError('VALIDATION_ERROR', 422);
const badRequest = () => new IdentityError('VALIDATION_ERROR', 400);

function validManualValue(
  column: TabularColumn,
  value: TabularTypedValue | null,
): boolean {
  if (value === null) return true;
  const options = column.options ?? [];
  switch (column.outputType) {
    case 'text':
      return value.type === 'text';
    case 'number':
      return value.type === 'number';
    case 'currency':
      return value.type === 'currency';
    case 'yes_no':
      return value.type === 'yes_no';
    case 'single_select':
      return value.type === 'single_select' && options.includes(value.option);
    case 'multi_select':
      return (
        value.type === 'multi_select' &&
        value.options.every((option) => options.includes(option))
      );
    case 'date':
      return value.type === 'date';
  }
}
const conflict = () => new IdentityError('CONFLICT', 409);

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ updatedAt, id }), 'utf8').toString(
    'base64url',
  );
}

function decodeCursor(cursor: string | undefined) {
  if (!cursor) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as { updatedAt?: unknown; id?: unknown };
    if (typeof parsed.updatedAt !== 'string' || typeof parsed.id !== 'string')
      throw invalid();
    return { updatedAt: parsed.updatedAt, id: parsed.id };
  } catch (error) {
    if (error instanceof IdentityError) throw error;
    throw invalid();
  }
}

function roleCapabilities(role: TabularRole) {
  return {
    canEdit: role !== 'viewer',
    canRun: role !== 'viewer',
    canManageShares: role === 'owner',
  };
}

function deriveStatus(input: {
  rowCount: number;
  columnCount: number;
  activeRunCount: number;
  staleOrErrorCellCount: number;
  doneCellCount: number;
  totalCellCount: number;
}): TabularReviewStatus {
  if (input.activeRunCount > 0) return 'running';
  if (input.staleOrErrorCellCount > 0) return 'rerun_needed';
  if (
    input.rowCount > 0 &&
    input.columnCount > 0 &&
    input.totalCellCount === input.rowCount * input.columnCount &&
    input.doneCellCount === input.totalCellCount
  )
    return 'complete';
  return 'draft';
}

function summary(record: ReviewListRecord): TabularReviewSummary {
  const role = record.role as TabularRole;
  return {
    id: record.id,
    matterId: record.matterId,
    scope: record.matterId ? 'matter' : 'standalone',
    name: record.name,
    version: record.version,
    status: deriveStatus(record),
    rowCount: record.rowCount,
    columnCount: record.columnCount,
    role,
    ...roleCapabilities(role),
    updatedAt: record.updatedAt,
  };
}

function detailSummary(
  record: ReviewRecord,
  role: TabularRole,
  counts: {
    rowCount: number;
    columnCount: number;
    activeRunCount: number;
    staleOrErrorCellCount: number;
    doneCellCount: number;
    totalCellCount: number;
  },
): Omit<TabularReviewDetail, 'columns' | 'rows' | 'cells'> {
  return {
    id: record.id,
    matterId: record.matterId,
    scope: record.matterId ? 'matter' : 'standalone',
    name: record.name,
    version: record.version,
    status: deriveStatus(counts),
    rowCount: counts.rowCount,
    columnCount: counts.columnCount,
    role,
    ...roleCapabilities(role),
    updatedAt: record.updatedAt,
    createdAt: record.createdAt,
  };
}

function typedOptionsValid(
  outputType: TabularOutputType,
  options: string[] | null | undefined,
): boolean {
  if (outputType === 'single_select' || outputType === 'multi_select')
    return Array.isArray(options) && options.length > 0;
  return options == null;
}

export class TabularReviewService {
  constructor(
    private readonly database: TenantDatabase,
    private readonly access: TabularReviewAccessService,
    private readonly repository = new TabularReviewRepository(),
    private readonly outbox = new OutboxRepository(),
    private readonly publisher?: ReviewStreamPublisher,
    private readonly queuePrefix = 'bull',
  ) {}

  private publish(
    event: Parameters<ReviewStreamPublisher['publish']>[1] & {
      reviewId: string;
    },
  ): void {
    // Stream publication is fire-and-forget after commit; missed events are
    // recovered through cursor-gap invalidation and snapshot reconciliation.
    void this.publisher?.publish(event.reviewId, event);
  }

  async create(ctx: TenantRequestContext, input: unknown) {
    const parsed = TabularReviewCreateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      if (parsed.matterId) {
        const matterAccess = await this.repository.projectAccess(
          tx,
          parsed.matterId,
        );
        if (matterAccess !== 'owner' && matterAccess !== 'editor')
          throw new IdentityError('NOT_FOUND', 404);
      }
      const record = await this.repository.insertReview(tx, parsed);
      await this.writeTabularAudit(tx, ctx, 'create', record.id);
      return this.detailInSession(tx, record.id);
    });
  }

  async list(ctx: TenantRequestContext, query: unknown) {
    const raw = query as Record<string, unknown>;
    const parsed = TabularReviewListRequestSchema.parse({
      ...raw,
      limit:
        raw.limit === undefined || typeof raw.limit === 'number'
          ? raw.limit
          : Number(raw.limit),
    });
    return this.database.withTenant(ctx, async (tx) => {
      const records = await this.repository.listReviews(tx, {
        limit: parsed.limit + 1,
        cursor: decodeCursor(parsed.cursor),
        scope: parsed.scope,
        matterId: parsed.matterId,
        q: parsed.q,
      });
      const visible = records.slice(0, parsed.limit);
      const last = visible.at(-1);
      const response: TabularReviewListResponse = {
        items: visible.map(summary),
        nextCursor:
          records.length > parsed.limit && last
            ? encodeCursor(last.updatedAt, last.id)
            : null,
      };
      return response;
    });
  }

  async detail(ctx: TenantRequestContext, reviewId: string) {
    return this.database.withTenant(ctx, (tx) =>
      this.detailInSession(tx, reviewId),
    );
  }

  private async detailInSession(
    tx: TenantSession,
    reviewId: string,
  ): Promise<TabularReviewDetail> {
    const resolved = await this.access.requireReadInSession(tx, reviewId);
    const record = await this.repository.reviewById(tx, reviewId);
    if (!record) throw new IdentityError('NOT_FOUND', 404);
    const columns = await this.repository.columns(tx, reviewId);
    const rows = await this.repository.rows(tx, reviewId);
    const cells = await this.repository.cells(tx, reviewId);
    const counts = {
      rowCount: rows.length,
      columnCount: columns.length,
      activeRunCount: await this.repository.activeRunCount(tx, reviewId),
      staleOrErrorCellCount: cells.filter(
        (cell) => cell.status === 'stale' || cell.status === 'error',
      ).length,
      doneCellCount: cells.filter((cell) => cell.status === 'done').length,
      totalCellCount: cells.length,
    };
    return {
      ...detailSummary(record, resolved.role, counts),
      columns,
      rows,
      cells,
    };
  }

  async reviewChat(ctx: TenantRequestContext, reviewId: string) {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      return this.repository.latestReviewChat(tx, reviewId);
    });
  }

  async update(ctx: TenantRequestContext, reviewId: string, input: unknown) {
    const parsed = TabularReviewUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      const updated = await this.repository.updateReviewName(tx, {
        reviewId,
        name: parsed.name,
        expectedVersion: parsed.expectedVersion,
      });
      if (!updated) throw conflict();
      return this.detailInSession(tx, reviewId);
    });
  }

  async remove(ctx: TenantRequestContext, reviewId: string): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'delete');
      let deleted: boolean;
      try {
        deleted = await this.repository.deleteReview(
          tx,
          reviewId,
          this.queuePrefix,
        );
      } catch (error) {
        throw legalHoldConflict(error) ?? error;
      }
      if (!deleted) throw new IdentityError('NOT_FOUND', 404);
      await this.writeTabularAudit(tx, ctx, 'delete', reviewId);
    });
  }

  async createColumn(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ) {
    const parsed = TabularColumnCreateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      const count = await this.repository.columnCount(tx, reviewId);
      if (count >= TABULAR_REVIEW_COLUMNS_MAX || parsed.position > count)
        throw invalid();
      return this.repository.insertColumn(tx, { reviewId, ...parsed });
    });
  }

  async updateColumn(
    ctx: TenantRequestContext,
    reviewId: string,
    columnId: string,
    input: unknown,
  ) {
    const parsed = TabularColumnUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      await this.requireNoActiveRun(tx, reviewId);
      const columns = await this.repository.columns(tx, reviewId);
      const existing = columns.find((column) => column.id === columnId);
      if (!existing) throw new IdentityError('NOT_FOUND', 404);
      const mergedOutputType = parsed.outputType ?? existing.outputType;
      const mergedOptions =
        parsed.options !== undefined ? parsed.options : existing.options;
      if (!typedOptionsValid(mergedOutputType, mergedOptions)) throw invalid();
      const result = await this.repository.updateColumn(tx, {
        reviewId,
        columnId,
        ...parsed,
        options: parsed.options,
      });
      if (!result.column) throw conflict();
      if (result.extractionChanged)
        await this.repository.markColumnCellsStale(tx, reviewId, columnId);
      return result.column;
    });
  }

  async reorderColumns(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ): Promise<TabularColumn[]> {
    const parsed = TabularColumnReorderInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      const columns = await this.repository.columns(tx, reviewId);
      if (
        parsed.columnIds.length !== columns.length ||
        new Set(parsed.columnIds).size !== columns.length ||
        columns.some((column) => !parsed.columnIds.includes(column.id))
      )
        throw invalid();
      return this.repository.reorderColumns(tx, reviewId, parsed.columnIds);
    });
  }

  async deleteColumn(
    ctx: TenantRequestContext,
    reviewId: string,
    columnId: string,
  ): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      await this.requireNoActiveRun(tx, reviewId);
      if (!(await this.repository.deleteColumn(tx, reviewId, columnId)))
        throw new IdentityError('NOT_FOUND', 404);
    });
  }

  async addRow(ctx: TenantRequestContext, reviewId: string, input: unknown) {
    const parsed = TabularRowAddInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const resolved = await this.access.requireCapabilityInSession(
        tx,
        reviewId,
        'edit',
      );
      const count = await this.repository.rowCount(tx, reviewId);
      if (count >= TABULAR_REVIEW_ROWS_MAX || parsed.position > count)
        throw invalid();
      const facts = await this.repository.documentVersion(
        tx,
        parsed.documentVersionId,
      );
      if (
        !facts ||
        (resolved.matterId !== null && facts.projectId !== resolved.matterId)
      )
        throw new IdentityError('NOT_FOUND', 404);
      try {
        return await this.repository.insertRow(tx, { reviewId, ...parsed });
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === '23505'
        )
          throw conflict();
        throw error;
      }
    });
  }

  async reorderRows(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ) {
    const parsed = TabularRowReorderInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      const rows = await this.repository.rows(tx, reviewId);
      if (
        parsed.rowIds.length !== rows.length ||
        new Set(parsed.rowIds).size !== rows.length ||
        rows.some((row) => !parsed.rowIds.includes(row.id))
      )
        throw invalid();
      return this.repository.reorderRows(tx, reviewId, parsed.rowIds);
    });
  }

  async deleteRow(
    ctx: TenantRequestContext,
    reviewId: string,
    rowId: string,
  ): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      await this.requireNoActiveRun(tx, reviewId);
      if (!(await this.repository.deleteRow(tx, reviewId, rowId)))
        throw new IdentityError('NOT_FOUND', 404);
    });
  }

  async listShares(ctx: TenantRequestContext, reviewId: string) {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(
        tx,
        reviewId,
        'manageShares',
      );
      return this.repository.listShares(tx, reviewId);
    });
  }

  async grantShare(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ) {
    const parsed = TabularShareInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const resolved = await this.access.requireCapabilityInSession(
        tx,
        reviewId,
        'manageShares',
      );
      if (resolved.matterId !== null) throw invalid();
      if (parsed.userId === ctx.userId) throw invalid();
      const outcome = await this.repository.upsertShare(tx, {
        reviewId,
        ...parsed,
      });
      if (outcome === 'missing') throw new IdentityError('NOT_FOUND', 404);
      await this.writeTabularAudit(tx, ctx, 'share', reviewId);
      return { shares: await this.repository.listShares(tx, reviewId) };
    });
  }

  async updateShare(
    ctx: TenantRequestContext,
    reviewId: string,
    userId: string,
    input: unknown,
  ) {
    const parsed = TabularShareUpdateInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      const resolved = await this.access.requireCapabilityInSession(
        tx,
        reviewId,
        'manageShares',
      );
      if (resolved.matterId !== null) throw invalid();
      const outcome = await this.repository.upsertShare(tx, {
        reviewId,
        userId,
        role: parsed.role,
      });
      if (outcome === 'missing') throw new IdentityError('NOT_FOUND', 404);
      if (outcome === 'inserted') throw new IdentityError('NOT_FOUND', 404);
      await this.writeTabularAudit(tx, ctx, 'share', reviewId);
      return { shares: await this.repository.listShares(tx, reviewId) };
    });
  }

  async revokeShare(
    ctx: TenantRequestContext,
    reviewId: string,
    userId: string,
  ): Promise<void> {
    await this.database.withTenant(ctx, async (tx) => {
      const resolved = await this.access.requireCapabilityInSession(
        tx,
        reviewId,
        'manageShares',
      );
      if (resolved.matterId !== null) throw invalid();
      if (!(await this.repository.deleteShare(tx, reviewId, userId)))
        throw new IdentityError('NOT_FOUND', 404);
      await this.writeTabularAudit(tx, ctx, 'share', reviewId);
    });
  }

  private async requireNoActiveRun(
    tx: TenantSession,
    reviewId: string,
  ): Promise<void> {
    if (!(await this.repository.lockReview(tx, reviewId)))
      throw new IdentityError('NOT_FOUND', 404);
    if ((await this.repository.activeRunCount(tx, reviewId)) > 0)
      throw conflict();
  }

  private async estimateInSession(
    tx: TenantSession,
    reviewId: string,
    overwriteManualEdits: boolean,
    scope?: { rowIds?: readonly string[]; columnIds?: readonly string[] },
  ) {
    const rows = await this.repository.estimationRows(tx, reviewId);
    const columns = await this.repository.columns(tx, reviewId);
    const cells = await this.repository.cells(tx, reviewId);
    return estimateTabularRun({
      rows,
      columns: columns.map((column) => ({
        id: column.id,
        outputType: column.outputType,
        question: column.question,
        ...(column.modelOverride
          ? { modelOverride: column.modelOverride }
          : {}),
      })),
      cells: cells.map((cell) => ({
        rowId: cell.rowId,
        columnId: cell.columnId,
        status: cell.status,
        manuallyEdited: cell.manuallyEdited,
      })),
      overwriteManualEdits,
      ...(scope?.rowIds ? { rowIds: scope.rowIds } : {}),
      ...(scope?.columnIds ? { columnIds: scope.columnIds } : {}),
    });
  }

  async cell(
    ctx: TenantRequestContext,
    reviewId: string,
    rowId: string,
    columnId: string,
  ): Promise<TabularCell> {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      const value = await this.repository.cell(tx, reviewId, rowId, columnId);
      if (!value) throw new IdentityError('NOT_FOUND', 404);
      return value;
    });
  }

  async manualEditCell(
    ctx: TenantRequestContext,
    reviewId: string,
    rowId: string,
    columnId: string,
    input: unknown,
  ): Promise<TabularCell> {
    const parsed = TabularManualEditInputSchema.parse(input);
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'edit');
      const columns = await this.repository.columns(tx, reviewId);
      const column = columns.find((value) => value.id === columnId);
      if (!column) throw new IdentityError('NOT_FOUND', 404);
      if (!validManualValue(column, parsed.value)) throw badRequest();
      const outcome = await this.repository.manualEditCell(tx, {
        reviewId,
        rowId,
        columnId,
        value: parsed.value,
        note: parsed.note ?? null,
        expectedVersion: parsed.expectedVersion,
      });
      if (outcome === 'missing') throw new IdentityError('NOT_FOUND', 404);
      if (outcome === 'conflict') throw conflict();
      const value = await this.repository.cell(tx, reviewId, rowId, columnId);
      if (!value) throw new IdentityError('NOT_FOUND', 404);
      await this.writeTabularAudit(tx, ctx, 'manual_edit', reviewId, {
        targetCellCount: 1,
      });
      this.publish({
        type: 'cell_status',
        reviewId,
        rowId,
        columnId,
        status: value.status,
        version: value.version,
        occurredAt: value.updatedAt,
      });
      return value;
    });
  }

  /** Retry is an atomic server-side scoped re-run: it needs no estimate
   * version handshake because selection and enqueueing happen in one
   * transaction. Only pending/error/stale/cancelled non-manual cells inside
   * the requested row/column scope are targeted. */
  async retryCells(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ): Promise<TabularRun> {
    const parsed = TabularCellRetryInputSchema.parse(input ?? {});
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'run');
      await this.requireNoActiveRun(tx, reviewId);
      const scope = {
        ...(parsed.rowIds ? { rowIds: parsed.rowIds } : {}),
        ...(parsed.columnIds ? { columnIds: parsed.columnIds } : {}),
      };
      const estimate = await this.estimateInSession(tx, reviewId, false, scope);
      if (estimate.targetCellCount === 0) throw conflict();
      await assertRunAdmission(tx, this.database, {
        orgId: ctx.orgId,
        userId: ctx.userId,
      });
      const runId = randomUUID();
      const generation =
        (await this.repository.latestRunGeneration(tx, reviewId)) + 1;
      const run = await this.repository.insertRun(tx, {
        id: runId,
        reviewId,
        generation,
        estimate,
      });
      const marked = await this.repository.markCellsForRun(tx, {
        reviewId,
        runId,
        overwriteManualEdits: false,
        ...scope,
      });
      if (marked !== estimate.targetCellCount) throw conflict();
      const rowIds = [...new Set(estimate.groups.map((group) => group.rowId))];
      for (const rowId of rowIds)
        await this.outbox.append(
          tx,
          {
            type: 'tabular.extract.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId },
            payload: { reviewId, runId, rowId, generation },
          },
          {
            id: tabularExtractionJobId(runId, rowId),
            queue: 'ai-batch',
            priority: 8,
          },
        );
      await this.writeTabularAudit(tx, ctx, 'run_start', reviewId, {
        runId,
        targetCellCount: estimate.targetCellCount,
      });
      return run;
    });
  }

  async estimateRun(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ) {
    const parsed = TabularRunEstimateInputSchema.parse(input ?? {});
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireReadInSession(tx, reviewId);
      const estimate = await this.estimateInSession(
        tx,
        reviewId,
        parsed.overwriteManualEdits,
      );
      return {
        version: estimate.version,
        rowCount: estimate.rowCount,
        columnCount: estimate.columnCount,
        targetCellCount: estimate.targetCellCount,
        estimatedModelCalls: estimate.estimatedModelCalls,
        estimatedInputTokensMin: estimate.estimatedInputTokensMin,
        estimatedInputTokensMax: estimate.estimatedInputTokensMax,
        estimatedOutputTokens: estimate.estimatedOutputTokens,
        estimatedCostUsdMin: estimate.estimatedCostUsdMin,
        estimatedCostUsdMax: estimate.estimatedCostUsdMax,
      };
    });
  }

  async cancelRun(
    ctx: TenantRequestContext,
    reviewId: string,
    runId: string,
  ): Promise<TabularRun> {
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'run');
      const current = await this.repository.lockRun(tx, reviewId, runId);
      if (!current) throw new IdentityError('NOT_FOUND', 404);
      if (current.status === 'cancelled') return current;
      if (current.status !== 'queued' && current.status !== 'running')
        throw conflict();
      const cancelledCellCount = await this.repository.cancelActiveCellsForRun(
        tx,
        {
          reviewId,
          runId,
        },
      );
      const cancelled = await this.repository.markRunCancelled(tx, {
        reviewId,
        runId,
        cancelledCellCount,
      });
      await this.writeTabularAudit(tx, ctx, 'run_cancel', reviewId, {
        runId,
        targetCellCount: cancelledCellCount,
      });
      this.publish({
        type: 'run_status',
        reviewId,
        runId,
        status: cancelled.status,
        generation: cancelled.generation,
        completedCellCount: cancelled.completedCellCount,
        errorCellCount: cancelled.errorCellCount,
        occurredAt: new Date().toISOString(),
      });
      return cancelled;
    });
  }

  async startRun(
    ctx: TenantRequestContext,
    reviewId: string,
    input: unknown,
  ): Promise<TabularRun> {
    const parsed = TabularRunStartInputSchema.parse(input);
    if (parsed.overwriteManualEdits && !parsed.overwriteConfirmationToken)
      throw badRequest();
    return this.database.withTenant(ctx, async (tx) => {
      await this.access.requireCapabilityInSession(tx, reviewId, 'run');
      await this.requireNoActiveRun(tx, reviewId);
      const estimate = await this.estimateInSession(
        tx,
        reviewId,
        parsed.overwriteManualEdits,
      );
      if (estimate.targetCellCount === 0) throw invalid();
      if (estimate.version !== parsed.estimateVersion) throw conflict();
      await assertRunAdmission(tx, this.database, {
        orgId: ctx.orgId,
        userId: ctx.userId,
      });
      const runId = randomUUID();
      const generation =
        (await this.repository.latestRunGeneration(tx, reviewId)) + 1;
      const run = await this.repository.insertRun(tx, {
        id: runId,
        reviewId,
        generation,
        estimate,
      });
      const marked = await this.repository.markCellsForRun(tx, {
        reviewId,
        runId,
        overwriteManualEdits: parsed.overwriteManualEdits,
      });
      if (marked !== estimate.targetCellCount) throw conflict();
      const rowIds = [...new Set(estimate.groups.map((group) => group.rowId))];
      for (const rowId of rowIds)
        await this.outbox.append(
          tx,
          {
            type: 'tabular.extract.v1',
            ctx: { orgId: ctx.orgId, userId: ctx.userId },
            payload: { reviewId, runId, rowId, generation },
          },
          {
            id: tabularExtractionJobId(runId, rowId),
            queue: 'ai-batch',
            priority: 8,
          },
        );
      await this.writeTabularAudit(tx, ctx, 'run_start', reviewId, {
        runId,
        targetCellCount: estimate.targetCellCount,
      });
      this.publish({
        type: 'run_status',
        reviewId,
        runId,
        status: run.status,
        generation: run.generation,
        completedCellCount: run.completedCellCount,
        errorCellCount: run.errorCellCount,
        occurredAt: new Date().toISOString(),
      });
      return run;
    });
  }

  /** F17/F13: every mutation writes exactly one schema-validated audit event
   * inside the same transaction as the mutation itself. Metadata is ids and
   * counts only — the zod registry makes K1 content unrepresentable. */
  private async writeTabularAudit(
    tx: import('../../infrastructure/db/index.js').TenantSession,
    ctx: TenantRequestContext,
    action:
      | 'create'
      | 'delete'
      | 'share'
      | 'run_start'
      | 'run_cancel'
      | 'manual_edit'
      | 'export_request'
      | 'export_download',
    reviewId: string,
    extra: {
      runId?: string;
      exportId?: string;
      targetCellCount?: number;
      columnCount?: number;
      rowCount?: number;
    } = {},
  ): Promise<void> {
    await new AuditRepository().append(tx, {
      version: 1,
      eventId: crypto.randomUUID(),
      type: 'tabular.review_action.v1',
      occurredAt: new Date().toISOString(),
      outcome: 'success',
      actorUserId: ctx.userId,
      orgId: ctx.orgId,
      metadata: { action, reviewId, ...extra },
    });
  }
}
