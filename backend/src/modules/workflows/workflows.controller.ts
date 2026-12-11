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
import { WorkflowsService } from './workflows.service.js';

@Controller('workflows')
export class WorkflowsController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get() list(
    @Query('scope') scope?: string,
    @Query('q') q?: string,
    @Query('practiceArea') practiceArea?: string,
    @Query('jurisdiction') jurisdiction?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.workflows.list(currentTenantContext(), {
      scope: scope as never,
      q,
      practiceArea,
      jurisdiction,
      cursor,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Post() create(@Body() input: unknown) {
    return this.workflows.create(currentTenantContext(), input);
  }

  @Get(':id') read(@Param('id') id: string) {
    return this.workflows.read(currentTenantContext(), UuidSchema.parse(id));
  }

  @Patch(':id') update(@Param('id') id: string, @Body() input: unknown) {
    return this.workflows.update(
      currentTenantContext(),
      UuidSchema.parse(id),
      input,
    );
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) {
    return this.workflows.remove(currentTenantContext(), UuidSchema.parse(id));
  }

  @Post(':id/duplicate') duplicate(
    @Param('id') id: string,
    @Body() input: unknown,
  ) {
    return this.workflows.duplicate(
      currentTenantContext(),
      UuidSchema.parse(id),
      input,
    );
  }
}
