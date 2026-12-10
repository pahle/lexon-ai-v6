import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { UuidSchema } from '@lexon/contracts';
import { currentTenantContext } from '../identity-access/index.js';
import { MemoryService } from './memory.service.js';

@Controller('projects/:projectId/memory')
export class MatterMemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get() state(@Param('projectId') projectId: string) {
    return this.memory.matterState(
      currentTenantContext(),
      UuidSchema.parse(projectId),
    );
  }

  @Patch('settings') settings(
    @Param('projectId') projectId: string,
    @Body() input: unknown,
  ) {
    return this.memory.updateMatterSettings(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      input,
    );
  }

  @Post('items') create(
    @Param('projectId') projectId: string,
    @Body() input: unknown,
  ) {
    return this.memory.createMatterItem(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      input,
    );
  }

  @Patch('items/:itemId') update(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
    @Body() input: unknown,
  ) {
    return this.memory.updateMatterItem(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      itemId,
      input,
    );
  }

  @Delete('items/:itemId')
  @HttpCode(204)
  remove(
    @Param('projectId') projectId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.memory.deleteMatterItem(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      itemId,
    );
  }

  @Delete('items')
  @HttpCode(204)
  clear(@Param('projectId') projectId: string, @Body() input: unknown) {
    return this.memory.clearMatterItems(
      currentTenantContext(),
      UuidSchema.parse(projectId),
      input,
    );
  }
}
