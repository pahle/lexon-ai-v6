import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Put,
} from '@nestjs/common';
import {
  ROUTE_ACCESS,
  currentTenantContext,
  type RouteAccess,
} from '../identity-access/index.js';
import { SetMetadata } from '@nestjs/common';

// PUT /skills/:key/shares legitimately carries the share target's userId in
// its body — the TenantGuard treats a top-level userId key as an override
// attempt everywhere else (F6 §11, same allowance as project member-add).
const AllowUserIdBody = () =>
  SetMetadata(ROUTE_ACCESS, {
    kind: 'workspace',
    allowUserIdKey: true,
  } satisfies RouteAccess);
import { SkillsService } from './skills.service.js';

@Controller('skills/:key/shares')
export class SkillSharesController {
  constructor(private readonly skills: SkillsService) {}

  @Get() get(@Param('key') key: string) {
    return this.skills.listShares(
      currentTenantContext(),
      decodeURIComponent(key),
    );
  }

  @Put() @AllowUserIdBody() put(
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.skills.putShare(
      currentTenantContext(),
      decodeURIComponent(key),
      body as never,
    );
  }

  @Delete(':userId')
  @HttpCode(200)
  delete(@Param('key') key: string, @Param('userId') userId: string) {
    return this.skills.deleteShare(
      currentTenantContext(),
      decodeURIComponent(key),
      userId,
    );
  }
}
