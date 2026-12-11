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
import { QuickActionsService } from './quick-actions.service.js';

@Controller('quick-actions')
export class QuickActionsController {
  constructor(private readonly quickActions: QuickActionsService) {}

  @Get() list() {
    return this.quickActions.listHydrated(currentTenantContext());
  }

  @Post() create(@Body() input: unknown) {
    return this.quickActions.create(currentTenantContext(), input);
  }

  @Patch(':id') update(@Param('id') id: string, @Body() input: unknown) {
    return this.quickActions.update(
      currentTenantContext(),
      UuidSchema.parse(id),
      input,
    );
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string) {
    return this.quickActions.remove(
      currentTenantContext(),
      UuidSchema.parse(id),
    );
  }

  @Post('reset')
  @HttpCode(200)
  reset() {
    return this.quickActions.reset(currentTenantContext());
  }
}
