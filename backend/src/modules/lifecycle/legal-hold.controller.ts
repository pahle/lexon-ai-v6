import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  LegalHoldListQuerySchema,
  LegalHoldSetInputSchema,
  UuidSchema,
} from '@lexon/contracts';
import {
  AccountRoute,
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import { LegalHoldService } from './legal-hold.service.js';

@Controller('organizations/:organizationId/legal-holds')
export class LegalHoldController {
  constructor(private readonly holds: LegalHoldService) {}

  @Get()
  @AccountRoute()
  list(
    @Param('organizationId') organizationId: string,
    @Query() rawQuery: unknown,
  ) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    const query = LegalHoldListQuerySchema.parse(rawQuery);
    const filter =
      'projectId' in query
        ? { projectId: query.projectId }
        : 'resourceType' in query
          ? { resourceType: query.resourceType, resourceId: query.resourceId }
          : undefined;
    return this.holds.list(ctx, filter);
  }

  @Post()
  @AccountRoute()
  set(@Param('organizationId') organizationId: string, @Body() input: unknown) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.holds.set(ctx, LegalHoldSetInputSchema.parse(input));
  }

  @Delete(':legalHoldId')
  @AccountRoute()
  lift(
    @Param('organizationId') organizationId: string,
    @Param('legalHoldId') legalHoldId: string,
  ) {
    const ctx = currentTenantContext();
    if (UuidSchema.parse(organizationId) !== ctx.orgId)
      throw new IdentityError('ORG_FORBIDDEN', 403);
    return this.holds.lift(ctx, UuidSchema.parse(legalHoldId));
  }
}
