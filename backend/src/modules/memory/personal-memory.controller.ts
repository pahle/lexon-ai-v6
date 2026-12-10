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

@Controller('memory/personal')
export class PersonalMemoryController {
  constructor(private readonly memory: MemoryService) {}

  @Get() state() {
    return this.memory.personalState(currentTenantContext());
  }

  @Patch('settings') settings(@Body() input: unknown) {
    return this.memory.updatePersonalSettings(currentTenantContext(), input);
  }

  @Post('items') create(@Body() input: unknown) {
    return this.memory.createPersonalItem(currentTenantContext(), input);
  }

  @Patch('items/:itemId') update(
    @Param('itemId') itemId: string,
    @Body() input: unknown,
  ) {
    return this.memory.updatePersonalItem(
      currentTenantContext(),
      UuidSchema.parse(itemId),
      input,
    );
  }

  @Delete('items/:itemId')
  @HttpCode(204)
  remove(@Param('itemId') itemId: string) {
    return this.memory.deletePersonalItem(
      currentTenantContext(),
      UuidSchema.parse(itemId),
    );
  }

  @Delete('items')
  @HttpCode(204)
  clear(@Body() input: unknown) {
    return this.memory.clearPersonalItems(currentTenantContext(), input);
  }
}
