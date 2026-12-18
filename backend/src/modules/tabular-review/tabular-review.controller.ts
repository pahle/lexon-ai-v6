import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type {
  SseFrame,
  SseSink,
} from '../../infrastructure/queue/stream-hub.js';
import { TabularReviewEventsService } from './tabular-review-streams.js';
import { UuidSchema } from '@lexon/contracts';
import {
  ROUTE_ACCESS,
  currentTenantContext,
  type RouteAccess,
} from '../identity-access/index.js';
import { TabularReviewService } from './tabular-review.service.js';
import { TabularExportService } from './export/tabular-export.service.js';

const AllowUserIdBody = () =>
  SetMetadata(ROUTE_ACCESS, {
    kind: 'workspace',
    allowUserIdKey: true,
  } satisfies RouteAccess);

@Controller('tabular-reviews')
export class TabularReviewController {
  constructor(
    private readonly reviews: TabularReviewService,
    private readonly events: TabularReviewEventsService,
    private readonly exports: TabularExportService,
  ) {}

  @Post(':reviewId/exports')
  async requestExport(@Param('reviewId') reviewId: string) {
    const ctx = currentTenantContext();
    UuidSchema.parse(reviewId);
    return this.exports.requestExport(ctx, reviewId);
  }

  @Get(':reviewId/exports/:exportId')
  async exportStatus(
    @Param('reviewId') reviewId: string,
    @Param('exportId') exportId: string,
  ) {
    const ctx = currentTenantContext();
    UuidSchema.parse(reviewId);
    UuidSchema.parse(exportId);
    return this.exports.exportStatus(ctx, reviewId, exportId);
  }

  @Get(':reviewId/exports/:exportId/download')
  async downloadExport(
    @Param('reviewId') reviewId: string,
    @Param('exportId') exportId: string,
    @Res() response: Response,
  ) {
    const ctx = currentTenantContext();
    UuidSchema.parse(reviewId);
    UuidSchema.parse(exportId);
    const bytes = await this.exports.downloadExport(ctx, reviewId, exportId);
    response.status(200);
    response.setHeader(
      'content-type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'content-disposition',
      'attachment; filename="review-export.xlsx"',
    );
    response.end(Buffer.from(bytes));
  }

  @Get(':reviewId/events')
  async stream(
    @Param('reviewId') reviewId: string,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    let subscription: { close(): Promise<void> } | undefined;
    let disconnected = false;
    let resolveDisconnected!: () => void;
    const disconnectedPromise = new Promise<void>((resolve) => {
      resolveDisconnected = resolve;
    });
    const sink: SseSink = {
      write: (frame: SseFrame) => {
        if (disconnected || response.destroyed) return false;
        if (!response.headersSent) {
          response.status(200);
          response.setHeader(
            'content-type',
            'text/event-stream; charset=utf-8',
          );
          response.setHeader('cache-control', 'no-cache, no-transform');
          response.setHeader('x-accel-buffering', 'no');
        }
        response.flushHeaders();
        response.write(
          frame.data.startsWith(':')
            ? `${frame.data}\n\n`
            : `${frame.id ? `id: ${frame.id}\n` : ''}data: ${frame.data}\n\n`,
        );
        return !response.writableNeedDrain;
      },
      drain: () => Promise.resolve(true),
      close: async () => {
        if (!response.writableEnded && !response.destroyed) response.end();
      },
    };
    response.on('close', () => {
      disconnected = true;
      resolveDisconnected();
      void subscription?.close();
    });
    try {
      subscription = await this.events.connect(
        currentTenantContext(),
        UuidSchema.parse(reviewId),
        request.header('last-event-id') ?? undefined,
        sink,
      );
      if (disconnected || response.destroyed || response.writableEnded)
        await subscription.close();
      else await disconnectedPromise;
    } finally {
      await subscription?.close();
    }
  }

  @Get(':reviewId/shares') listShares(@Param('reviewId') reviewId: string) {
    return this.reviews.listShares(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
    );
  }

  @Post(':reviewId/shares') @AllowUserIdBody() grantShare(
    @Param('reviewId') reviewId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.grantShare(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Patch(':reviewId/shares/:userId') updateShare(
    @Param('reviewId') reviewId: string,
    @Param('userId') userId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.updateShare(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(userId),
      input,
    );
  }

  @Delete(':reviewId/shares/:userId')
  @HttpCode(204)
  revokeShare(
    @Param('reviewId') reviewId: string,
    @Param('userId') userId: string,
  ) {
    return this.reviews.revokeShare(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(userId),
    );
  }

  @Post() create(@Body() input: unknown) {
    return this.reviews.create(currentTenantContext(), input);
  }

  @Get() list(@Query() query: unknown) {
    return this.reviews.list(currentTenantContext(), query);
  }

  @Get(':reviewId/chat') reviewChat(@Param('reviewId') reviewId: string) {
    return this.reviews.reviewChat(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
    );
  }

  @Get(':reviewId') detail(@Param('reviewId') reviewId: string) {
    return this.reviews.detail(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
    );
  }

  @Patch(':reviewId') update(
    @Param('reviewId') reviewId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.update(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Delete(':reviewId')
  @HttpCode(204)
  remove(@Param('reviewId') reviewId: string) {
    return this.reviews.remove(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
    );
  }

  @Post(':reviewId/columns') createColumn(
    @Param('reviewId') reviewId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.createColumn(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Patch(':reviewId/columns/:columnId') updateColumn(
    @Param('reviewId') reviewId: string,
    @Param('columnId') columnId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.updateColumn(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(columnId),
      input,
    );
  }

  @Post(':reviewId/columns/reorder')
  @HttpCode(200)
  reorderColumns(@Param('reviewId') reviewId: string, @Body() input: unknown) {
    return this.reviews.reorderColumns(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Delete(':reviewId/columns/:columnId')
  @HttpCode(204)
  deleteColumn(
    @Param('reviewId') reviewId: string,
    @Param('columnId') columnId: string,
  ) {
    return this.reviews.deleteColumn(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(columnId),
    );
  }

  @Post(':reviewId/rows') addRow(
    @Param('reviewId') reviewId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.addRow(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Post(':reviewId/rows/reorder')
  @HttpCode(200)
  reorderRows(@Param('reviewId') reviewId: string, @Body() input: unknown) {
    return this.reviews.reorderRows(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Post(':reviewId/runs/estimate')
  @HttpCode(200)
  estimateRun(@Param('reviewId') reviewId: string, @Body() input: unknown) {
    return this.reviews.estimateRun(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Post(':reviewId/runs/:runId/cancel')
  @HttpCode(200)
  cancelRun(
    @Param('reviewId') reviewId: string,
    @Param('runId') runId: string,
  ) {
    return this.reviews.cancelRun(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(runId),
    );
  }

  @Post(':reviewId/runs') startRun(
    @Param('reviewId') reviewId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.startRun(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Get(':reviewId/cells/:rowId/:columnId')
  cell(
    @Param('reviewId') reviewId: string,
    @Param('rowId') rowId: string,
    @Param('columnId') columnId: string,
  ) {
    return this.reviews.cell(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(rowId),
      UuidSchema.parse(columnId),
    );
  }

  @Patch(':reviewId/cells/:rowId/:columnId')
  manualEditCell(
    @Param('reviewId') reviewId: string,
    @Param('rowId') rowId: string,
    @Param('columnId') columnId: string,
    @Body() input: unknown,
  ) {
    return this.reviews.manualEditCell(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(rowId),
      UuidSchema.parse(columnId),
      input,
    );
  }

  @Post(':reviewId/cells/retry')
  retryCells(@Param('reviewId') reviewId: string, @Body() input: unknown) {
    return this.reviews.retryCells(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      input,
    );
  }

  @Delete(':reviewId/rows/:rowId')
  @HttpCode(204)
  deleteRow(
    @Param('reviewId') reviewId: string,
    @Param('rowId') rowId: string,
  ) {
    return this.reviews.deleteRow(
      currentTenantContext(),
      UuidSchema.parse(reviewId),
      UuidSchema.parse(rowId),
    );
  }
}
