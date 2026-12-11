import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { WorkflowsService } from './workflows.service.js';

@Controller('workflows/:id/shares')
export class WorkflowSharesController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get() get(@Param('id') id: string) {
    return this.workflows.getShares(
      currentTenantContext(),
      UuidSchema.parse(id),
    );
  }

  @Put() put(@Param('id') id: string, @Body() input: unknown) {
    return this.workflows.putShares(
      currentTenantContext(),
      UuidSchema.parse(id),
      input,
    );
  }
}
