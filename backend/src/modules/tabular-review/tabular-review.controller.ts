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
} from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { TabularReviewService } from './tabular-review.service.js';

@Controller('tabular-reviews')
export class TabularReviewController {
  constructor(private readonly reviews: TabularReviewService) {}

  @Post() create(@Body() input: unknown) {
    return this.reviews.create(currentTenantContext(), input);
  }

  @Get() list(@Query() query: unknown) {
    return this.reviews.list(currentTenantContext(), query);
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
