import { Body, Controller, Delete, Param, Post } from '@nestjs/common';
import { LegalHoldSetInputSchema, UuidSchema } from '@lexon/contracts';
import {
  AccountRoute,
  currentTenantContext,
  IdentityError,
} from '../identity-access/index.js';
import { LegalHoldService } from './legal-hold.service.js';

@Controller('organizations/:organizationId/legal-holds')
export class LegalHoldController {
  constructor(private readonly holds: LegalHoldService) {}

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
