import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { WorkflowsService } from './workflows.service.js';

@Controller('workflows')
export class WorkflowSharesController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get(':id/shares') get(@Param('id') id: string) {
    return this.workflows.getShares(
      currentTenantContext(),
      UuidSchema.parse(id),
    );
  }

  @Put(':id/shares/:userId') upsertShare(
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Body() input: unknown,
  ) {
    return this.workflows.upsertShare(
      currentTenantContext(),
      UuidSchema.parse(id),
      UuidSchema.parse(userId),
      input,
    );
  }

  @Delete(':id/shares/:userId') deleteShare(
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    return this.workflows.deleteShare(
      currentTenantContext(),
      UuidSchema.parse(id),
      UuidSchema.parse(userId),
    );
  }

  @Put(':id/visibility') setVisibility(
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.workflows.setVisibility(
      currentTenantContext(),
      UuidSchema.parse(id),
      input,
    );
  }
}
