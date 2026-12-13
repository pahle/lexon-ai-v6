import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { RetentionPolicyInputSchema, UuidSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import { RetentionPolicyService } from './retention-policy.service.js';

@Controller('organizations/:organizationId/retention')
export class RetentionPolicyController {
  constructor(private readonly retention: RetentionPolicyService) {}

  @Get()
  @AccountRoute()
  read(@Param('organizationId') organizationId: string) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.retention.read(ctx);
  }

  @Get('warnings')
  @AccountRoute()
  warnings(@Param('organizationId') organizationId: string) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.retention.warnings(ctx);
  }

  @Post('warnings/retry')
  @AccountRoute()
  retryFailed(@Param('organizationId') organizationId: string) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.retention.retryFailed(ctx);
  }

  @Put()
  @AccountRoute()
  update(
    @Param('organizationId') organizationId: string,
    @Body() input: unknown,
  ) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.retention.update(ctx, RetentionPolicyInputSchema.parse(input));
  }
}
